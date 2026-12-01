import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { Client, ClientMessage, Lead, LeadMessage } from "@/lib/db/schema";
import { findClientByPhone } from "@/lib/clientMessages";
import { findLeadByPhone } from "@/lib/leads";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { byTime, clientOwnsLeadChat, dedupeMessages, isOwnedChatRow } from "./conversationOwnerModel";

/**
 * Who owns a person's WhatsApp / Messenger / Instagram conversation.
 *
 * The rule: a lead linked to a client (leads.client_id) hands its chat to the
 * client when both have the same number, or the client has none
 * (conversationOwnerModel.clientOwnsLeadChat). Then inbound messages, sends
 * from the lead page, phone sends and the history fill write to the client,
 * and the lead page and the inbox read the client's chat. Otherwise (no
 * client, or a different number: a different WhatsApp chat) the lead owns
 * its own chat, as before.
 *
 * Rows written before this rule may still sit on the linked lead (and twice,
 * once on each record). Readers merge the owner's rows with the linked
 * leads' chat rows and show each message once (conversationOwnerModel);
 * scripts/merge-duplicate-chats.cjs moves the old rows over.
 */

export type ChatOwner = { type: "lead" | "client"; id: number };

type LinkRow = { leadId: number; leadPhone: string | null; clientId: number; clientPhone: string | null };

function owns(r: LinkRow): boolean {
  return clientOwnsLeadChat(normalizePhone(r.leadPhone ?? "") || "", normalizePhone(r.clientPhone ?? "") || "");
}

function links(where: SQL | undefined): LinkRow[] {
  return db
    .select({ leadId: schema.leads.id, leadPhone: schema.leads.phone, clientId: schema.clients.id, clientPhone: schema.clients.phone })
    .from(schema.leads)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.leads.clientId))
    .where(where)
    .all();
}

/** The client that owns this lead's chat, or null when the lead owns its own. */
export function owningClientId(leadId: number): number | null {
  const row = links(eq(schema.leads.id, leadId))[0];
  return row && owns(row) ? row.clientId : null;
}

/** The record that owns this lead's or client's conversation. */
export function conversationOwner(record: ChatOwner): ChatOwner {
  if (record.type === "client") return record;
  const clientId = owningClientId(record.id);
  return clientId ? { type: "client", id: clientId } : record;
}

/** The leads whose chat this client owns, oldest first. */
export function ownedLeadIds(clientId: number): number[] {
  return links(eq(schema.leads.clientId, clientId))
    .filter(owns)
    .map((r) => r.leadId)
    .sort((a, b) => a - b);
}

/**
 * Every record the conversation's rows, read markers, tags and DM contacts may
 * sit under: the owner first, then the leads whose chat it owns.
 */
export function conversationRecords(record: ChatOwner): ChatOwner[] {
  const owner = conversationOwner(record);
  if (owner.type === "lead") return [owner];
  return [owner, ...ownedLeadIds(owner.id).map((id) => ({ type: "lead" as const, id }))];
}

/** Lead id to client id, for every lead whose chat its client owns. */
export function leadsOwnedByClients(): Map<number, number> {
  return new Map(links(isNotNull(schema.leads.clientId)).filter(owns).map((r) => [r.leadId, r.clientId]));
}

/**
 * SQL rows (lead_id, client_id) of leadsOwnedByClients, for queries that fold
 * a linked lead into its client. Ids are integers from the database.
 */
export function ownedPairsSql(): SQL {
  const pairs = [...leadsOwnedByClients()];
  if (pairs.length === 0) return sql.raw(`SELECT NULL AS lead_id, NULL AS client_id WHERE 0`);
  return sql.raw(`SELECT column1 AS lead_id, column2 AS client_id FROM (VALUES ${pairs.map(([l, c]) => `(${Math.trunc(l)}, ${Math.trunc(c)})`).join(", ")})`);
}

/**
 * Every lead / client message row with the conversation it belongs to: a
 * lead whose chat its client owns counts as the client's conversation, for
 * its chat rows only (its emails, notes and drafts stay off the inbox).
 * Columns: kind ('lead' | 'client'), owner_id, src ('lead' | 'client'), id,
 * direction, channel, created_at, at (sent_at, else created_at), ai_category.
 */
export function personMessagesSql(): SQL {
  return sql`
    WITH owned AS (${ownedPairsSql()})
    SELECT 'client' AS kind, m.client_id AS owner_id, 'client' AS src, m.id, m.direction, m.channel,
           m.created_at, coalesce(m.sent_at, m.created_at) AS at, m.ai_category
    FROM client_messages m
    UNION ALL
    SELECT CASE WHEN o.client_id IS NULL THEN 'lead' ELSE 'client' END, coalesce(o.client_id, m.lead_id), 'lead', m.id, m.direction, m.channel,
           m.created_at, coalesce(m.sent_at, m.created_at), m.ai_category
    FROM lead_messages m
    LEFT JOIN owned o ON o.lead_id = m.lead_id
    WHERE o.client_id IS NULL
       OR (m.channel IN ('whatsapp', 'messenger', 'instagram') AND NOT (m.direction = 'outbound' AND m.ai_generated = 1 AND m.sent_at IS NULL))
  `;
}

