import "server-only";

import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { ClientMessage, LeadMessage } from "@/lib/db/schema";
import { conversationRecords, leadsOwnedByClients, owningClientId, type ChatOwner } from "@/lib/messaging/conversationOwner";
import { CHAT_CHANNELS, dedupeMessages, isOwnedChatRow, readThroughId } from "@/lib/messaging/conversationOwnerModel";
import { compareThreadOrder, isRealMessage } from "./model";

/**
 * The TS path: one person's rows, gathered from both tables under the owner
 * rule (lib/messaging/conversationOwner) and shown each message once
 * (conversationOwnerModel dedupeMessages: the owner's copy kept, filled in
 * from the other copy's files and AI read).
 */

/** A message row from either table, with the record it sits on (viaLeadId: null on a lead row). */
export type PersonMessage = Omit<ClientMessage, "clientId" | "viaLeadId"> & { from: ChatOwner; viaLeadId: number | null };

/**
 * A message of a thread. `pageId`: an id safe to key it by on the page the
 * thread is for (a row read through from another record gets an id outside the
 * page's own, conversationOwnerModel readThroughId). `real`: not a note, a
 * manual or system row or an unsent AI draft (model.isRealMessage).
 */
export type ConversationMessage = PersonMessage & { pageId: number; real: boolean };

const tableOf = (m: PersonMessage) => m.from.type;

const fromLead = (rows: LeadMessage[]): PersonMessage[] => rows.map(({ leadId, ...m }) => ({ ...m, viaLeadId: null, from: { type: "lead", id: leadId } }));
const fromClient = (rows: ClientMessage[]): PersonMessage[] => rows.map(({ clientId, ...m }) => ({ ...m, from: { type: "client", id: clientId } }));

function rowsOf(record: ChatOwner, opts: { ownedChatOnly?: boolean } = {}): PersonMessage[] {
  const rows =
    record.type === "lead"
      ? fromLead(db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, record.id)).orderBy(asc(schema.leadMessages.createdAt), asc(schema.leadMessages.id)).all())
      : fromClient(db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, record.id)).orderBy(asc(schema.clientMessages.createdAt), asc(schema.clientMessages.id)).all());
  return opts.ownedChatOnly ? rows.filter(isOwnedChatRow) : rows;
}

/**
 * Give the owner's rows first, then the chat rows of the leads it owns (so the
 * owner's copy of a doubled message is the one kept): each message once, in
 * thread order (model.compareThreadOrder).
 */
function assemble(rows: PersonMessage[]): PersonMessage[] {
  return dedupeMessages(rows, tableOf).sort(compareThreadOrder);
}

function forPage(rows: PersonMessage[], page: ChatOwner): ConversationMessage[] {
  return rows.map((m) => ({
    ...m,
    pageId: m.from.type === page.type && m.from.id === page.id ? m.id : readThroughId(m.id),
    real: isRealMessage(m),
  }));
}

/**
 * One person's thread, oldest first, each message once.
 * - "conversation" (default): the Conversation the record belongs to: all of
 *   its owner's rows and the chat rows (no emails, notes or unsent drafts) of
 *   every lead whose chat the owner owns. Keyed for the owner's page.
 * - "leadPage": what a lead page shows: the lead's own rows (emails, notes,
 *   drafts) and, when its client owns the chat, the client's WhatsApp /
 *   Messenger / Instagram messages (the client's copy kept). Keyed for the lead.
 */
export function conversationThread(person: ChatOwner, opts: { view?: "conversation" | "leadPage" } = {}): ConversationMessage[] {
  if (opts.view === "leadPage" && person.type === "lead") {
    const own = rowsOf(person);
    const clientId = owningClientId(person.id);
    if (!clientId) return forPage(own.sort(compareThreadOrder), person);
    return forPage(assemble([...rowsOf({ type: "client", id: clientId }, { ownedChatOnly: true }), ...own]), person);
  }
  const [owner, ...leads] = conversationRecords(person);
  return forPage(assemble([...rowsOf(owner), ...leads.flatMap((r) => rowsOf(r, { ownedChatOnly: true }))]), owner);
}

type Window = { fromMs: number; toMs: number };

/**
 * Every stored message, grouped by Conversation (key "lead:<id>" or
 * "client:<id>", the owner), each message once. `offChat`: the rows of a lead
 * whose chat its client owns that are not chat (emails, notes, drafts): they
 * sit on the lead page only, in no Conversation. With a window, only rows
 * whose time (sent, else stored) is inside it.
 */
