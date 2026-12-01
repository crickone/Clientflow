import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import {
  clientMessages,
  clients,
  leadMessages,
  leads,
  tags as tagsTable,
  conversationTags,
} from "./db/schema";
import type { ThreadMessage } from "@/components/messaging/ConversationThread";
import { parseMedia } from "@/lib/inbox/mediaModel";
import { lastInboundChannel, type ReplyChannel } from "@/lib/messaging/reply";
import { getDmTarget, humanAgentApproved, lateReplyMessage, META_INBOX_URL } from "@/lib/social/dm";
import { chatFlags } from "@/lib/inbox/chatFlags";
import { readMarkers, readTrackingStartedAt } from "@/lib/inbox/conversationReads";
import { conversationMessages, conversationOwner, conversationPhone, leadsOwnedByClients } from "@/lib/messaging/conversationOwner";
import { isOwnedChatRow, readThroughId } from "@/lib/messaging/conversationOwnerModel";

export interface ConvTag {
  label: string;
  color: string | null;
  isCore: boolean;
}

export interface ConversationSummary {
  kind: "lead" | "client";
  contactId: number;
  name: string;
  href: string;
  channel: string | null;
  lastMessage: string;
  lastDirection: "outbound" | "inbound" | "note";
  lastAt: Date;
  /** AI triage rollup, taken from the latest inbound message. */
  aiCategory: string | null;
  aiPriority: "high" | "normal" | "low" | null;
  aiSummary: string | null;
  autoReplyStatus: string | null;
  tags: ConvTag[];
  /** The latest message came in (lib/inbox/chatFlags). */
  needsReply: boolean;
  /** The latest inbound message is newer than the last time staff opened the conversation. */
  unread: boolean;
  /** The latest message is inbound and has an AI draft waiting (drafted or held). AI only; decides neither flag above. */
  aiDraftWaiting: boolean;
  /** A lead row kept off the board (leads.inbox_only): a DM chat, not a lead. Always false for a client. */
  inboxOnly: boolean;
}

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

/**
 * Unified inbox feed: the most recent message per lead and per client that has a
 * conversation, newest first. Powers the Communication tab. Read-only; reuses the
 * existing per-contact threads for the actual reading/replying (for now).
 */
type Triageish = {
  id: number;
  aiCategory: string | null;
  aiPriority: string | null;
  aiSummary: string | null;
  autoReplyStatus: string | null;
};

