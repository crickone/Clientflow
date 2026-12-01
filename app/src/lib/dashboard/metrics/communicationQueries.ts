import "server-only";

import { and, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getGmailConnection } from "@/lib/gmail";
import { getImapConnection } from "@/lib/imapEmail";
import { countUnreadChats } from "@/lib/inbox/conversationReads";
import { countUnreadEmailThreads } from "@/lib/inbox/unified";
import { PENDING_STATUSES } from "@/lib/leadFlows/flowModel";
import type { MsgRow } from "./communication";
import { leadsOwnedByClients, personMessagesSql } from "@/lib/messaging/conversationOwner";
import { isOwnedChatRow, MessageSet } from "@/lib/messaging/conversationOwnerModel";

const d = (ms: number) => new Date(ms);

export function unreadEmails(): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.emailMessages)
    .where(and(eq(schema.emailMessages.direction, "in"), eq(schema.emailMessages.isRead, false)))
    .get();
  return Number(row?.n ?? 0);
}

/**
 * What the inbox's Unread view lists: email threads with an unopened inbound
 * message from a person (only when email is two-way, since the sent log has
 * nothing unread), plus WhatsApp / Messenger / Instagram chats with a message
 * newer than the last time staff opened them. Automated mail, promotions and
 * spam chats are left out, as in the view (lib/inbox/emailDisplay inUnreadView).
 */
export function countUnreadInbox(opts: { twoWayEmail: boolean }): { emails: number; chats: number; total: number } {
  const emails = opts.twoWayEmail ? countUnreadEmailThreads() : 0;
  const chats = countUnreadChats();
  return { emails, chats, total: emails + chats };
}

/** The dashboard's "Unread messages" and the Inbox nav badge, for this tenant. */
export function unreadMessages(tenantId: number): { emails: number; chats: number; total: number } {
  // Same test as the Inbox page: Gmail or IMAP connected means two-way email.
  const twoWayEmail = !!(getGmailConnection(tenantId) ?? getImapConnection(tenantId));
  return countUnreadInbox({ twoWayEmail });
}

type Triaged = {
  direction: "outbound" | "inbound" | "note";
  channel: string | null;
  at: number;
  aiCategory: string | null;
  aiPriority: string | null;
  autoReplyStatus: string | null;
  triagedAt: Date | null;
};

function toRow(source: "lead" | "client", convo: string, r: Triaged): MsgRow {
  return {
    source,
    convo,
    direction: r.direction === "inbound" ? "inbound" : "outbound",
    atMs: Number(r.at),
    channel: r.channel,
    aiCategory: r.aiCategory,
    aiPriority: r.aiPriority,
    autoReplyStatus: r.autoReplyStatus,
    triagedAtMs: r.triagedAt ? r.triagedAt.getTime() : null,
  };
}

/**
 * Every real message (lead, client and Gmail) with a time in [fromMs, toMs).
 * Notes and the manual/system channels are not conversation; Gmail rows with
 * no internalDate cannot be placed in time and are skipped. A lead linked to
 * a client that owns its chat is the client's conversation
 * (lib/messaging/conversationOwner): its chat rows count there, a message
 * stored on both records counts once, and its emails and drafts are left
 * out, as the inbox leaves them out.
 */
