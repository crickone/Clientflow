import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads, socialContacts, type Client } from "@/lib/db/schema";
import { parseArrival, pickBetterArrival, type Arrival as VisitArrival } from "@/lib/arrival";
import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { AiCapError } from "@/lib/ai/usage";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { addClientMessage, findClientMessageByProviderId } from "@/lib/clientMessages";
import type { ReplyChannel } from "@/lib/conversation";
import { splitFullName } from "@/lib/humanName";
import { ingestMessageMediaLater, type IncomingAttachment } from "@/lib/inbox/media";
import { nameFromUrl } from "@/lib/inbox/mediaModel";
// Import cycle (lib/chat <-> lib/inbox/triagePipeline): use runTriage only inside functions, never at module top level.
import { runTriage } from "@/lib/inbox/triagePipeline";
import { withdrawConsentOnStopReply } from "@/lib/leadFlows/consent";
import { addMessage, addToPipeline, fillLeadContact, findLeadByPhone, findLeadMessageByProviderId, setLeadStatus } from "@/lib/leads";
import { enquiryArrived } from "@/lib/leads/intake";
import { recordConsent } from "@/lib/marketingConsent";
import { conversationOwner, linkedLeadCount, routeChatByPhone, soleOpenLinkedLead, type ChatOwner } from "@/lib/messaging/conversationOwner";
import { notifyInboundMessage } from "@/lib/notifications/notify";
import { onInboundFromLead } from "@/lib/pipeline/stage";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { logActivity } from "@/lib/queries";
import { dmLabel, type DmChannel } from "@/lib/social/dm";
import { hasFormDetails, parseFormDetails } from "@/lib/social/formDetails";
import { recordPhoneSent } from "@/lib/whatsapp/history";
import { whatsappNameFor } from "@/lib/whatsapp/contactsSync";
import type { InboundMedia } from "@/lib/whatsapp/types";
import { isOptedIn } from "@/lib/whatsappBroadcasts";
import { isStopReply } from "@/lib/whatsappBroadcastModel";
import type { DmProfile } from "./transport";
import { chatTransports } from "./transports";

/** A WhatsApp message from a person's number. */
export interface WhatsAppArrival {
  channel: "whatsapp";
  echo?: false;
  /** The sender's number, E.164 digits. */
  from: string;
  /** The name on their own WhatsApp profile, when the provider sends it. */
  profileName?: string | null;
  text: string;
  providerMessageId: string;
  /** Epoch ms. */
  at: number;
  /** Photos, voice notes, documents, before download. */
  media?: InboundMedia[];
  /** Click-to-WhatsApp ad referral metadata, when present. */
  referral?: { adId?: string; sourceUrl?: string; ctwaClid?: string };
}

/** A WhatsApp the business sent itself (its phone, WhatsApp Web, another tool), not through Adonis. */
export interface WhatsAppEcho {
  channel: "whatsapp";
  echo: true;
  /** The number it went to, digits. */
  to: string;
  text: string;
  providerMessageId: string;
  at: number;
  /** The provider's source ("mobile", "web", ...). */
  source: string | null;
}

/** A Messenger or Instagram message: the customer's, or the business's own echo. */
export interface DmArrival {
  channel: DmChannel;
  /** The connected Page the conversation is on. */
  page: { pageId: string; pageAccessToken: string };
  /** The customer's page-scoped id (PSID / IGSID); for an echo, the recipient. */
  customerId: string;
  /** Sent by the business (our API, Business Suite, the Instagram app). */
  echo: boolean;
  text: string;
  providerMessageId: string;
  at: number;
  /** Meta's (signed, expiring) links to photos, videos, audio and files. */
  attachments: Array<{ type: "image" | "video" | "audio" | "file"; url: string }>;
  /** Click-to-Messenger / Click-to-Instagram-DM ad referral metadata, when present. */
  referral?: { source?: string; type?: string; adId?: string; ref?: string };
}

export type Arrival = WhatsAppArrival | WhatsAppEcho | DmArrival;

/** A person's message, stored and followed up. */
export interface Arrived {
  /** The record it is stored on: the Conversation's owner. */
  ownerType: "lead" | "client";
  ownerId: number;
  messageId: number;
  /**
   * The lead card it is a reply on: the lead it is stored on; on a client,
   * the linked lead whose number or DM contact wrote, else the client's one
   * open lead (still before the visit); null with several or none.
   */
  cardLeadId: number | null;
  /** A new sender: the conversation started with this message (an Inbox-only lead). */
  created: boolean;
  /**
   * Meta's Messenger copy of a lead-ad form that joined the lead it belongs
   * to: not the person replying, so no card moves and the lead stays as it was.
   */
  formCopy: boolean;
}

