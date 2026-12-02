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
