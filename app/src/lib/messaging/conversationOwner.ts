import "server-only";

import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { Client, ClientMessage, Lead, LeadMessage } from "@/lib/db/schema";
import { findClientByPhone } from "@/lib/clientMessages";
import { findLeadByPhone } from "@/lib/leads";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { byTime, dedupeMessages, isChatChannel } from "./conversationOwnerModel";

/**
 * Who owns a person's WhatsApp / Messenger / Instagram conversation.
 *
 * The rule: when a lead is linked to a client (leads.client_id), the client
 * owns the conversation. Inbound messages, sends from the lead page, phone
 * sends and the history backfill all write to the client; the lead page and
 * the inbox read the client's chat. A lead with no client owns its own.
 *
 * Rows written before this rule may still sit on the linked lead (and twice,
 * once on each record). Readers merge every record of the person and show
 * each message once (conversationOwnerModel); scripts/merge-duplicate-chats.cjs
 * moves the old rows over.
 */

export type ChatOwner = { type: "lead" | "client"; id: number };

/** The client a lead is linked to, when that client still exists. */
export function linkedClientId(leadId: number): number | null {
  const row = db
    .select({ clientId: schema.clients.id })
    .from(schema.leads)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.leads.clientId))
    .where(eq(schema.leads.id, leadId))
    .get();
  return row?.clientId ?? null;
}

/** The record that owns this lead's or client's conversation. */
export function conversationOwner(record: ChatOwner): ChatOwner {
  if (record.type === "client") return record;
  const clientId = linkedClientId(record.id);
  return clientId ? { type: "client", id: clientId } : record;
}

/** The leads linked to a client, oldest first. */
export function linkedLeadIds(clientId: number): number[] {
  return db
    .select({ id: schema.leads.id })
    .from(schema.leads)
    .where(eq(schema.leads.clientId, clientId))
    .orderBy(asc(schema.leads.id))
    .all()
    .map((r) => r.id);
}

/**
 * Every record the conversation's rows, read markers, tags and DM contacts may
 * sit under: the owner first, then the leads linked to it.
 */
export function conversationRecords(record: ChatOwner): ChatOwner[] {
  const owner = conversationOwner(record);
  if (owner.type === "lead") return [owner];
  return [owner, ...linkedLeadIds(owner.id).map((id) => ({ type: "lead" as const, id }))];
}

/** Lead id to client id, for every lead whose conversation its client owns. */
export function leadsOwnedByClients(): Map<number, number> {
  const rows = db
    .select({ leadId: schema.leads.id, clientId: schema.clients.id })
    .from(schema.leads)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.leads.clientId))
    .where(isNotNull(schema.leads.clientId))
    .all();
  return new Map(rows.map((r) => [r.leadId, r.clientId]));
}

export type InboundChatRoute =
  | { owner: "client"; client: Client; viaLead: Lead | null }
  | { owner: "lead"; lead: Lead };

/**
 * Where a message from this WhatsApp number goes: the client with the number;
 * else the lead with the number, or its client when the lead is linked to one.
 * Null for a number nobody has.
 */
export function routeChatByPhone(phone: string): InboundChatRoute | null {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const client = findClientByPhone(normalized);
  if (client) return { owner: "client", client, viaLead: null };
  const lead = findLeadByPhone(normalized);
  if (!lead) return null;
  const clientId = lead.clientId ? linkedClientId(lead.id) : null;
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

/** A message row from either table, with the record it sits on. */
export type PersonMessage = Omit<ClientMessage, "clientId"> & { from: ChatOwner };

function rowsOf(record: ChatOwner, opts: { chatOnly?: boolean } = {}): PersonMessage[] {
  const filterChat = <T extends { channel: string | null }>(rows: T[]) => (opts.chatOnly ? rows.filter((r) => isChatChannel(r.channel)) : rows);
  if (record.type === "lead") {
    const rows: LeadMessage[] = db
      .select()
      .from(schema.leadMessages)
      .where(eq(schema.leadMessages.leadId, record.id))
      .orderBy(asc(schema.leadMessages.createdAt))
      .all();
    return filterChat(rows).map(({ leadId: _leadId, ...m }) => ({ ...m, from: record }));
  }
  const rows: ClientMessage[] = db
    .select()
    .from(schema.clientMessages)
    .where(eq(schema.clientMessages.clientId, record.id))
    .orderBy(asc(schema.clientMessages.createdAt))
    .all();
  return filterChat(rows).map(({ clientId: _clientId, ...m }) => ({ ...m, from: record }));
}

/**
 * One person's whole thread, oldest first, each message once: the owner's rows
 * and the rows of every lead linked to it (the owner's copy wins).
 */
export function conversationMessages(record: ChatOwner): PersonMessage[] {
  const records = conversationRecords(record);
  return byTime(dedupeMessages(records.flatMap((r) => rowsOf(r))));
}

/**
 * What a lead page shows: the lead's own rows (emails, notes, drafts) and,
 * when its client owns the chat, the client's WhatsApp / Messenger /
 * Instagram messages, each message once.
 */
export function leadPageMessages(leadId: number): PersonMessage[] {
  const own = rowsOf({ type: "lead", id: leadId });
  const clientId = linkedClientId(leadId);
  if (!clientId) return own;
  return byTime(dedupeMessages([...rowsOf({ type: "client", id: clientId }, { chatOnly: true }), ...own]));
}

/** Rows of these records whose provider id is one of `ids`, for "already stored" checks. */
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
