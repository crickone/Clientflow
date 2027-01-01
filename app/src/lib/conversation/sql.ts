import "server-only";

import { inArray, sql, type SQL } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { ownedPairsSql } from "@/lib/messaging/conversationOwner";
import { inUnreadView } from "@/lib/inbox/emailDisplay";
import { chatBucket } from "./model";
import { readTrackingStartedAt } from "./reads";

/**
 * The SQL path: the same rules as model.ts and rows.ts, for the counts that
 * must not load every message (the nav badge on every page, the dashboard's
 * Awaiting reply). conversation.test.ts holds both paths to one fixture.
 */

/** model.isRealMessage on a message row aliased `m`. */
const REAL_SQL = sql.raw(
  `(m.direction != 'note' AND (m.channel IS NULL OR m.channel NOT IN ('manual', 'system')) AND NOT (m.direction = 'outbound' AND m.ai_generated = 1 AND m.sent_at IS NULL))`,
);

/**
 * Every lead / client message row with the Conversation it belongs to: a lead
 * whose chat its client owns counts as the client's Conversation, for its chat
 * rows only (its emails, notes and drafts stay off the inbox), as
 * rows.gatherConversations. Columns: kind ('lead' | 'client'), owner_id, src
 * ('lead' | 'client'), id, direction, channel, created_at, at (sent_at, else
 * created_at), ai_category, pid (provider message id), content, real (1 for a
 * real message). The latest row of a Conversation is picked in thread order
 * (model.compareThreadOrder): `created_at DESC, src = 'client' DESC, id DESC`.
 */
function personMessagesSql(): SQL {
  return sql`
    WITH owned AS (${ownedPairsSql()})
    SELECT 'client' AS kind, m.client_id AS owner_id, 'client' AS src, m.id, m.direction, m.channel,
           m.created_at, coalesce(m.sent_at, m.created_at) AS at, m.ai_category, m.provider_message_id AS pid, m.content, ${REAL_SQL} AS real
    FROM client_messages m
    UNION ALL
    SELECT CASE WHEN o.client_id IS NULL THEN 'lead' ELSE 'client' END, coalesce(o.client_id, m.lead_id), 'lead', m.id, m.direction, m.channel,
           m.created_at, coalesce(m.sent_at, m.created_at), m.ai_category, m.provider_message_id, m.content, ${REAL_SQL}
    FROM lead_messages m
    LEFT JOIN owned o ON o.lead_id = m.lead_id
    WHERE o.client_id IS NULL
       OR (m.channel IN ('whatsapp', 'messenger', 'instagram') AND NOT (m.direction = 'outbound' AND m.ai_generated = 1 AND m.sent_at IS NULL))
  `;
}

/** Read markers keyed the same way: a read under an owned lead counts for its client. Columns: kind, owner_id, read_at (latest). */
function personReadsSql(): SQL {
  return sql`
    WITH owned AS (${ownedPairsSql()})
    SELECT kind, owner_id, max(read_at) AS read_at FROM (
      SELECT CASE WHEN o.client_id IS NULL THEN r.owner_type ELSE 'client' END AS kind,
             coalesce(o.client_id, r.owner_id) AS owner_id, r.read_at
      FROM conversation_reads r
      LEFT JOIN owned o ON r.owner_type = 'lead' AND o.lead_id = r.owner_id
    ) GROUP BY kind, owner_id
  `;
}

/** The owner of the Conversation on row `a` still exists. */
const ownerExists = (a: string) =>
  sql.raw(`((${a}.kind = 'lead' AND EXISTS (SELECT 1 FROM leads o WHERE o.id = ${a}.owner_id)) OR (${a}.kind = 'client' AND EXISTS (SELECT 1 FROM clients o WHERE o.id = ${a}.owner_id)))`);

/**
 * Chats the inbox's Unread view lists: the latest inbound row is newer than
 * the read marker and the moment tracking began (model: unread), and the chat
 * is in the people pile (chatBucket, from that row's AI category, so spam is
 * left out; a missing category is taken from the other table's copy of the
 * same message, as the TS merge does). One person is one chat. Only unread
 * chats leave the database.
 */