export function loadMessages(fromMs: number, toMs: number): MsgRow[] {
  const out: MsgRow[] = [];

  const clientAt = sql<number>`coalesce(${schema.clientMessages.sentAt}, ${schema.clientMessages.createdAt})`;
  const clientRows = db
    .select({
      clientId: schema.clientMessages.clientId,
      direction: schema.clientMessages.direction,
      channel: schema.clientMessages.channel,
      at: clientAt,
      aiCategory: schema.clientMessages.aiCategory,
      aiPriority: schema.clientMessages.aiPriority,
      autoReplyStatus: schema.clientMessages.autoReplyStatus,
      triagedAt: schema.clientMessages.aiTriagedAt,
      providerMessageId: schema.clientMessages.providerMessageId,
      content: schema.clientMessages.content,
    })
    .from(schema.clientMessages)
    .where(
      and(
        sql`${schema.clientMessages.direction} != 'note'`,
        sql`(${schema.clientMessages.channel} is null or ${schema.clientMessages.channel} not in ('manual', 'system'))`,
        sql`${clientAt} >= ${fromMs}`,
        sql`${clientAt} < ${toMs}`,
      ),
    )
    .all();
  const seen = new Map<number, MessageSet>();
  const seenFor = (clientId: number) => {
    let set = seen.get(clientId);
    if (!set) seen.set(clientId, (set = new MessageSet()));
    return set;
  };
  const keyed = (r: { direction: string; channel: string | null; at: number; providerMessageId: string | null; content: string }) => ({
    providerMessageId: r.providerMessageId,
    channel: r.channel,
    direction: r.direction,
    content: r.content,
    sentAt: Number(r.at),
    createdAt: Number(r.at),
  });
  for (const r of clientRows) {
    seenFor(r.clientId).add(keyed(r), "client");
    out.push(toRow("client", `client:${r.clientId}`, r));
  }

  const ownedBy = leadsOwnedByClients();
  const leadAt = sql<number>`coalesce(${schema.leadMessages.sentAt}, ${schema.leadMessages.createdAt})`;
  const leadRows = db
    .select({
      leadId: schema.leadMessages.leadId,
      direction: schema.leadMessages.direction,
      channel: schema.leadMessages.channel,
      at: leadAt,
      aiCategory: schema.leadMessages.aiCategory,
      aiPriority: schema.leadMessages.aiPriority,
      autoReplyStatus: schema.leadMessages.autoReplyStatus,
      triagedAt: schema.leadMessages.aiTriagedAt,
      providerMessageId: schema.leadMessages.providerMessageId,
      content: schema.leadMessages.content,
      aiGenerated: schema.leadMessages.aiGenerated,
      sentAt: schema.leadMessages.sentAt,
    })
    .from(schema.leadMessages)
    .where(
      and(
        sql`${schema.leadMessages.direction} != 'note'`,
        sql`(${schema.leadMessages.channel} is null or ${schema.leadMessages.channel} not in ('manual', 'system'))`,
        sql`${leadAt} >= ${fromMs}`,
        sql`${leadAt} < ${toMs}`,
      ),
    )
    .all();
  for (const r of leadRows) {
    const clientId = ownedBy.get(r.leadId);
    if (!clientId) {
      out.push(toRow("lead", `lead:${r.leadId}`, r));
      continue;
    }
    // As the inbox: only the chat of a lead its client owns is a conversation (the client's);
    // its emails and drafts are on the lead page, not in any inbox conversation.
    if (!isOwnedChatRow(r)) continue;
    const set = seenFor(clientId);
    if (set.match(keyed(r), "lead")) continue;
    set.add(keyed(r), "lead");
    out.push(toRow("lead", `client:${clientId}`, r));
  }

  const mailRows = db
    .select({
      id: schema.emailMessages.id,
      threadId: schema.emailMessages.gmailThreadId,
      direction: schema.emailMessages.direction,
      at: schema.emailMessages.internalDate,
    })
    .from(schema.emailMessages)
    .where(and(isNotNull(schema.emailMessages.internalDate), gte(schema.emailMessages.internalDate, d(fromMs)), lt(schema.emailMessages.internalDate, d(toMs))))
    .all();
  for (const r of mailRows) {
    out.push({
      source: "gmail",
      // No thread id: treat the message as its own standalone conversation.
      convo: r.threadId ? `thread:${r.threadId}` : `email:${r.id}`,
      direction: r.direction === "in" ? "inbound" : "outbound",
      atMs: (r.at as Date).getTime(),
      channel: "email",
      aiCategory: null,
      aiPriority: null,
      autoReplyStatus: null,
      triagedAtMs: null,
    });
  }
  return out;
}

/** Inbound lead/client messages triaged in range: how many, how many auto-sent, how many waiting for review. */
export function triageReplyCounts(fromMs: number, toMs: number): { triaged: number; autoSent: number; forReview: number } {
  let triaged = 0;
  let autoSent = 0;
  let forReview = 0;
  for (const t of [schema.leadMessages, schema.clientMessages]) {
    const rows = db
      .select({ status: t.autoReplyStatus, n: sql<number>`count(*)` })
      .from(t)
      .where(and(eq(t.direction, "inbound"), isNotNull(t.aiTriagedAt), gte(t.aiTriagedAt, d(fromMs)), lt(t.aiTriagedAt, d(toMs))))
      .groupBy(t.autoReplyStatus)
      .all();
    for (const r of rows) {
      const n = Number(r.n);
      triaged += n;
      if (r.status === "auto_sent") autoSent += n;
      if (r.status === "drafted" || r.status === "held") forReview += n;
    }
  }
  return { triaged, autoSent, forReview };
}

/** Tags added to conversations in range, most used first. */
export function topTags(fromMs: number, toMs: number, limit: number): { label: string; value: number }[] {
  return db
    .select({ label: schema.tags.label, value: sql<number>`count(*)` })
    .from(schema.conversationTags)
    .innerJoin(schema.tags, eq(schema.tags.id, schema.conversationTags.tagId))
    .where(and(gte(schema.conversationTags.createdAt, d(fromMs)), lt(schema.conversationTags.createdAt, d(toMs))))
    .groupBy(schema.tags.id)
    .orderBy(sql`count(*) desc`)
    .limit(limit)
    .all()
    .map((r) => ({ label: r.label, value: Number(r.value) }));
}