function tenantId(): number {
  return boundTenantId() ?? getCurrentTenant().id;
}

/**
 * Distinguishes an expected "tenant is over its monthly AI cap" skip from a
 * genuine triage failure in the logs. Both are non-fatal: a triage error
 * never breaks taking in a message.
 */
function logTriageOutcome(context: string, err: unknown): void {
  if (err instanceof AiCapError) console.error(`[triage] ${context} skipped — tenant is over its monthly AI cap`);
  else console.error(`[triage] ${context} failed:`, err);
}

/** A stored message from a person, and what its channel adds to the follow-ons. */
interface Taken {
  channel: ReplyChannel;
  owner: ChatOwner;
  messageId: number;
  providerMessageId: string;
  text: string;
  cardLeadId: number | null;
  formCopy: boolean;
  /** The name the notification shows. */
  senderName: string | null;
  activity: { type: string; text: string };
  /** WhatsApp: the number that wrote, and the client it threaded on (STOP to broadcasts, the same-number lead). */
  whatsapp?: { from: string; client?: Client };
}

/**
 * STOP on its own to a client opted in to WhatsApp news and offers: they are
 * opted out, and told so on the number that wrote.
 */
async function stopBroadcasts(client: Client, from: string, text: string): Promise<void> {
  if (!isStopReply(text) || !isOptedIn(client.id)) return;
  const tid = tenantId();
  const business = getBusinessProfileForTenant(tid).businessName;
  recordConsent(tid, client, business, "sms", false, "unsubscribe");
  const reply = `You won't get news and offers from ${business} on WhatsApp again. Messages about your bookings still come.`;
  try {
    const providerMessageId = await chatTransports().whatsapp.open({ channel: "whatsapp", phone: from }, { aiGenerated: false, withFiles: false }).sendText(reply);
    addClientMessage({ clientId: client.id, direction: "outbound", channel: "whatsapp", content: reply, providerMessageId, status: "sent", sentAt: new Date() });
  } catch (err) {
    console.error("[whatsapp] stop confirmation failed:", err);
  }
}

/**
 * Everything that follows a person's message, on every channel: the lead
 * card reads as replied, STOP consent, the activity entry, the card's
 * pipeline move (never another lead of the client's), the notification and
 * the AI triage in the background.
 */
async function followOns(m: Taken): Promise<void> {
  const card = m.cardLeadId;
  if (card != null && !m.formCopy) setLeadStatus(card, "replied");
  // STOP on any channel withdraws the card's marketing consent, so its nurture
  // flow stops (fail-soft). Broadcasts are WhatsApp only: a client's STOP opts
  // them out only when it came on WhatsApp, and the confirmation goes there.
  if (card != null) withdrawConsentOnStopReply(card, m.text);
  if (m.whatsapp?.client) await stopBroadcasts(m.whatsapp.client, m.whatsapp.from, m.text);
  await logActivity(m.activity.type, m.activity.text, m.owner.type === "lead" ? { leadId: m.owner.id } : { clientId: m.owner.id });
  try {
    if (card != null && !m.formCopy) {
      // That card only. A message stored on the client is keyed by its owner type for the reply check.
      onInboundFromLead(card, { text: m.text, messageId: m.messageId, ...(m.owner.type === "client" ? { messageOwner: "client" as const } : {}), channel: m.channel });
    } else if (card == null && m.owner.type === "client" && !m.formCopy) {
      let matchedLead = false;
      if (m.whatsapp && linkedLeadCount(m.owner.id) === 0) {
        // No lead is linked to this client, but a lead may share the number.
        const sameNumber = findLeadByPhone(m.whatsapp.from);
        if (sameNumber) {
          onInboundFromLead(sameNumber.id, { text: m.text, channel: m.channel });
          matchedLead = true;
        }
      }
      if (!matchedLead) {
        void emitWorkflowEvent({
          type: "lead.replied",
          clientId: m.owner.id,
          channel: m.channel,
          context: { replyText: m.text, replyChannel: m.channel },
        });
      }
    }
    // Several open linked leads and none that wrote: no card moves on a guess.
  } catch (err) {
    console.error(`[pipeline] ${m.channel} inbound hook failed:`, err);
  }
  notifyInboundMessage({
    channel: m.channel,
    owner: m.owner.type,
    contactId: m.owner.id,
    name: m.senderName,
    text: m.text,
    messageId: m.messageId,
    providerMessageId: m.providerMessageId,
  });
  // Triage in the background: never block the webhook's answer.
  void runTriage({
    ownerType: m.owner.type,
    ownerId: m.owner.id,
    messageId: m.messageId,
    messageText: m.text,
    channel: m.channel,
    viaLeadId: m.owner.type === "client" ? (card ?? undefined) : undefined,
  }).catch((err) => logTriageOutcome(`${m.channel} ${m.owner.type} inbound`, err));
}