export function gatherConversations(window?: Window): { conversations: Map<string, { owner: ChatOwner; rows: PersonMessage[] }>; offChat: PersonMessage[] } {
  const inWindow = (t: typeof schema.leadMessages | typeof schema.clientMessages): SQL | undefined =>
    window ? and(sql`coalesce(${t.sentAt}, ${t.createdAt}) >= ${window.fromMs}`, sql`coalesce(${t.sentAt}, ${t.createdAt}) < ${window.toMs}`) : undefined;
  const clientRows = fromClient(
    db.select().from(schema.clientMessages).where(inWindow(schema.clientMessages)).orderBy(asc(schema.clientMessages.createdAt), asc(schema.clientMessages.id)).all(),
  );
  const leadRows = fromLead(db.select().from(schema.leadMessages).where(inWindow(schema.leadMessages)).orderBy(asc(schema.leadMessages.createdAt), asc(schema.leadMessages.id)).all());
  const ownedBy = leadsOwnedByClients();

  const grouped = new Map<string, { owner: ChatOwner; owned: PersonMessage[]; ownerRows: PersonMessage[] }>();
  const groupOf = (owner: ChatOwner) => {
    const key = `${owner.type}:${owner.id}`;
    let g = grouped.get(key);
    if (!g) grouped.set(key, (g = { owner, owned: [], ownerRows: [] }));
    return g;
  };
  for (const m of clientRows) groupOf(m.from).ownerRows.push(m);
  const offChat: PersonMessage[] = [];
  for (const m of leadRows) {
    const clientId = ownedBy.get(m.from.id);
    if (!clientId) groupOf(m.from).ownerRows.push(m);
    // Only its chat is the client's; the lead's emails, notes and drafts stay on the lead page.
    else if (isOwnedChatRow(m)) groupOf({ type: "client", id: clientId }).owned.push(m);
    else offChat.push(m);
  }
  const conversations = new Map<string, { owner: ChatOwner; rows: PersonMessage[] }>();
  for (const [key, g] of grouped) conversations.set(key, { owner: g.owner, rows: assemble([...g.ownerRows, ...g.owned]) });
  return { conversations, offChat };
}

/** A stored message in a time range, with the person it belongs to. */
export type RangeMessage = PersonMessage & {
  /** The Conversation's owner; for a row in no Conversation, the record it sits on. */
  person: ChatOwner;
  /** Its time: sent, else stored (ms). */
  at: number;
  real: boolean;
  /** False for a linked lead's email, note or draft that sits on the lead page only. */
  inConversation: boolean;
};

/**
 * Messages whose time (sent, else stored) is in [fromMs, toMs), each message
 * once and each person once. `realOnly`: only the real messages of
 * Conversations (no notes, manual or system rows, unsent drafts, and no
 * linked lead's emails), as the dashboard counts them.
 */
export function messagesInRange(fromMs: number, toMs: number, opts: { realOnly?: boolean } = {}): RangeMessage[] {
  const { conversations, offChat } = gatherConversations({ fromMs, toMs });
  const atOf = (m: PersonMessage) => (m.sentAt ?? m.createdAt).getTime();
  const out: RangeMessage[] = [];
  for (const { owner, rows } of conversations.values()) {
    for (const m of rows) {
      const real = isRealMessage(m);
      if (opts.realOnly && !real) continue;
      out.push({ ...m, person: owner, at: atOf(m), real, inConversation: true });
    }
  }
  if (!opts.realOnly) for (const m of offChat) out.push({ ...m, person: m.from, at: atOf(m), real: isRealMessage(m), inConversation: false });
  return out;
}

export type MessageTimes = { at: number; inboundAt: number | null };

type TimeRow = { id: number; at: number; inAt: number | null };

const later = (a: number | null | undefined, b: number | null | undefined): number | null => (a == null ? (b ?? null) : b == null ? a : Math.max(a, b));

function merge(a: MessageTimes | undefined, b: MessageTimes | undefined): MessageTimes | undefined {
  if (!a) return b;
  if (!b) return a;
  return { at: Math.max(a.at, b.at), inboundAt: later(a.inboundAt, b.inboundAt) };
}

/**
 * Each record's latest message and latest inbound message (ms, by stored
 * time), as its page shows them: a client's own rows plus the chat of every
 * lead whose chat it owns; a lead's own rows plus, when its client owns the
 * chat, the client's chat (WhatsApp, Messenger, Instagram; no unsent drafts).
 */
export function lastMessageTimes(): { lead: Map<number, MessageTimes>; client: Map<number, MessageTimes> } {
  const grouped = (t: typeof schema.leadMessages | typeof schema.clientMessages, idCol: SQL, chatOnly: boolean): Map<number, MessageTimes> => {
    const chat = chatOnly
      ? and(inArray(t.channel, [...CHAT_CHANNELS]), sql`not (${t.direction} = 'outbound' and ${t.aiGenerated} = 1 and ${t.sentAt} is null)`)
      : undefined;
    const rows = db
      .select({ id: sql<number>`${idCol}`, at: sql<number>`max(${t.createdAt})`, inAt: sql<number | null>`max(case when ${t.direction} = 'inbound' then ${t.createdAt} end)` })
      .from(t)
      .where(chat)
      .groupBy(idCol)
      .all() as TimeRow[];
    return new Map(rows.map((r) => [Number(r.id), { at: Number(r.at), inboundAt: r.inAt == null ? null : Number(r.inAt) }]));
  };
  const leadOwn = grouped(schema.leadMessages, sql`${schema.leadMessages.leadId}`, false);
  const leadChat = grouped(schema.leadMessages, sql`${schema.leadMessages.leadId}`, true);
  const clientOwn = grouped(schema.clientMessages, sql`${schema.clientMessages.clientId}`, false);
  const clientChat = grouped(schema.clientMessages, sql`${schema.clientMessages.clientId}`, true);

  const client = new Map(clientOwn);
  const lead = new Map(leadOwn);
  for (const [leadId, clientId] of leadsOwnedByClients()) {
    const c = merge(client.get(clientId), leadChat.get(leadId));
    if (c) client.set(clientId, c);
    const l = merge(leadOwn.get(leadId), clientChat.get(clientId));
    if (l) lead.set(leadId, l);
  }
  return { lead, client };
}