/** Automated messages: sent (sentAt in range), failed and still to go (queued, or held while their follow-up is off; dueAt in range). */
export function automationCounts(fromMs: number, toMs: number): { sent: number; failed: number; queued: number } {
  const q = schema.automationQueue;
  const count = (statuses: readonly ("sent" | "failed" | "queued" | "held")[], col: typeof q.sentAt | typeof q.dueAt) =>
    Number(
      db
        .select({ n: sql<number>`count(*)` })
        .from(q)
        .where(and(eq(q.kind, "message"), inArray(q.status, [...statuses]), isNotNull(col), gte(col, d(fromMs)), lt(col, d(toMs))))
        .get()?.n ?? 0,
    );
  return { sent: count(["sent"], q.sentAt), failed: count(["failed"], q.dueAt), queued: count(PENDING_STATUSES, q.dueAt) };
}

export type AwaitingReply = {
  kind: "lead" | "client";
  contactId: number;
  name: string;
  href: string;
  channel: string | null;
  atMs: number;
  aiSummary: string | null;
};

type LatestRow = { kind: "lead" | "client"; contactId: number; src: "lead" | "client"; messageId: number; channel: string | null; at: number };

/**
 * Conversations whose latest real message is inbound, longest-waiting first.
 * One windowed query picks each conversation's latest non-note,
 * non-manual/system message (a lead linked to a client is the client's
 * conversation, lib/messaging/conversationOwner personMessagesSql); only the
 * winners' names and summaries are then read.
 */
export function awaitingReply(limit = 10): AwaitingReply[] {
  const top: LatestRow[] = db
    .all<{ kind: "lead" | "client"; contactId: number; src: "lead" | "client"; messageId: number; channel: string | null; at: number }>(sql`
      SELECT kind, owner_id AS contactId, src, id AS messageId, channel, at FROM (
        SELECT kind, owner_id, src, id, channel, direction, at,
               row_number() OVER (PARTITION BY kind, owner_id ORDER BY at DESC, src = 'client' DESC, id DESC) AS rn
        FROM (${personMessagesSql()})
        WHERE direction != 'note' AND (channel IS NULL OR channel NOT IN ('manual', 'system'))
      ) WHERE rn = 1 AND direction = 'inbound'
      ORDER BY at ASC
      LIMIT ${Math.max(1, Math.floor(limit))}
    `)
    .map((r) => ({ kind: r.kind, contactId: Number(r.contactId), src: r.src, messageId: Number(r.messageId), channel: r.channel, at: Number(r.at) }));

  const ids = (kind: "lead" | "client") => top.filter((t) => t.kind === kind);
  const leadTop = ids("lead");
  const clientTop = ids("client");

  const leadsById = new Map(
    (leadTop.length
      ? db.select().from(schema.leads).where(inArray(schema.leads.id, leadTop.map((t) => t.contactId))).all()
      : []
    ).map((l) => [l.id, l]),
  );
  const clientsById = new Map(
    (clientTop.length
      ? db.select().from(schema.clients).where(inArray(schema.clients.id, clientTop.map((t) => t.contactId))).all()
      : []
    ).map((c) => [c.id, c]),
  );
  // The message rows the summaries come from, by table (a client's latest may sit on a linked lead).
  const bySrc = (src: "lead" | "client") => top.filter((t) => t.src === src).map((t) => t.messageId);
  const leadSummary = new Map(
    (bySrc("lead").length
      ? db
          .select({ id: schema.leadMessages.id, s: schema.leadMessages.aiSummary })
          .from(schema.leadMessages)
          .where(inArray(schema.leadMessages.id, bySrc("lead")))
          .all()
      : []
    ).map((r) => [r.id, r.s]),
  );
  const clientSummary = new Map(
    (bySrc("client").length
      ? db
          .select({ id: schema.clientMessages.id, s: schema.clientMessages.aiSummary })
          .from(schema.clientMessages)
          .where(inArray(schema.clientMessages.id, bySrc("client")))
          .all()
      : []
    ).map((r) => [r.id, r.s]),
  );

  const summaryOf = (t: LatestRow) => (t.src === "lead" ? leadSummary : clientSummary).get(t.messageId) ?? null;
  const out: AwaitingReply[] = [];
  for (const t of top) {
    if (t.kind === "lead") {
      const l = leadsById.get(t.contactId);
      if (!l) continue;
      const name = [l.firstName, l.lastName].filter(Boolean).join(" ").trim() || l.phone || l.email || "Lead";
      out.push({ kind: "lead", contactId: t.contactId, name, href: `/leads/${t.contactId}`, channel: t.channel, atMs: t.at, aiSummary: summaryOf(t) });
    } else {
      const c = clientsById.get(t.contactId);
      if (!c) continue;
      out.push({ kind: "client", contactId: t.contactId, name: `${c.firstName} ${c.lastName}`.trim(), href: `/clients/${t.contactId}`, channel: t.channel, atMs: t.at, aiSummary: summaryOf(t) });
    }
  }
  return out;
}