function mediaLater(owner: ChatOwner, messageId: number, attachments: IncomingAttachment[]): void {
  // Fetched after the row exists, never awaited.
  ingestMessageMediaLater({ tenantId: tenantId(), owner: owner.type, messageId, attachments });
}

/**
 * A WhatsApp from a number: on the client with that number (noting the lead
 * whose number it is, so a reply goes back to it), else the lead with it,
 * else a new Inbox-only conversation (Enquiry intake: a direct message is not
 * a lead until someone adds it).
 */
async function whatsAppArrived(a: WhatsAppArrival): Promise<Arrived> {
  const route = routeChatByPhone(a.from);
  if (route?.owner === "client") {
    const { client, viaLead } = route;
    const owner: ChatOwner = { type: "client", id: client.id };
    const stored = addClientMessage({
      clientId: client.id,
      direction: "inbound",
      channel: "whatsapp",
      content: a.text,
      providerMessageId: a.providerMessageId,
      sentAt: new Date(a.at),
      // Which number wrote, so a reply goes back to it.
      viaLeadId: viaLead?.id ?? null,
    });
    mediaLater(owner, stored.id, chatTransports().whatsapp.inboundAttachments(a.media ?? []));
    // The lead card this is a reply on: the lead with this number, else the client's one open lead.
    const cardLeadId = viaLead?.id ?? soleOpenLinkedLead(client.id);
    const name = `${client.firstName} ${client.lastName}`.trim();
    await followOns({
      channel: "whatsapp",
      owner,
      messageId: stored.id,
      providerMessageId: a.providerMessageId,
      text: a.text,
      cardLeadId,
      formCopy: false,
      senderName: name,
      activity: { type: "whatsapp.inbound", text: `WhatsApp reply from ${client.firstName} ${client.lastName}`.trim() },
      whatsapp: { from: a.from, client },
    });
    return { ownerType: "client", ownerId: client.id, messageId: stored.id, cardLeadId, created: false, formCopy: false };
  }

  const adArrival: VisitArrival | null = a.referral
    ? parseArrival({
        source: "facebook",
        medium: "paid",
        content: a.referral.adId || undefined,
        click: "facebook",
        at: a.at,
      })
    : null;
  let lead = route?.owner === "lead" ? route.lead : undefined;
  let created = false;
  if (!lead) {
    // A direct message is a conversation, not a lead: Enquiry intake keeps it in the Inbox until someone adds them.
    const intake = await enquiryArrived({
      channel: "dm",
      platform: "whatsapp",
      // The name saved for them on the business's phone, else the one on their own profile.
      person: { phone: a.from, fullName: whatsappNameFor(a.from) ?? a.profileName ?? null },
      notes: "Inbound WhatsApp from an unknown number.",
      arrival: adArrival,
    });
    lead = intake.lead;
    created = intake.outcome === "inbox_only";
  } else {
    if (!lead.firstName?.trim() && !lead.lastName?.trim()) {
      // Known only by number so far: take the name from WhatsApp (only fills a blank name).
      const name = whatsappNameFor(a.from) ?? a.profileName ?? null;
      if (name) fillLeadContact(lead.id, splitFullName(name));
    }
    if (adArrival) {
      const better = pickBetterArrival(parseArrival(lead.arrival), adArrival);
      const nextJson = better ? JSON.stringify(better) : null;
      if (nextJson && nextJson !== lead.arrival) {
        db.update(leads).set({ arrival: nextJson, updatedAt: new Date() }).where(eq(leads.id, lead.id)).run();
      }
    }
  }
  const owner: ChatOwner = { type: "lead", id: lead.id };
  const stored = addMessage({
    leadId: lead.id,
    direction: "inbound",
    channel: "whatsapp",
    content: a.text,
    providerMessageId: a.providerMessageId,
    sentAt: new Date(a.at),
  });
  mediaLater(owner, stored.id, chatTransports().whatsapp.inboundAttachments(a.media ?? []));
  await followOns({
    channel: "whatsapp",
    owner,
    messageId: stored.id,
    providerMessageId: a.providerMessageId,
    text: a.text,
    cardLeadId: lead.id,
    formCopy: false,
    senderName: [lead.firstName, lead.lastName].filter(Boolean).join(" ") || a.from,
    activity: { type: "whatsapp.inbound", text: `WhatsApp reply from ${a.from}` },
    whatsapp: { from: a.from },
  });
  return { ownerType: "lead", ownerId: lead.id, messageId: stored.id, cardLeadId: lead.id, created, formCopy: false };
}

