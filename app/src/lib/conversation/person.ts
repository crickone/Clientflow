import "server-only";

import { and, desc, eq, inArray, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { clientMessages, clients, leadMessages, leads, socialContacts } from "@/lib/db/schema";
import type { ThreadMessage } from "@/components/messaging/ConversationThread";
import { parseMedia } from "@/lib/inbox/mediaModel";
import { humanAgentApproved, lateReplyMessage, META_INBOX_URL, replyWindow, type DmChannel, type ReplyWindow } from "@/lib/social/dm";
import { conversationOwner, conversationPhone, conversationRecords, replyNumber, type ChatOwner } from "@/lib/messaging/conversationOwner";
import { conversationStateOf, type Priority, type ReplyChannel, type StateOf } from "./model";
import { conversationReadAt, readTrackingStartedAt } from "./reads";
import { conversationThread, type ConversationMessage } from "./rows";

/** One person's reads: their state, where a reply goes, and the inbox pane. */

const REPLYABLE = ["whatsapp", "messenger", "instagram"] as const;

/** The Messenger / Instagram conversation a reply goes to. */
export type DmTarget = {
  channel: DmChannel;
  /** The customer's page-scoped id (PSID / IGSID). */
  externalId: string;
  pageId: string;
  /** Which reply Meta allows now (lib/social/dm replyWindow). */
  window: ReplyWindow;
  /** The record the DM contact is kept under (a linked lead's contact counts for its client). */
  record: ChatOwner;
};

/** Where a reply to this person goes. */
export type ReplyTarget = {
  /** The channel they last wrote on (WhatsApp, Messenger or Instagram); null when they never wrote on a chat (a reply then goes by WhatsApp). */
  channel: ReplyChannel | null;
  /** The record that latest inbound chat message sits on, or null. */
  record: ChatOwner | null;
  /** The WhatsApp number a reply goes to: a lead's own; for a client, the number that wrote last, else its own, else a linked lead's. */
  phone: string | null;
  /** The record that number is on; null with no number. */
  phoneOf: ChatOwner | null;
  /** The DM conversation a Messenger / Instagram reply goes to: the one they wrote on most recently, on any record of the Conversation. Null with none. */
  dm: DmTarget | null;
};

/**
 * The person's latest inbound chat message, across every record of their
 * Conversation: its channel, and the record it sits on (the owner's row wins
 * a tie).
 */
function lastInboundChat(person: ChatOwner): { channel: ReplyChannel; record: ChatOwner } | null {
  let latest: { channel: string | null; at: number; record: ChatOwner } | null = null;
  for (const r of conversationRecords(person)) {
    const row =
      r.type === "lead"
        ? db
            .select({ channel: leadMessages.channel, at: leadMessages.createdAt })
            .from(leadMessages)
            .where(and(eq(leadMessages.leadId, r.id), eq(leadMessages.direction, "inbound"), inArray(leadMessages.channel, [...REPLYABLE])))
            .orderBy(desc(leadMessages.id))
            .get()
        : db
            .select({ channel: clientMessages.channel, at: clientMessages.createdAt })
            .from(clientMessages)
            .where(and(eq(clientMessages.clientId, r.id), eq(clientMessages.direction, "inbound"), inArray(clientMessages.channel, [...REPLYABLE])))
            .orderBy(desc(clientMessages.id))
            .get();
    if (row && (!latest || row.at.getTime() > latest.at)) latest = { channel: row.channel, at: row.at.getTime(), record: r };
  }
  return latest ? { channel: latest.channel as ReplyChannel, record: latest.record } : null;
}

/**
 * The DM conversation a reply to this person would go to: the one they wrote
 * on most recently, on any record of the Conversation (a linked lead's
 * contact counts for its client).
 */
function dmTarget(person: ChatOwner, now = Date.now()): DmTarget | null {
  const records = conversationRecords(person);
  const row = db
    .select()
    .from(socialContacts)
    .where(or(...records.map((r) => and(eq(socialContacts.ownerType, r.type), eq(socialContacts.ownerId, r.id)))))
    .orderBy(desc(socialContacts.lastInboundAt))
    .get();
  if (!row) return null;
  return {
    channel: row.channel as DmChannel,
    externalId: row.externalId,
    pageId: row.pageId,
    window: replyWindow(row.lastInboundAt ? row.lastInboundAt.getTime() : null, now),
    record: { type: row.ownerType, id: row.ownerId },
  };
}

/** Where a reply to this lead or client goes: the channel they last wrote on, the WhatsApp number and the DM conversation. */
export function replyTarget(person: ChatOwner): ReplyTarget {
  const last = lastInboundChat(person);
  const number = replyNumber(person);
  return { channel: last?.channel ?? null, record: last?.record ?? null, phone: number?.phone ?? null, phoneOf: number?.of ?? null, dm: dmTarget(person) };
}

export type ConversationState = StateOf<ConversationMessage> & {
  /** The record that owns the Conversation (a lead whose chat its client owns: the client). */
  owner: ChatOwner;
};

/**
 * The state of the Conversation this lead or client belongs to: its last
 * real message, whether a reply is owed, unread, current priority and the
 * waiting suggestion (model.conversationStateOf).
 */
export function conversationState(person: ChatOwner): ConversationState {
  const owner = conversationOwner(person);
  return { owner, ...conversationStateOf(conversationThread(owner), conversationReadAt(owner), readTrackingStartedAt()) };
}

export interface ConversationDetail {
  kind: "lead" | "client";
  contactId: number;
  name: string;
  href: string;
  phone: string | null;
  hasPhone: boolean;
  /** The channel a reply goes out on (the one the contact last wrote on), or null when there is none. */
  replyChannel: ReplyChannel | null;
  /** Whether a reply can be sent right now. */
  canReply: boolean;
  /** Why not, or a caveat (e.g. Meta's reply window), shown under the composer. */
  replyNote: string | null;
  /** Where to reply instead when Adonis can't (e.g. Meta Business Suite). */
  replyLink?: { label: string; href: string } | null;
  messages: ThreadMessage[];
  /** Triage of the latest inbound message — drives the pane header. */
  aiCategory: string | null;
  /** The current priority: only while a reply is owed. */
  aiPriority: Priority | null;
  aiSummary: string | null;
  sensitive: boolean;
  /** The suggested reply staff can approve and send, only while a reply is owed; never on a held (sensitive) message. */
  draft: { text: string; status: string } | null;
  /** True when the latest inbound message exists but was never triaged (AI failed at ingestion). */
  untriaged: boolean;
}

/** Which channel a reply would use and whether Meta / the bridge would allow it now. */
function replyState(kind: "lead" | "client", contactId: number, hasPhone: boolean): Pick<ConversationDetail, "replyChannel" | "canReply" | "replyNote" | "replyLink"> {
  const channel = lastInboundChat({ type: kind, id: contactId })?.channel ?? null;
  if (channel === "messenger" || channel === "instagram") {
    const target = dmTarget({ type: kind, id: contactId });
    const label = channel === "messenger" ? "Messenger" : "Instagram";
    if (!target || target.window === "closed") {
      return {
        replyChannel: channel,
        canReply: false,
        replyNote: `${label} only allows replies within 7 days of the customer's last message. You can reply once they write again.`,
      };
    }
    if (target.window === "human_only" && !humanAgentApproved()) {
      return {
        replyChannel: channel,
        canReply: false,
        replyNote: lateReplyMessage(label),
        replyLink: { label: "Open Meta Business Suite inbox", href: META_INBOX_URL },
      };
    }
    return {
      replyChannel: channel,
      canReply: true,
      replyNote:
        target.window === "human_only"
          ? `More than 24 hours since their last message: ${label} allows a reply from a person for up to 7 days, but no automatic replies.`
          : null,
    };
  }
  return hasPhone
    ? { replyChannel: "whatsapp", canReply: true, replyNote: null }
    : { replyChannel: null, canReply: false, replyNote: "No phone number on file for this contact." };
}

function toThread(rows: ConversationMessage[]): ThreadMessage[] {
  return rows.map((m) => ({
    id: m.pageId,
    direction: m.direction as ThreadMessage["direction"],
    channel: m.channel,
    content: m.content,
    status: m.status,
    aiGenerated: m.aiGenerated,
    sentAt: m.sentAt,
    createdAt: m.createdAt,
    ...(m.media ? { media: parseMedia(m.media) } : {}),
    ...(m.error ? { error: m.error } : {}),
  }));
}

/**
 * The inbox's reading pane for one Conversation: the thread (oldest first,
 * each message once), the contact, where a reply goes, the AI read and the
 * waiting suggestion. A lead whose chat its client owns opens the client's
 * Conversation. Null when the contact is gone.
 */
export function conversationDetail(person: ChatOwner): ConversationDetail | null {
  const owner = conversationOwner(person);
  const contact =
    owner.type === "lead"
      ? (() => {
          const lead = db.select().from(leads).where(eq(leads.id, owner.id)).get();
          if (!lead) return null;
          const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || lead.phone || lead.email || "Lead";
          return { name, href: `/leads/${owner.id}`, phone: lead.phone, hasPhone: !!lead.phone };
        })()
      : (() => {
          const client = db.select().from(clients).where(eq(clients.id, owner.id)).get();
          if (!client) return null;
          // No number on the client: a reply goes to the number of a lead whose chat it owns.
          const hasPhone = !!conversationPhone(owner);
          return { name: `${client.firstName} ${client.lastName}`.trim(), href: `/clients/${owner.id}`, phone: client.phone, hasPhone };
        })();
  if (!contact) return null;
  const rows = conversationThread(owner);
  const state = conversationStateOf(rows, conversationReadAt(owner), readTrackingStartedAt());
  const inbound = state.lastInbound;
  return {
    kind: owner.type,
    contactId: owner.id,
    ...contact,
    ...replyState(owner.type, owner.id, contact.hasPhone),
    messages: toThread(rows),
    aiCategory: inbound?.aiCategory ?? null,
    aiPriority: state.priority,
    aiSummary: inbound?.aiSummary ?? null,
    sensitive: !!inbound?.aiSensitive,
    draft: state.suggestion,
    untriaged: !!inbound && inbound.aiTriagedAt == null,
  };
}