/** Read markers keyed the same way: a read under an owned lead counts for its client. Columns: kind, owner_id, read_at. */
export function personReadsSql(): SQL {
  return sql`
    WITH owned AS (${ownedPairsSql()})
    SELECT CASE WHEN o.client_id IS NULL THEN r.owner_type ELSE 'client' END AS kind,
           coalesce(o.client_id, r.owner_id) AS owner_id, r.read_at
    FROM conversation_reads r
    LEFT JOIN owned o ON r.owner_type = 'lead' AND o.lead_id = r.owner_id
  `;
}

export type InboundChatRoute =
  | { owner: "client"; client: Client; viaLead: Lead | null }
  | { owner: "lead"; lead: Lead };

/**
 * Where a message from this WhatsApp number goes: the client with the number
 * (viaLead: a lead of theirs with the same number, whose card hears about
 * the reply); else the lead with the number, or its client when the client
 * owns the lead's chat (no number of its own). Null for an unknown number.
 */
export function routeChatByPhone(phone: string): InboundChatRoute | null {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const client = findClientByPhone(normalized);
  if (client) {
    const via = db
      .select()
      .from(schema.leads)
      .where(eq(schema.leads.clientId, client.id))
      .all()
      .filter((l) => normalizePhone(l.phone) === normalized)
      // As findLeadByPhone: the card on the board, then the newest.
      .sort((a, b) => Number(a.inboxOnly) - Number(b.inboxOnly) || b.id - a.id)[0];
    return { owner: "client", client, viaLead: via ?? null };
  }
  const lead = findLeadByPhone(normalized);
  if (!lead) return null;
  const clientId = owningClientId(lead.id);
  const linked = clientId ? db.select().from(schema.clients).where(eq(schema.clients.id, clientId)).get() : undefined;
  if (linked) return { owner: "client", client: linked, viaLead: lead };
  return { owner: "lead", lead };
}

/** The owner of a WhatsApp number's conversation, or null for an unknown number. */
export function chatOwnerForPhone(phone: string): ChatOwner | null {
  const route = routeChatByPhone(phone);
  if (!route) return null;
  return route.owner === "client" ? { type: "client", id: route.client.id } : { type: "lead", id: route.lead.id };
}

/**
 * Roles of a lead that is past the enquiry: it came in, was won or lost, or
 * is a member's earlier card (repeat, lapsed). Only a card still before the
 * visit (new, engaged, booked, no-show) is open for a reply to move.
 */
const CLOSED_ROLES = ["attended", "won", "repeat", "lapsed", "lost"];

/**
 * The lead card a client's message is a reply on when no lead of theirs has
 * the number (or DM contact) that wrote: their one open linked lead (still
 * before the visit, not Inbox-only). With several open leads, or none, no card is
 * picked (null), so no lead moves on a guess.
 */
export function soleOpenLinkedLead(clientId: number): number | null {
  const open = db
    .select({ id: schema.leads.id, role: schema.pipelineStages.role })
    .from(schema.leads)
    .leftJoin(schema.pipelineStages, eq(schema.pipelineStages.id, schema.leads.stageId))
    .where(and(eq(schema.leads.clientId, clientId), eq(schema.leads.inboxOnly, false)))
    .all()
    .filter((l) => !l.role || !CLOSED_ROLES.includes(l.role));
  return open.length === 1 ? open[0].id : null;
}

/** How many leads are linked to a client. */
export function linkedLeadCount(clientId: number): number {
  return db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.clientId, clientId)).all().length;
}

/** A record's phone number as stored, or null when it has none (or is gone). */
export function recordPhone(record: ChatOwner): string | null {
  const row =
    record.type === "lead"
      ? db.select({ phone: schema.leads.phone }).from(schema.leads).where(eq(schema.leads.id, record.id)).get()
      : db.select({ phone: schema.clients.phone }).from(schema.clients).where(eq(schema.clients.id, record.id)).get();
  return row?.phone?.trim() ? row.phone : null;
}

/** The first phone number among the conversation's records (the owner first, then its leads oldest first). */
export function conversationPhone(record: ChatOwner): string | null {
  for (const r of [record, ...conversationRecords(record)]) {
    const p = recordPhone(r);
    if (p) return p;
  }
  return null;
}

/**
 * The record whose number wrote the latest inbound WhatsApp message of the
 * conversation: a lead row's lead, a client row's via-lead, else the client.
 * Null when nobody has written on WhatsApp.
 */
