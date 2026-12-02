import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { socialContacts } from "@/lib/db/schema";
import { graph } from "@/lib/facebook/graph";
import { getPageTokenForTenant } from "@/lib/facebook/pages";
import type { MessageMedia } from "@/lib/inbox/mediaModel";
import { fillLeadContact } from "@/lib/leads";
import { participantName } from "./participant";
import { splitFullName } from "@/lib/humanName";
// TEMPORARY (until the inbound side moves to lib/chat): recordDmEvent's imports.
import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { ingestMessageMediaLater } from "@/lib/inbox/media";
import { nameFromUrl } from "@/lib/inbox/mediaModel";
import type { MessagingEvent } from "@/lib/facebook/webhook";
import { addMessage, addToPipeline, findLeadMessageByProviderId, setLeadStatus } from "@/lib/leads";
import { enquiryArrived } from "@/lib/leads/intake";
import { hasFormDetails, parseFormDetails } from "./formDetails";
import { addClientMessage, findClientMessageByProviderId } from "@/lib/clientMessages";
import { logActivity } from "@/lib/queries";
import { notifyInboundMessage } from "@/lib/notifications/notify";
import { conversationOwner, soleOpenLinkedLead } from "@/lib/messaging/conversationOwner";
type Owner = { ownerType: "lead" | "client"; ownerId: number };

/**
 * Meta's rules and lookups for Facebook Messenger + Instagram DMs. The DMs
 * themselves arrive and go out through Chat messages (lib/chat): its Meta
 * adapter builds every reply from the bodies here.
 *
 * Meta only lets a business REPLY. Within 24 hours of the customer's last
 * message any reply is allowed; up to 7 days a reply written by a person may
 * go out with the HUMAN_AGENT tag; after that the conversation is closed
 * until the customer writes again. AI auto-replies never use the human tag.
 */

export type DmChannel = "messenger" | "instagram";

const DAY = 24 * 60 * 60 * 1000;
export const STANDARD_WINDOW_MS = DAY;
export const HUMAN_AGENT_WINDOW_MS = 7 * DAY;

export type ReplyWindow = "open" | "human_only" | "closed";

/**
 * Replying between 24 hours and 7 days needs Meta's Human Agent permission,
 * which an app only gets through App Review. Until the platform's Meta app
 * has it (set META_HUMAN_AGENT_APPROVED=1), Meta refuses those replies with
 * "(#100) Cannot tag messages with 'HUMAN_AGENT' without prior approval", so
 * the reply has to be sent from Meta Business Suite instead.
 */
export function humanAgentApproved(): boolean {
  return process.env.META_HUMAN_AGENT_APPROVED === "1";
}

/** Meta's own inbox, where a person can still reply for up to 7 days. */
export const META_INBOX_URL = "https://business.facebook.com/latest/inbox/all";

export function lateReplyMessage(label: string): string {
  return `It is more than 24 hours since their last ${label} message. Meta only lets Adonis reply within 24 hours, so answer this one in Meta Business Suite, where you can still reply for up to 7 days.`;
}

/** Which reply Meta allows, given when the customer last wrote. Pure. */
export function replyWindow(lastInboundAt: number | null, now: number): ReplyWindow {
  if (!lastInboundAt) return "closed";
  const age = now - lastInboundAt;
  if (age <= STANDARD_WINDOW_MS) return "open";
  if (age <= HUMAN_AGENT_WINDOW_MS) return "human_only";
  return "closed";
}

const CHANNEL_LABEL: Record<DmChannel, string> = { messenger: "Messenger", instagram: "Instagram" };

/** "Messenger" / "Instagram". */
export function dmLabel(channel: DmChannel): string {
  return CHANNEL_LABEL[channel];
}

/**
 * What Meta says about a sender: Messenger's first and last name, else the
 * name on the Page's conversation with them; Instagram's name and username.
 * Empty when Meta will not say (name access, a slow API). Never throws.
 */
export async function fetchDmProfile(
  channel: DmChannel,
  customerId: string,
  page: { pageId: string; pageAccessToken: string },
): Promise<{ firstName?: string; lastName?: string; name?: string; username?: string }> {
  const fields = channel === "messenger" ? "first_name,last_name" : "name,username";
  try {
    const b = await graph.get<{ first_name?: string; last_name?: string; name?: string; username?: string }>(encodeURIComponent(customerId), page.pageAccessToken, { fields });
    if (b.first_name || b.name || b.username) return { firstName: b.first_name, lastName: b.last_name, name: b.name, username: b.username };
  } catch {
    // fall through to the conversation list
  }
  if (channel !== "messenger") return {};
  try {
    const list = await graph.get(`${encodeURIComponent(page.pageId)}/conversations`, page.pageAccessToken, { platform: "messenger", user_id: customerId, fields: "participants" });
    const name = participantName(list, customerId);
    return name ? { name } : {};
  } catch {
    return {};
  }
}