export function listConversations(): ConversationSummary[] {
  // A lead whose chat its client owns is the client's conversation (one row
  // per person, lib/messaging/conversationOwner): its chat rows count there.
  const ownedBy = leadsOwnedByClients();
  const leadsOf = new Map<number, number[]>();
  for (const [leadId, clientId] of ownedBy) leadsOf.set(clientId, [...(leadsOf.get(clientId) ?? []), leadId]);

  type Row = (typeof leadMessages.$inferSelect) | (typeof clientMessages.$inferSelect);
  // Latest message + latest inbound message per conversation. Client rows are
  // read first, so on the same moment the client's copy of a doubled message wins.
  const last = new Map<string, Row>();
  const lastInbound = new Map<string, Row>();
  const take = (key: string, m: Row) => {
    const cur = last.get(key);
    if (!cur || m.createdAt.getTime() > cur.createdAt.getTime()) last.set(key, m);
    if (m.direction === "inbound") {
      const curIn = lastInbound.get(key);
      // At the same moment (a doubled message), the copy with an AI read carries it.
      const sameMoment = !!curIn && m.createdAt.getTime() === curIn.createdAt.getTime();
      if (!curIn || m.createdAt.getTime() > curIn.createdAt.getTime() || (sameMoment && curIn.aiCategory == null && m.aiCategory != null)) lastInbound.set(key, m);
    }
  };
  for (const m of db.select().from(clientMessages).orderBy(desc(clientMessages.createdAt)).all()) take(`client:${m.clientId}`, m);
  for (const m of db.select().from(leadMessages).orderBy(desc(leadMessages.createdAt)).all()) {
    const clientId = ownedBy.get(m.leadId);
    if (!clientId) take(`lead:${m.leadId}`, m);
    // Only its chat is the client's; the lead's emails, notes and drafts stay on the lead page.
    else if (isOwnedChatRow(m)) take(`client:${clientId}`, m);
  }
  const leadLast = new Map<number, Row>();
  const clientLast = new Map<number, Row>();
  for (const [key, m] of last) {
    const [kind, id] = key.split(":");
    (kind === "lead" ? leadLast : clientLast).set(Number(id), m);
  }
  /** The keys a conversation's reads and tags may sit under: its own, and its linked leads'. */
  const keysOf = (kind: "lead" | "client", id: number) => [`${kind}:${id}`, ...(kind === "client" ? (leadsOf.get(id) ?? []).map((l) => `lead:${l}`) : [])];

  // Tags grouped by conversation owner.
  const tagRows = db
    .select({
      ownerType: conversationTags.ownerType,
      ownerId: conversationTags.ownerId,
      label: tagsTable.label,
      color: tagsTable.color,
      isCore: tagsTable.isCore,
    })
    .from(conversationTags)
    .innerJoin(tagsTable, eq(tagsTable.id, conversationTags.tagId))
    .all();
  const tagsByOwner = new Map<string, ConvTag[]>();
  for (const t of tagRows) {
    const key = `${t.ownerType}:${t.ownerId}`;
    const arr = tagsByOwner.get(key) ?? [];
    arr.push({ label: t.label, color: t.color, isCore: t.isCore });
    tagsByOwner.set(key, arr);
  }

  const reads = readMarkers();
  const trackingSince = readTrackingStartedAt();
  /** The latest read across the conversation's records: a read under either owner counts. */
  const readOf = (kind: "lead" | "client", id: number): number | null => {
    const times = keysOf(kind, id).map((k) => reads.get(k)).filter((t): t is number => t != null);
    return times.length ? Math.max(...times) : null;
  };
  const tagsOf = (kind: "lead" | "client", id: number): ConvTag[] => {
    const seen = new Set<string>();
    const out: ConvTag[] = [];
    for (const k of keysOf(kind, id)) {
      for (const t of tagsByOwner.get(k) ?? []) {
        if (seen.has(t.label)) continue;
        seen.add(t.label);
        out.push(t);
      }
    }
    return out;
  };
  const out: ConversationSummary[] = [];

  const push = (
    kind: "lead" | "client",
    id: number,
    name: string,
    href: string,
    last: {
      id: number;
      channel: string | null;
      content: string;
      direction: "outbound" | "inbound" | "note";
      createdAt: Date;
    },
    inbound: (Triageish & { createdAt: Date }) | undefined,
    inboxOnly = false,
  ) => {
    const flags = chatFlags(
      { lastDirection: last.direction, lastInboundAt: inbound?.createdAt ?? null },
      readOf(kind, id),
      trackingSince,
    );
    const aiDraftWaiting =
      last.direction === "inbound" &&
      !!inbound &&
      // The same message: the latest is inbound, so the latest inbound is it (or its
      // other copy, at the same moment, when that copy carries the AI read).
      last.createdAt.getTime() === inbound.createdAt.getTime() &&
      (inbound.autoReplyStatus === "drafted" ||
        inbound.autoReplyStatus === "held");
    out.push({
      kind,
      contactId: id,
      name,
      href,
      channel: last.channel,
      lastMessage: last.content,
      lastDirection: last.direction,
      lastAt: last.createdAt,
      aiCategory: inbound?.aiCategory ?? null,
      aiPriority:
        (inbound?.aiPriority as ConversationSummary["aiPriority"]) ?? null,
      aiSummary: inbound?.aiSummary ?? null,
      autoReplyStatus: inbound?.autoReplyStatus ?? null,
      tags: tagsOf(kind, id),
      ...flags,
      aiDraftWaiting,
      inboxOnly,
    });
  };

  if (leadLast.size > 0) {
    const ids = [...leadLast.keys()];
    const rows = db.select().from(leads).where(inArray(leads.id, ids)).all();
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [leadId, msg] of leadLast) {
      const l = byId.get(leadId);
      if (!l) continue;
      const name =
        [l.firstName, l.lastName].filter(Boolean).join(" ").trim() ||
        l.phone ||
        l.email ||
        "Lead";
      push("lead", leadId, name, `/leads/${leadId}`, msg, lastInbound.get(`lead:${leadId}`), l.inboxOnly);
    }
  }

  if (clientLast.size > 0) {
    const ids = [...clientLast.keys()];
    const rows = db.select().from(clients).where(inArray(clients.id, ids)).all();
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [clientId, msg] of clientLast) {
      const c = byId.get(clientId);
      if (!c) continue;
      push(
        "client",
        clientId,
        `${c.firstName} ${c.lastName}`.trim(),
        `/clients/${clientId}`,
        msg,
        lastInbound.get(`client:${clientId}`),
      );
    }
  }

  out.sort((a, b) => {
    const pa = a.aiPriority ? PRIORITY_RANK[a.aiPriority] : 3;
    const pb = b.aiPriority ? PRIORITY_RANK[b.aiPriority] : 3;
    if (pa !== pb) return pa - pb;
    return new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime();
  });
  return out;
}