export function lastWhatsAppWriter(record: ChatOwner): ChatOwner | null {
  let latest: { at: number; writer: ChatOwner } | null = null;
  for (const r of conversationRecords(record)) {
    const row =
      r.type === "lead"
        ? db
            .select({ at: schema.leadMessages.createdAt, via: sql<number | null>`NULL` })
            .from(schema.leadMessages)
            .where(and(eq(schema.leadMessages.leadId, r.id), eq(schema.leadMessages.direction, "inbound"), eq(schema.leadMessages.channel, "whatsapp")))
            .orderBy(desc(schema.leadMessages.createdAt), desc(schema.leadMessages.id))
            .get()
        : db
            .select({ at: schema.clientMessages.createdAt, via: schema.clientMessages.viaLeadId })
            .from(schema.clientMessages)
            .where(and(eq(schema.clientMessages.clientId, r.id), eq(schema.clientMessages.direction, "inbound"), eq(schema.clientMessages.channel, "whatsapp")))
            .orderBy(desc(schema.clientMessages.createdAt), desc(schema.clientMessages.id))
            .get();
    if (!row) continue;
    const writer: ChatOwner = row.via != null ? { type: "lead", id: Number(row.via) } : r;
    // The owner's row comes first and wins a tie.
    if (!latest || row.at.getTime() > latest.at) latest = { at: row.at.getTime(), writer };
  }
  return latest?.writer ?? null;
}

/**
 * The number a WhatsApp to this record goes to. A lead: its own number. A
 * client: the number that wrote the latest inbound message of its chat (a
 * linked lead's, when that lead wrote), else the client's own, else the
 * oldest owned lead's.
 */
export function replyPhoneFor(record: ChatOwner): string | null {
  if (record.type === "lead") return recordPhone(record) ?? conversationPhone(record);
  const writer = lastWhatsAppWriter(record);
  return (writer ? recordPhone(writer) : null) ?? conversationPhone(record);
}

/** A message row from either table, with the record it sits on (viaLeadId: null on a lead row). */
export type PersonMessage = Omit<ClientMessage, "clientId" | "viaLeadId"> & { from: ChatOwner; viaLeadId: number | null };

function rowsOf(record: ChatOwner, opts: { ownedChatOnly?: boolean } = {}): PersonMessage[] {
  const keep = <T extends { channel: string | null; direction: string; aiGenerated: boolean; sentAt: Date | null }>(rows: T[]) =>
    opts.ownedChatOnly ? rows.filter(isOwnedChatRow) : rows;
  if (record.type === "lead") {
    const rows: LeadMessage[] = db
      .select()
      .from(schema.leadMessages)
      .where(eq(schema.leadMessages.leadId, record.id))
      .orderBy(asc(schema.leadMessages.createdAt))
      .all();
    return keep(rows).map(({ leadId: _leadId, ...m }) => ({ ...m, viaLeadId: null, from: record }));
  }
  const rows: ClientMessage[] = db
    .select()
    .from(schema.clientMessages)
    .where(eq(schema.clientMessages.clientId, record.id))
    .orderBy(asc(schema.clientMessages.createdAt))
    .all();
  return keep(rows).map(({ clientId: _clientId, ...m }) => ({ ...m, from: record }));
}

const tableOf = (m: PersonMessage) => m.from.type;

/**
 * One person's thread, oldest first, each message once: all of the owner's
 * rows, and the chat rows (no emails, notes or unsent drafts) of every lead
 * whose chat it owns. The owner's copy of a doubled message is kept, filled
 * in from the other copy.
 */
export function conversationMessages(record: ChatOwner): PersonMessage[] {
  const [owner, ...leads] = conversationRecords(record);
  return byTime(dedupeMessages([...rowsOf(owner), ...leads.flatMap((r) => rowsOf(r, { ownedChatOnly: true }))], tableOf));
}

/**
 * What a lead page shows: the lead's own rows (emails, notes, drafts) and,
 * when its client owns the chat, the client's WhatsApp / Messenger /
 * Instagram messages, each message once (the client's copy kept).
 */
export function leadPageMessages(leadId: number): PersonMessage[] {
  const own = rowsOf({ type: "lead", id: leadId });
  const clientId = owningClientId(leadId);
  if (!clientId) return own;
  const clientChat = rowsOf({ type: "client", id: clientId }, { ownedChatOnly: true });
  return byTime(dedupeMessages([...clientChat, ...own], tableOf));
}

/** Provider ids among these records' rows that are one of `ids`, for "already stored" checks. */
export function storedProviderIds(records: ChatOwner[], ids: string[]): Set<string> {
  const known = new Set<string>();
  if (ids.length === 0) return known;
  const leadIds = records.filter((r) => r.type === "lead").map((r) => r.id);
  const clientIds = records.filter((r) => r.type === "client").map((r) => r.id);
  if (leadIds.length) {
    for (const r of db
      .select({ id: schema.leadMessages.providerMessageId })
      .from(schema.leadMessages)
      .where(and(inArray(schema.leadMessages.leadId, leadIds), inArray(schema.leadMessages.providerMessageId, ids)))
      .all())
      if (r.id) known.add(r.id);
  }
  if (clientIds.length) {
    for (const r of db
      .select({ id: schema.clientMessages.providerMessageId })
      .from(schema.clientMessages)
      .where(and(inArray(schema.clientMessages.clientId, clientIds), inArray(schema.clientMessages.providerMessageId, ids)))
      .all())
      if (r.id) known.add(r.id);
  }
  return known;
}