/**
 * Why Meta would refuse a reply in this window, or null when it may go. The
 * same rules for text and files. Pure.
 */
export function dmSendRefusal(window: ReplyWindow, opts: { label: string; aiGenerated?: boolean; humanAgentApproved: boolean }): string | null {
  if (window === "closed") {
    return `${opts.label} only allows replies within 7 days of the customer's last message. Wait for them to write again.`;
  }
  if (window === "human_only" && opts.aiGenerated) {
    return `It is more than 24 hours since the customer's last ${opts.label} message, so only a reply written by a person can be sent.`;
  }
  if (window === "human_only" && !opts.humanAgentApproved) return lateReplyMessage(opts.label);
  return null;
}

/** RESPONSE inside 24 hours; the HUMAN_AGENT tag up to 7 days. Pure. */
export function dmMessagingFields(window: ReplyWindow): { messaging_type: string; tag?: string } {
  return window === "open" ? { messaging_type: "RESPONSE" } : { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" };
}

const META_ATTACHMENT_TYPE: Record<MessageMedia["kind"], "image" | "video" | "audio" | "file"> = {
  image: "image",
  video: "video",
  audio: "audio",
  file: "file",
};

/**
 * Messenger only (Instagram takes a URL, see dmAttachmentUrlBody). The
 * multipart body that uploads one file with a reply: `recipient` and
 * `message` as JSON strings, the messaging type (and tag) for the window,
 * and the file as `filedata`. Pure.
 */
export function dmAttachmentForm(input: {
  recipientId: string;
  window: ReplyWindow;
  file: { kind: MessageMedia["kind"]; mime: string; name?: string; bytes: Buffer };
}): FormData {
  const form = new FormData();
  form.set("recipient", JSON.stringify({ id: input.recipientId }));
  const type = META_ATTACHMENT_TYPE[input.file.kind] ?? "file";
  form.set("message", JSON.stringify({ attachment: { type, payload: { is_reusable: false } } }));
  const m = dmMessagingFields(input.window);
  form.set("messaging_type", m.messaging_type);
  if (m.tag) form.set("tag", m.tag);
  const name = input.file.name?.trim() || `${type}`;
  form.set("filedata", new Blob([new Uint8Array(input.file.bytes)], { type: input.file.mime }), name);
  return form;
}

/**
 * The JSON body that sends one file on Instagram. Instagram takes a file only
 * by URL (no multipart upload), so the URL is a short-lived signed public link
 * Meta fetches (lib/attachments/publicLink.ts). Same window fields as text. Pure.
 */
export function dmAttachmentUrlBody(input: { recipientId: string; window: ReplyWindow; kind: MessageMedia["kind"]; url: string }): Record<string, unknown> {
  const type = META_ATTACHMENT_TYPE[input.kind] ?? "file";
  return {
    recipient: { id: input.recipientId },
    message: { attachment: { type, payload: { url: input.url } } },
    ...dmMessagingFields(input.window),
  };
}

/** How long a send (text or file) may take before it is given up on. */
export const DM_FILE_TIMEOUT_MS = 60_000;

const NAME_FILL_EVERY_MS = 6 * 60 * 60 * 1000;
const NAME_FILL_BATCH = 25;
const lastNameFill = new Map<number, number>();

/**
 * Leads that came in from Messenger or Instagram without a name (the lookup
 * failed when they first wrote): look the name up again and fill it in. Only
 * empty names are filled; nothing typed by staff is overwritten. At most every
 * six hours per business, 25 people a pass. Runs inside the tenant (ticker).
 */
export async function fillMissingDmNamesIfStale(tenantId: number, now = Date.now()): Promise<number> {
  if (now - (lastNameFill.get(tenantId) ?? 0) < NAME_FILL_EVERY_MS) return 0;
  lastNameFill.set(tenantId, now);
  const nameless = db
    .select()
    .from(socialContacts)
    .where(and(eq(socialContacts.ownerType, "lead"), isNull(socialContacts.name)))
    .limit(NAME_FILL_BATCH)
    .all();
  let filled = 0;
  for (const c of nameless) {
    const token = getPageTokenForTenant(tenantId, c.pageId);
    if (!token) continue;
    const profile = await fetchDmProfile(c.channel as DmChannel, c.externalId, { pageId: c.pageId, pageAccessToken: token });
    const display = profile.name || [profile.firstName, profile.lastName].filter(Boolean).join(" ") || profile.username || null;
    if (!display) continue;
    db.update(socialContacts).set({ name: display, username: profile.username ?? c.username ?? null }).where(eq(socialContacts.id, c.id)).run();
    const split = profile.firstName ? { firstName: profile.firstName, lastName: profile.lastName ?? null } : splitFullName(profile.name);
    if (fillLeadContact(c.ownerId, split)) filled++;
  }
  return filled;
}
function findContact(channel: DmChannel, externalId: string, pageId: string) {
  return db
    .select()
    .from(socialContacts)
    .where(and(eq(socialContacts.channel, channel), eq(socialContacts.externalId, externalId), eq(socialContacts.pageId, pageId)))
    .get();
}

function storeMessage(
  owner: Owner,
  input: {
    direction: "inbound" | "outbound";
    channel: DmChannel;
    content: string;
    providerMessageId: string | null;
    sentAt: Date;
    aiGenerated?: boolean;
    media?: MessageMedia[];
    /** Defaults to "sent" on an outbound row. */
    status?: "sent" | "failed";
    error?: string;
    /** On a client row: the linked lead whose DM contact wrote it. */
    viaLeadId?: number | null;
  },
) {
  const { status, viaLeadId, ...rest } = input;
  const row = { ...rest, status: status ?? (input.direction === "outbound" ? ("sent" as const) : undefined) };
  return owner.ownerType === "lead" ? addMessage({ leadId: owner.ownerId, ...row }) : addClientMessage({ clientId: owner.ownerId, ...row, viaLeadId: viaLeadId ?? null });
}

export interface RecordedInbound extends Owner {
  messageId: number;
  created: boolean;
  /**
   * Meta's Messenger copy of a lead-ad form that is already a lead: the
   * conversation joined that lead. It is not the person replying, so the
   * caller does not treat it as a reply (no Hot lead move).
   */
  formCopy: boolean;
  /**
   * Stored on a client: the lead card that hears about the reply (the
   * contact's lead when the client owns its chat, else the client's one open
   * linked lead). Null otherwise, or when no single lead fits.
   */
  viaLeadId: number | null;
}

/**
 * File one webhook message on its conversation. Echoes (the business's own
 * sends) are recorded as outbound unless we already stored them when sending.
 * Returns the inbound row for triage, or null for an echo / duplicate.
 */
export async function recordDmEvent(ev: MessagingEvent, page: { pageId: string; pageAccessToken: string }): Promise<RecordedInbound | null> {
  if (findLeadMessageByProviderId(ev.messageId) || findClientMessageByProviderId(ev.messageId)) return null;

  let contact = findContact(ev.channel, ev.customerId, page.pageId);
  let created = false;
  if (!contact) {
    if (ev.isEcho) return null; // the business wrote first to someone we have never seen: nothing to thread under
    const profile = await fetchDmProfile(ev.channel, ev.customerId, page);
    const display = profile.name || [profile.firstName, profile.lastName].filter(Boolean).join(" ") || profile.username || null;
    // A direct message is a conversation, not a lead: Enquiry intake keeps it in the Inbox until someone adds them.
    const { lead, outcome } = await enquiryArrived({
      channel: "dm",
      platform: ev.channel,
      providerRef: `${page.pageId}:${ev.customerId}`,
      person: { firstName: profile.firstName, lastName: profile.lastName, fullName: profile.firstName ? undefined : profile.name },
      notes: `Started a conversation on ${CHANNEL_LABEL[ev.channel]}${profile.username ? ` (@${profile.username})` : ""}.`,
    });
    created = outcome === "inbox_only";
    db.insert(socialContacts)
      .values({
        channel: ev.channel,
        externalId: ev.customerId,
        pageId: page.pageId,
        ownerType: "lead",
        ownerId: lead.id,
        name: display,
        username: profile.username ?? null,
      })
      .onConflictDoNothing()
      .run();
    contact = findContact(ev.channel, ev.customerId, page.pageId);
    if (!contact) return null;
  }

  // A lead whose chat its client owns: the message goes on the client
  // (lib/messaging/conversationOwner); the contact's lead still hears about it (viaLeadId).
  const resolved = conversationOwner({ type: contact.ownerType, id: contact.ownerId });
  let owner: Owner = { ownerType: resolved.type, ownerId: resolved.id };
  // The lead whose contact wrote, when its client owns the chat.
  const writerLeadId = contact.ownerType === "lead" && resolved.type === "client" ? contact.ownerId : null;
  const sentAt = new Date(ev.timestamp);
  const stored = storeMessage(owner, {
    direction: ev.isEcho ? "outbound" : "inbound",
    channel: ev.channel,
    content: ev.text,
    providerMessageId: ev.messageId,
    sentAt,
    viaLeadId: writerLeadId,
  });
  // Photos and files (theirs or the business's own echo): fetched after the row exists, never awaited.
  ingestMessageMediaLater({
    tenantId: boundTenantId() ?? getCurrentTenant().id,
    owner: owner.ownerType,
    messageId: stored.id,
    attachments: ev.attachments.map((a) => ({ kind: a.type, sources: [{ url: a.url }], name: a.type === "file" ? nameFromUrl(a.url) : undefined })),
  });
  if (ev.isEcho) return null;
  // The lead card this is a reply on: the lead whose contact wrote, else (a contact on
  // the client itself) the client's one open lead; none with several (lib/messaging/conversationOwner).
  const viaLeadId = writerLeadId ?? (owner.ownerType === "client" ? soleOpenLinkedLead(owner.ownerId) : null);

  db.update(socialContacts).set({ lastInboundAt: sentAt }).where(eq(socialContacts.id, contact.id)).run();
  let senderName = contact.name ?? contact.username ?? null;
  let formCopy = false;
  let leadRemoved = false;
  // The lead card this message is a reply on: the owner, or the contact's lead when its client owns the chat.
  let leadId = owner.ownerType === "lead" ? owner.ownerId : viaLeadId;
  if (leadId != null) {
    // A click-to-Messenger ad form arrives as "Full name: ... / Email: ... / Phone number: ..." in the message itself.
    const form = parseFormDetails(ev.text);
    if (hasFormDetails(form) && owner.ownerType === "lead") {
      // An enquiry inside the conversation (Enquiry intake): a lead ad's copy
      // joins the lead it is the same enquiry or person as (a lead ad's form
      // that came first, an older enquiry, a GoHighLevel import); else this
      // conversation goes on the board as a lead. Joining moves a conversation
      // between leads, so it runs only for a message stored on the lead.
      const { joined } = await enquiryArrived({ channel: "dm", platform: ev.channel, person: form, conversation: { leadId: owner.ownerId, createdNow: created } });
      if (joined) {
        owner = { ownerType: "lead", ownerId: joined.toLeadId };
        leadId = joined.toLeadId;
        formCopy = true;
        leadRemoved = joined.dropped;
      }
    }
    if (!formCopy) {
      setLeadStatus(leadId, "replied");
      // A form on a chat the client owns: its lead card takes the details and goes on the board.
      if (owner.ownerType === "client" && hasFormDetails(form)) {
        fillLeadContact(leadId, form);
        addToPipeline(leadId, "system");
      }
    }
    // The first profile lookup can fail (Meta's name access, a slow API): try again while we still have no name.
    if (!contact.name && !created) {
      const profile = await fetchDmProfile(ev.channel, ev.customerId, page);
      const display = profile.name || [profile.firstName, profile.lastName].filter(Boolean).join(" ") || profile.username || null;
      if (display) {
        senderName = display;
        db.update(socialContacts).set({ name: display, username: profile.username ?? contact.username ?? null }).where(eq(socialContacts.id, contact.id)).run();
        const split = profile.firstName ? { firstName: profile.firstName, lastName: profile.lastName ?? null } : splitFullName(profile.name);
        fillLeadContact(leadId, split);
      }
    }
  }
  await logActivity(
    `${ev.channel}.inbound`,
    `${CHANNEL_LABEL[ev.channel]} message from ${contact.name ?? contact.username ?? "a new contact"}`,
    owner.ownerType === "lead" ? { leadId: owner.ownerId } : { clientId: owner.ownerId },
  );
  notifyInboundMessage({
    channel: ev.channel,
    owner: owner.ownerType,
    contactId: owner.ownerId,
    name: senderName,
    text: ev.text,
    messageId: stored.id,
    providerMessageId: ev.messageId,
  });
  return { ...owner, messageId: stored.id, created: created && !leadRemoved, formCopy, viaLeadId };
}