function findContact(channel: DmChannel, externalId: string, pageId: string) {
  return db
    .select()
    .from(socialContacts)
    .where(and(eq(socialContacts.channel, channel), eq(socialContacts.externalId, externalId), eq(socialContacts.pageId, pageId)))
    .get();
}

const displayName = (p: DmProfile): string | null => p.name || [p.firstName, p.lastName].filter(Boolean).join(" ") || p.username || null;

/**
 * A Messenger or Instagram message: matched to its DM contact (a new sender
 * becomes an Inbox-only conversation), stored on the Conversation's owner. An
 * echo (the business's own send) is stored as outbound unless we already
 * stored it when sending; it has no follow-ons. A click-to-Messenger ad form
 * inside the message goes through Enquiry intake (it may join the lead it
 * belongs to). Null for an echo or a message already stored.
 */
async function dmArrived(a: DmArrival): Promise<Arrived | null> {
  if (findLeadMessageByProviderId(a.providerMessageId) || findClientMessageByProviderId(a.providerMessageId)) return null;
  const meta = chatTransports().meta;
  const label = dmLabel(a.channel);

  const dmAdArrival: VisitArrival | null =
    a.referral && (a.referral.adId || (a.referral.source ?? "").toUpperCase() === "ADS")
      ? parseArrival({
          source: a.channel === "instagram" ? "instagram" : "facebook",
          medium: "paid",
          content: a.referral.adId || undefined,
          click: "facebook",
          at: a.at,
        })
      : null;

  let contact = findContact(a.channel, a.customerId, a.page.pageId);
  let created = false;
  if (!contact) {
    if (a.echo) return null; // the business wrote first to someone we have never seen: nothing to thread under
    const profile = await meta.profile(a.channel, a.customerId, a.page);
    // A direct message is a conversation, not a lead: Enquiry intake keeps it in the Inbox until someone adds them.
    const { lead, outcome } = await enquiryArrived({
      channel: "dm",
      platform: a.channel,
      providerRef: `${a.page.pageId}:${a.customerId}`,
      person: { firstName: profile.firstName, lastName: profile.lastName, fullName: profile.firstName ? undefined : profile.name },
      notes: `Started a conversation on ${label}${profile.username ? ` (@${profile.username})` : ""}.`,
      arrival: dmAdArrival,
    });
    created = outcome === "inbox_only";
    db.insert(socialContacts)
      .values({
        channel: a.channel,
        externalId: a.customerId,
        pageId: a.page.pageId,
        ownerType: "lead",
        ownerId: lead.id,
        name: displayName(profile),
        username: profile.username ?? null,
      })
      .onConflictDoNothing()
      .run();
    contact = findContact(a.channel, a.customerId, a.page.pageId);
    if (!contact) return null;
  } else if (!a.echo && dmAdArrival && contact.ownerType === "lead") {
    const existingLead = db.select({ arrival: leads.arrival }).from(leads).where(eq(leads.id, contact.ownerId)).get();
    if (existingLead) {
      const better = pickBetterArrival(parseArrival(existingLead.arrival), dmAdArrival);
      const nextJson = better ? JSON.stringify(better) : null;
      if (nextJson && nextJson !== existingLead.arrival) {
        db.update(leads).set({ arrival: nextJson, updatedAt: new Date() }).where(eq(leads.id, contact.ownerId)).run();
      }
    }
  }

  // A lead whose chat its client owns: the message goes on the client
  // (lib/messaging/conversationOwner); the contact's lead still hears about it.
  let owner: ChatOwner = conversationOwner({ type: contact.ownerType, id: contact.ownerId });
  // The lead whose contact wrote, when its client owns the chat.
  const writerLeadId = contact.ownerType === "lead" && owner.type === "client" ? contact.ownerId : null;
  const sentAt = new Date(a.at);
  const row = {
    direction: a.echo ? ("outbound" as const) : ("inbound" as const),
    channel: a.channel,
    content: a.text,
    providerMessageId: a.providerMessageId,
    sentAt,
    status: a.echo ? ("sent" as const) : undefined,
  };
  const stored = owner.type === "lead" ? addMessage({ leadId: owner.id, ...row }) : addClientMessage({ clientId: owner.id, ...row, viaLeadId: writerLeadId });
  // Photos and files (theirs or the business's own echo).
  mediaLater(
    owner,
    stored.id,
    a.attachments.map((x) => ({ kind: x.type, sources: [{ url: x.url }], name: x.type === "file" ? nameFromUrl(x.url) : undefined })),
  );
  if (a.echo) return null;

  // The lead card this is a reply on: the lead whose contact wrote, else (a contact on
  // the client itself) the client's one open lead; none with several (lib/messaging/conversationOwner).
  const viaLeadId = writerLeadId ?? (owner.type === "client" ? soleOpenLinkedLead(owner.id) : null);
  db.update(socialContacts).set({ lastInboundAt: sentAt }).where(eq(socialContacts.id, contact.id)).run();
  let senderName = contact.name ?? contact.username ?? null;
  let formCopy = false;
  let leadRemoved = false;
  let cardLeadId = owner.type === "lead" ? owner.id : viaLeadId;
  if (cardLeadId != null) {
    // A click-to-Messenger ad form arrives as "Full name: ... / Email: ... / Phone number: ..." in the message itself.
    const form = parseFormDetails(a.text);
    if (hasFormDetails(form) && owner.type === "lead") {
      // An enquiry inside the conversation (Enquiry intake): a lead ad's copy
      // joins the lead it is the same enquiry or person as (a lead ad's form
      // that came first, an older enquiry, a GoHighLevel import); else this
      // conversation goes on the board as a lead. Joining moves a conversation
      // between leads, so it runs only for a message stored on the lead.
      const { joined } = await enquiryArrived({ channel: "dm", platform: a.channel, person: form, conversation: { leadId: owner.id, createdNow: created } });
      if (joined) {
        owner = { type: "lead", id: joined.toLeadId };
        cardLeadId = joined.toLeadId;
        formCopy = true;
        leadRemoved = joined.dropped;
      }
    }
    // A form on a chat the client owns: its lead card takes the details and goes on the board.
    if (!formCopy && owner.type === "client" && hasFormDetails(form)) {
      fillLeadContact(cardLeadId, form);
      addToPipeline(cardLeadId, "system");
    }
    // The first profile lookup can fail (Meta's name access, a slow API): try again while we still have no name.
    if (!contact.name && !created) {
      const profile = await meta.profile(a.channel, a.customerId, a.page);
      const display = displayName(profile);
      if (display) {
        senderName = display;
        db.update(socialContacts).set({ name: display, username: profile.username ?? contact.username ?? null }).where(eq(socialContacts.id, contact.id)).run();
        const split = profile.firstName ? { firstName: profile.firstName, lastName: profile.lastName ?? null } : splitFullName(profile.name);
        fillLeadContact(cardLeadId, split);
      }
    }
  }
  await followOns({
    channel: a.channel,
    owner,
    messageId: stored.id,
    providerMessageId: a.providerMessageId,
    text: a.text,
    cardLeadId,
    formCopy,
    senderName,
    activity: { type: `${a.channel}.inbound`, text: `${label} message from ${contact.name ?? contact.username ?? "a new contact"}` },
  });
  return { ownerType: owner.type, ownerId: owner.id, messageId: stored.id, cardLeadId, created: created && !leadRemoved, formCopy };
}

/**
 * A chat message arrived (Chat messages, the inbound operation): from a
 * person on WhatsApp, Messenger or Instagram, or the business's own echo.
 * Stored once on the Conversation's owner, with the lead that wrote; files
 * fetched after the row exists; then, for a person's message, every
 * follow-on (followOns). Returns the stored message, or null for an echo, a
 * duplicate or a message with nowhere to go. Runs in the ambient tenant.
 */
export async function messageArrived(a: Arrival): Promise<Arrived | null> {
  if (a.channel !== "whatsapp") return dmArrived(a);
  if (a.echo) {
    // What Adonis sent itself (source "api") is already stored by sendReply.
    if (a.source === "api") return null;
    // Onto the person's record, so their conversation is whole. Never makes a lead.
    recordPhoneSent([{ id: a.providerMessageId, fromMe: true, at: a.at, text: a.text, source: a.source, toPhoneDigits: a.to }]);
    return null;
  }
  return whatsAppArrived(a);
}