/** Which channel a reply would use and whether Meta / the bridge would allow it now. */
function replyState(
  kind: "lead" | "client",
  contactId: number,
  hasPhone: boolean,
): Pick<ConversationDetail, "replyChannel" | "canReply" | "replyNote" | "replyLink"> {
  const channel = lastInboundChannel(kind, contactId);
  if (channel === "messenger" || channel === "instagram") {
    const target = getDmTarget(kind, contactId);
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
  aiPriority: "high" | "normal" | "low" | null;
  aiSummary: string | null;
  sensitive: boolean;
  /** Staged AI reply awaiting approval, if any. */
  draft: { text: string; status: string } | null;
  /** True when the latest inbound message exists but was never triaged (AI failed at ingestion). */
  untriaged: boolean;
}

function triageOf(
  rows: Array<{
    direction: string;
    aiCategory: string | null;
    aiPriority: string | null;
    aiSummary: string | null;
    aiSensitive: boolean | null;
    aiSuggestedReply: string | null;
    autoReplyStatus: string | null;
    aiTriagedAt: Date | null;
  }>,
): Pick<
  ConversationDetail,
  "aiCategory" | "aiPriority" | "aiSummary" | "sensitive" | "draft" | "untriaged"
> {
  const inbound = [...rows].reverse().find((r) => r.direction === "inbound");
  return {
    aiCategory: inbound?.aiCategory ?? null,
    aiPriority: (inbound?.aiPriority as ConversationDetail["aiPriority"]) ?? null,
    aiSummary: inbound?.aiSummary ?? null,
    sensitive: !!inbound?.aiSensitive,
    draft:
      inbound?.aiSuggestedReply && inbound.autoReplyStatus === "drafted"
        ? { text: inbound.aiSuggestedReply, status: inbound.autoReplyStatus }
        : null,
    untriaged: !!inbound && inbound.aiTriagedAt == null,
  };
}

function toThread(rows: Array<{
  id: number;
  direction: string;
  channel: string | null;
  content: string;
  status: string | null;
  aiGenerated: boolean;
  sentAt: Date | null;
  createdAt: Date;
  media: string | null;
  error?: string | null;
}>): ThreadMessage[] {
  return rows.map((m) => ({
    id: m.id,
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
 * Full thread + contact details for one conversation, oldest-first. Powers the
 * right pane of the Communication inbox. A lead whose chat its client owns
 * opens the client's conversation (lib/messaging/conversationOwner), which
 * holds both records' chat messages, each once. Returns null if the contact
 * is gone.
 */
export function getConversationThread(
  kind: "lead" | "client",
  contactId: number,
): ConversationDetail | null {
  const owner = conversationOwner({ type: kind, id: contactId });
  if (owner.type === "lead") {
    const lead = db.select().from(leads).where(eq(leads.id, owner.id)).get();
    if (!lead) return null;
    const rows = db
      .select()
      .from(leadMessages)
      .where(eq(leadMessages.leadId, owner.id))
      .orderBy(leadMessages.createdAt)
      .all();
    const name =
      [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() ||
      lead.phone ||
      lead.email ||
      "Lead";
    return {
      kind: "lead",
      contactId: owner.id,
      name,
      href: `/leads/${owner.id}`,
      phone: lead.phone,
      hasPhone: !!lead.phone,
      ...replyState("lead", owner.id, !!lead.phone),
      messages: toThread(rows),
      ...triageOf(rows),
    };
  }

  const client = db.select().from(clients).where(eq(clients.id, owner.id)).get();
  if (!client) return null;
  // Rows read through from a linked lead get ids that never meet the client's own.
  const rows = conversationMessages(owner).map((m) => (m.from.type === "client" ? m : { ...m, id: readThroughId(m.id) }));
  return {
    kind: "client",
    contactId: owner.id,
    name: `${client.firstName} ${client.lastName}`.trim(),
    href: `/clients/${owner.id}`,
    phone: client.phone,
    // No number on the client: a reply goes to the number of a lead whose chat it owns.
    hasPhone: !!conversationPhone(owner),
    ...replyState("client", owner.id, !!conversationPhone(owner)),
    messages: toThread(rows),
    ...triageOf(rows),
  };
}