export function countUnreadChats(): number {
  const since = readTrackingStartedAt();
  const owned = ownedPairsSql();
  // Push direction = 'inbound' and created_at > since into both branches so
  // SQLite seeks idx_client_messages_dir_created / idx_lead_messages_dir_created
  // and computes ownedPairsSql() only once instead of twice.
  const rows = db.all<{ cat: string | null }>(sql`
    WITH owned AS (${owned}),
    inbound_raw AS (
      SELECT 'client' AS kind, m.client_id AS owner_id, 'client' AS src, m.id,
             m.created_at, m.ai_category, m.provider_message_id AS pid, m.content
      FROM client_messages m
      WHERE m.direction = 'inbound' AND m.created_at > ${since}
      UNION ALL
      SELECT CASE WHEN o.client_id IS NULL THEN 'lead' ELSE 'client' END, coalesce(o.client_id, m.lead_id), 'lead', m.id,
             m.created_at, m.ai_category, m.provider_message_id, m.content
      FROM lead_messages m
      LEFT JOIN owned o ON o.lead_id = m.lead_id
      WHERE m.direction = 'inbound' AND m.created_at > ${since}
        AND (o.client_id IS NULL OR m.channel IN ('whatsapp', 'messenger', 'instagram'))
    ),
    inbound AS (
      SELECT kind, owner_id, src, pid, content, ai_category, created_at,
             row_number() OVER (PARTITION BY kind, owner_id ORDER BY created_at DESC, src = 'client' DESC, id DESC) AS rn
      FROM inbound_raw
    ),
    reads AS (
      SELECT kind, owner_id, max(read_at) AS read_at FROM (
        SELECT CASE WHEN o.client_id IS NULL THEN r.owner_type ELSE 'client' END AS kind,
               coalesce(o.client_id, r.owner_id) AS owner_id, r.read_at
        FROM conversation_reads r
        LEFT JOIN owned o ON r.owner_type = 'lead' AND o.lead_id = r.owner_id
      ) GROUP BY kind, owner_id
    )
    SELECT coalesce(i.ai_category, (
      SELECT c.ai_category FROM inbound c
      WHERE c.kind = i.kind AND c.owner_id = i.owner_id AND c.src != i.src AND c.created_at = i.created_at AND c.ai_category IS NOT NULL
        AND (c.pid = i.pid OR ((c.pid IS NULL OR i.pid IS NULL) AND c.content = i.content))
      LIMIT 1
    )) AS cat
    FROM inbound i
    LEFT JOIN reads r ON r.kind = i.kind AND r.owner_id = i.owner_id
    WHERE i.rn = 1 AND ${ownerExists("i")}
      AND i.created_at > max(coalesce(r.read_at, 0), ${since})
  `);
  return rows.filter((r) => inUnreadView({ unread: true, bucket: chatBucket(r.cat) })).length;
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
 * Conversations that owe a reply (the last real message is theirs, model:
 * needsReply), longest-waiting first. One windowed query picks each
 * Conversation's last real message; only the winners' names and summaries are
 * then read.
 */
export function awaitingReply(limit = 10): AwaitingReply[] {
  const top: LatestRow[] = db
    .all<{ kind: "lead" | "client"; contactId: number; src: "lead" | "client"; messageId: number; channel: string | null; at: number }>(sql`
      SELECT kind, owner_id AS contactId, src, id AS messageId, channel, at FROM (
        SELECT kind, owner_id, src, id, channel, direction, at,
               row_number() OVER (PARTITION BY kind, owner_id ORDER BY created_at DESC, src = 'client' DESC, id DESC) AS rn
        FROM (${personMessagesSql()})
        WHERE real = 1
      ) WHERE rn = 1 AND direction = 'inbound'
      ORDER BY at ASC
      LIMIT ${Math.max(1, Math.floor(limit))}
    `)
    .map((r) => ({ kind: r.kind, contactId: Number(r.contactId), src: r.src, messageId: Number(r.messageId), channel: r.channel, at: Number(r.at) }));

  const ofKind = (kind: "lead" | "client") => top.filter((t) => t.kind === kind).map((t) => t.contactId);
  const leadIds = ofKind("lead");
  const clientIds = ofKind("client");
  const leadsById = new Map((leadIds.length ? db.select().from(schema.leads).where(inArray(schema.leads.id, leadIds)).all() : []).map((l) => [l.id, l]));
  const clientsById = new Map((clientIds.length ? db.select().from(schema.clients).where(inArray(schema.clients.id, clientIds)).all() : []).map((c) => [c.id, c]));
  // The message rows the summaries come from, by table (a client's latest may sit on a linked lead).
  const bySrc = (src: "lead" | "client") => top.filter((t) => t.src === src).map((t) => t.messageId);
  const summaries = (t: typeof schema.leadMessages | typeof schema.clientMessages, ids: number[]) =>
    new Map((ids.length ? db.select({ id: t.id, s: t.aiSummary }).from(t).where(inArray(t.id, ids)).all() : []).map((r) => [r.id, r.s]));
  const leadSummary = summaries(schema.leadMessages, bySrc("lead"));
  const clientSummary = summaries(schema.clientMessages, bySrc("client"));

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
