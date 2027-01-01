import "server-only";

import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { clients, conversationTags, leads, tags as tagsTable } from "@/lib/db/schema";
import { leadsOwnedByClients } from "@/lib/messaging/conversationOwner";
import { conversationStateOf, type Priority } from "./model";
import { latestRead, readMarkers, readTrackingStartedAt } from "./reads";
import { gatherConversations } from "./rows";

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
  /** The last real message (else, when there is none, the latest row). */
  channel: string | null;
  lastMessage: string;
  lastDirection: "outbound" | "inbound" | "note";
  lastAt: Date;
  /** AI triage rollup, taken from the latest inbound message. */
  aiCategory: string | null;
  /** The current priority: the AI's, only while a reply is owed. */
  aiPriority: Priority | null;
  aiSummary: string | null;
  autoReplyStatus: string | null;
  tags: ConvTag[];
  /** The last real message is theirs. */
  needsReply: boolean;
  /** The latest inbound message is newer than the last time staff opened the conversation. */
  unread: boolean;
  /** A reply is owed and the AI left it to staff: a suggestion waits, or the message was drafted or held (model awaitingStaffReview). */
  aiDraftWaiting: boolean;
  /** A lead row kept off the board (leads.inbox_only): a DM chat, not a lead. Always false for a client. */
  inboxOnly: boolean;
  /** True when the contact has ever sent at least one inbound message (not a one-way automated send). */
  hasInbound: boolean;
}

const PRIORITY_RANK: Record<string, number> = { high: 0, normal: 1, low: 2 };

const leadName = (l: { firstName: string | null; lastName: string | null; phone: string | null; email: string | null }) =>
  [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || l.phone || l.email || "Lead";

/**
 * Every Conversation with its state, current priority first, then newest
 * first. One row per person: a lead whose chat its client owns is the
 * client's Conversation, and its read markers and tags count there.
 */
export function listConversations(): ConversationSummary[] {
  const { conversations } = gatherConversations();
  const leadsOf = new Map<number, number[]>();
  for (const [leadId, clientId] of leadsOwnedByClients()) {
    let list = leadsOf.get(clientId);
    if (!list) {
      list = [];
      leadsOf.set(clientId, list);
    }
    list.push(leadId);
  }
  /** The records a conversation's reads and tags may sit under: its own, and its linked leads'. */
  const recordsOf = (kind: "lead" | "client", id: number) => [{ type: kind, id }, ...(kind === "client" ? (leadsOf.get(id) ?? []).map((l) => ({ type: "lead" as const, id: l })) : [])];

  const tagsByOwner = new Map<string, ConvTag[]>();
  for (const t of db
    .select({ ownerType: conversationTags.ownerType, ownerId: conversationTags.ownerId, label: tagsTable.label, color: tagsTable.color, isCore: tagsTable.isCore })
    .from(conversationTags)
    .innerJoin(tagsTable, eq(tagsTable.id, conversationTags.tagId))
    .all()) {
    const key = `${t.ownerType}:${t.ownerId}`;
    let list = tagsByOwner.get(key);
    if (!list) {
      list = [];
      tagsByOwner.set(key, list);
    }
    list.push({ label: t.label, color: t.color, isCore: t.isCore });
  }
  const tagsOf = (kind: "lead" | "client", id: number): ConvTag[] => {
    const seen = new Set<string>();
    const out: ConvTag[] = [];
    for (const r of recordsOf(kind, id)) {
      for (const t of tagsByOwner.get(`${r.type}:${r.id}`) ?? []) {
        if (seen.has(t.label)) continue;
        seen.add(t.label);
        out.push(t);
      }
    }
    return out;
  };

  const markers = readMarkers();
  const since = readTrackingStartedAt();
  const ids = (kind: "lead" | "client") => [...conversations.values()].filter((c) => c.owner.type === kind).map((c) => c.owner.id);
  const leadIds = ids("lead");
  const clientIds = ids("client");
  const leadsById = new Map((leadIds.length ? db.select().from(leads).where(inArray(leads.id, leadIds)).all() : []).map((l) => [l.id, l]));
  const clientsById = new Map((clientIds.length ? db.select().from(clients).where(inArray(clients.id, clientIds)).all() : []).map((c) => [c.id, c]));

  const out: ConversationSummary[] = [];
  for (const { owner, rows } of conversations.values()) {
    const lead = owner.type === "lead" ? leadsById.get(owner.id) : undefined;
    const client = owner.type === "client" ? clientsById.get(owner.id) : undefined;
    if (!lead && !client) continue;
    const state = conversationStateOf(rows, latestRead(recordsOf(owner.type, owner.id), markers), since);
    const shown = state.lastReal ?? state.last;
    if (!shown) continue;
    const inbound = state.lastInbound;
    out.push({
      kind: owner.type,
      contactId: owner.id,
      name: lead ? leadName(lead) : `${client!.firstName} ${client!.lastName}`.trim(),
      href: `/${owner.type === "lead" ? "leads" : "clients"}/${owner.id}`,
      channel: shown.channel,
      lastMessage: shown.content,
      lastDirection: shown.direction,
      lastAt: shown.createdAt,
      aiCategory: inbound?.aiCategory ?? null,
      aiPriority: state.priority,
      aiSummary: inbound?.aiSummary ?? null,
      autoReplyStatus: inbound?.autoReplyStatus ?? null,
      tags: tagsOf(owner.type, owner.id),
      needsReply: state.needsReply,
      unread: state.unread,
      aiDraftWaiting: state.awaitingStaffReview,
      inboxOnly: lead?.inboxOnly ?? false,
      hasInbound: Boolean(inbound),
    });
  }

  out.sort((a, b) => {
    const pa = a.aiPriority ? PRIORITY_RANK[a.aiPriority] : 3;
    const pb = b.aiPriority ? PRIORITY_RANK[b.aiPriority] : 3;
    if (pa !== pb) return pa - pb;
    return b.lastAt.getTime() - a.lastAt.getTime();
  });
  return out;
}
