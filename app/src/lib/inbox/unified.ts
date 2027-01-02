import "server-only";

import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { emailMessages } from "@/lib/db/schema";
import { chatBucket, inboxChannel, listConversations, type ConvTag } from "@/lib/conversation";
import { listRecentClientEmails } from "@/lib/clientEmail";
import { listStoredReviews } from "@/lib/google/business";
import {
  cleanSnippet,
  decodeEntities,
  displaySender,
  inboundEmailBucket,
  inUnreadView,
  isAutomatedOutboundSubject,
  type InboxBucket,
} from "./emailDisplay";

/**
 * One list for the whole inbox: email threads (two-way when Gmail/IMAP is
 * connected, else the sent log) and WhatsApp / Messenger / Instagram
 * conversations, newest first. Bodies stay on the server; the reading pane
 * loads a thread when it is opened.
 */

export type InboxChannel = "email" | "whatsapp" | "messenger" | "instagram" | "google";

export type InboxItem = {
  /** "email:<thread>", "conv:<kind>-<id>", "sent:<id>" or "review:<id>". */
  key: string;
  type: "email" | "conversation" | "sent" | "review";
  channel: InboxChannel;
  name: string;
  address: string | null;
  subject: string | null;
  snippet: string;
  at: number;
  unread: boolean;
  needsReply: boolean;
  bucket: InboxBucket;
  /** The latest message is ours. */
  outbound: boolean;
  /** True when the other party has written at least one inbound message on this thread. */
  hasInbound?: boolean;
  /** True for outbound-only bulk broadcasts, automated nurture drips, and system-sent emails. */
  isBulkAuto?: boolean;
  /** Actual sender email address on the latest email message (including outbound "From" address). */
  fromAddress?: string | null;
  messageCount: number;
  threadId: string | null;
  /** A member or lead this person matches, for the row chip and context card. inboxOnly: a conversation, not on the board. */
  contact: InboxContact | null;
  conv: {
    kind: "lead" | "client";
    contactId: number;
    href: string;
    aiCategory: string | null;
    aiPriority: "high" | "normal" | "low" | null;
    tags: ConvTag[];
  } | null;
  failed?: boolean;
  /** Sent-log entries only: the full text we sent. */
  body?: string;
  /** Google reviews only. */
  review?: { id: number; rating: number; comment: string; reply: string | null; repliedAt: number | null };
};

export type EmailMode = "two-way" | "sent-log";

export type InboxContact = { type: "client" | "lead"; id: number; inboxOnly?: boolean };

/** Lowercased email → member / lead, for matching senders. Members win. */
function contactIndex(): Map<string, InboxContact> {
  const map = new Map<string, InboxContact>();
  for (const l of db.select({ id: schema.leads.id, email: schema.leads.email, inboxOnly: schema.leads.inboxOnly }).from(schema.leads).where(isNotNull(schema.leads.email)).all()) {
    if (l.email) map.set(l.email.trim().toLowerCase(), l.inboxOnly ? { type: "lead", id: l.id, inboxOnly: true } : { type: "lead", id: l.id });
  }
  for (const c of db.select({ id: schema.clients.id, email: schema.clients.email }).from(schema.clients).where(isNotNull(schema.clients.email)).all()) {
    if (c.email) map.set(c.email.trim().toLowerCase(), { type: "client", id: c.id });
  }
  return map;
}

/**
 * Normalized outbound subjects that represent bulk broadcasts or automated
 * drips (sent to >= 3 distinct recipients, or matching a campaign / automation
 * email subject). Single cheap SQL pass so manual 1-to-1 emails stay distinct
 * from automated blasts even when an older send lacked an unsubscribe footer.
 */
function bulkOutboundSubjects(): Set<string> {
  const out = new Set<string>();
  try {
    const repeated = db
      .select({ subj: sql<string>`lower(trim(${emailMessages.subject}))` })
      .from(emailMessages)
      .where(and(eq(emailMessages.direction, "out"), isNotNull(emailMessages.subject)))
      .groupBy(sql`lower(trim(${emailMessages.subject}))`)
      .having(sql`count(distinct lower(trim(coalesce(${emailMessages.toEmail}, '')))) >= 3`)
      .all();
    for (const r of repeated) {
      if (r.subj) out.add(decodeEntities(r.subj).trim().toLowerCase());
    }
  } catch {
    // non-fatal
  }
  try {
    for (const c of db.select({ subject: schema.emailCampaigns.subject }).from(schema.emailCampaigns).all()) {
      const s = decodeEntities(c.subject ?? "").trim().toLowerCase();
      if (s) out.add(s);
    }
  } catch {
    // non-fatal
  }
  try {
    const autoSubjs = db
      .select({ subj: sql<string>`distinct lower(trim(${schema.automationQueue.subject}))` })
      .from(schema.automationQueue)
      .where(and(eq(schema.automationQueue.channel, "email"), isNotNull(schema.automationQueue.subject)))
      .all();
    for (const r of autoSubjs) {
      if (r.subj) out.add(decodeEntities(r.subj).trim().toLowerCase());
    }
  } catch {
    // non-fatal
  }
  return out;
}

function emailItems(index: ReturnType<typeof contactIndex>, maxThreads: number): InboxItem[] {
  const selectCols = {
    id: emailMessages.id,
    threadId: emailMessages.gmailThreadId,
    direction: emailMessages.direction,
    fromEmail: emailMessages.fromEmail,
    fromName: emailMessages.fromName,
    toEmail: emailMessages.toEmail,
    subject: emailMessages.subject,
    snippet: emailMessages.snippet,
    clientId: emailMessages.clientId,
    at: emailMessages.internalDate,
    isRead: emailMessages.isRead,
    // Bulk mail carries an unsubscribe link; precomputed at ingest into
    // `has_unsubscribe`, falling back to body inspection only for NULL rows.
    hasUnsubscribe: sql<number>`CASE WHEN ${emailMessages.hasUnsubscribe} IS NOT NULL THEN ${emailMessages.hasUnsubscribe} ELSE (instr(lower(coalesce(${emailMessages.bodyHtml}, '')), 'unsubscribe') > 0 or instr(lower(coalesce(${emailMessages.bodyText}, '')), 'unsubscribe') > 0) END`,
  };

  const bulkSubjects = bulkOutboundSubjects();
  const isOutboundRowBulk = (r: { subject: string | null; hasUnsubscribe: number | boolean }) => {
    if (r.hasUnsubscribe) return true;
    const norm = decodeEntities(r.subject ?? "").trim().toLowerCase();
    if (norm && bulkSubjects.has(norm)) return true;
    return isAutomatedOutboundSubject(r.subject);
  };

  // Fetch recent inbound and outbound rows separately so automated outbound
  // follow-up blasts never push inbound customer emails past the thread limit.
  const inboundRows = db
    .select(selectCols)
    .from(emailMessages)
    .where(eq(emailMessages.direction, "in"))
    .orderBy(desc(emailMessages.internalDate))
    .limit(maxThreads * 3)
    .all();

  const outboundRows = db
    .select(selectCols)
    .from(emailMessages)
    .where(eq(emailMessages.direction, "out"))
    .orderBy(desc(emailMessages.internalDate))
    .limit(maxThreads * 2)
    .all();

  // If recent outbound history is saturated by bulk/automated drips, also pull
  // recent manual 1-to-1 outbound rows so regular sent emails never disappear.
  const manualInRecent = outboundRows.filter((r) => !isOutboundRowBulk(r)).length;
  const extraManualOutbound =
    manualInRecent < 40
      ? db
          .select(selectCols)
          .from(emailMessages)
          .where(and(eq(emailMessages.direction, "out"), sql`coalesce(${emailMessages.hasUnsubscribe}, 0) = 0`))
          .orderBy(desc(emailMessages.internalDate))
          .limit(300)
          .all()
          .filter((r) => !isOutboundRowBulk(r))
          .slice(0, 80)
      : [];

  const byId = new Map<number, (typeof inboundRows)[number]>();
  for (const r of inboundRows) byId.set(r.id, r);
  for (const r of outboundRows) byId.set(r.id, r);
  for (const r of extraManualOutbound) byId.set(r.id, r);
  const rows = [...byId.values()].sort(
    (a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0),
  );

  // Group newest-first rows into threads, reserving separate slots for inbound
  // / two-way threads, manual 1-to-1 outbound threads, and recent bulk/auto
  // outbound threads so automated drips never crowd out regular emails.
  const allGrouped = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = r.threadId ?? `m${r.id}`;
    const list = allGrouped.get(key);
    if (list) list.push(r);
    else allGrouped.set(key, [r]);
  }

  const maxManualOut = Math.max(40, Math.floor(maxThreads / 2));
  const maxBulkOut = 80;
  const threads: Array<[string, typeof rows]> = [];
  let inCount = 0;
  let manualOutCount = 0;
  let bulkOutCount = 0;
  for (const entry of allGrouped.entries()) {
    const msgs = entry[1];
    const hasIn = msgs.some((m) => m.direction === "in");
    if (hasIn) {
      if (inCount >= maxThreads) continue;
      inCount++;
      threads.push(entry);
    } else if (!isOutboundRowBulk(msgs[0]!)) {
      if (manualOutCount >= maxManualOut) continue;
      manualOutCount++;
      threads.push(entry);
    } else {
      if (bulkOutCount >= maxBulkOut) continue;
      bulkOutCount++;
      threads.push(entry);
    }
  }

  const out: InboxItem[] = [];
  for (const [key, msgs] of threads) {
    const latest = msgs[0]!;
    const lastIn = msgs.find((m) => m.direction === "in");
    const hasOut = msgs.some((m) => m.direction === "out");
    // The other party: whoever wrote in, else whoever we wrote to.
    const party = lastIn
      ? displaySender(lastIn.fromName, lastIn.fromEmail)
      : displaySender(null, latest.toEmail);
    const bucket = lastIn
      ? inboundEmailBucket({
          fromName: lastIn.fromName,
          fromEmail: lastIn.fromEmail,
          hasUnsubscribe: lastIn.hasUnsubscribe,
          subject: lastIn.subject,
          snippet: lastIn.snippet,
          isReply: hasOut,
        })
      : "people";
    const isBulkAuto = !lastIn && isOutboundRowBulk(latest);
    const unread = msgs.some((m) => m.direction === "in" && !m.isRead);
    const matched = latest.clientId
      ? { type: "client" as const, id: latest.clientId }
      : (index.get(party.email) ?? null);
    const snippet = cleanSnippet(latest.snippet ?? "");
    const senderAddr = displaySender(latest.fromName, latest.fromEmail).email || null;
    out.push({
      key: `email:${key}`,
      type: "email",
      channel: "email",
      name: party.name,
      address: party.email || null,
      fromAddress: senderAddr,
      subject: decodeEntities(latest.subject ?? "").trim() || null,
      snippet: latest.direction === "out" ? `You: ${snippet}` : snippet,
      at: latest.at?.getTime() ?? 0,
      unread,
      needsReply: latest.direction === "in" && bucket === "people",
      bucket,
      outbound: latest.direction === "out",
      hasInbound: Boolean(lastIn),
      isBulkAuto,
      messageCount: msgs.length,
      threadId: latest.threadId,
      contact: matched,
      conv: null,
    });
  }
  return out;
}

/**
 * Email threads the Unread view lists: the thread has an inbound message
 * nobody opened, and its latest inbound message is from a person (the same
 * inboundEmailBucket as emailItems). Only the latest inbound message of each
 * unread thread leaves the database, so the nav badge never loads the list.
 */
export function countUnreadEmailThreads(): number {
  const hasUnsubSql = sql<number>`CASE WHEN ${emailMessages.hasUnsubscribe} IS NOT NULL THEN ${emailMessages.hasUnsubscribe} ELSE (instr(lower(coalesce(${emailMessages.bodyHtml}, '')), 'unsubscribe') > 0 or instr(lower(coalesce(${emailMessages.bodyText}, '')), 'unsubscribe') > 0) END`;

  // Indexed lookup via idx_email_messages_dir_read (direction = 'in' AND is_read = 0).
  const unreadRows = db
    .select({
      id: emailMessages.id,
      threadId: emailMessages.gmailThreadId,
      fromEmail: emailMessages.fromEmail,
      fromName: emailMessages.fromName,
      subject: emailMessages.subject,
      snippet: emailMessages.snippet,
      internalDate: emailMessages.internalDate,
      hasUnsubscribe: hasUnsubSql,
    })
    .from(emailMessages)
    .where(and(eq(emailMessages.direction, "in"), eq(emailMessages.isRead, false)))
    .all();

  if (unreadRows.length === 0) return 0;

  // Standalone messages (no thread id) are their own 1-message thread;
  // threaded messages look up their latest inbound AND whether we ever wrote
  // outbound on the thread (`hasOut`) so reply-rescue matches `emailItems`.
  const latestByThread = new Map<
    string,
    {
      fromEmail: string | null;
      fromName: string | null;
      subject: string | null;
      snippet: string | null;
      hasUnsubscribe: number;
      at: number;
    }
  >();
  const threadsWithOut = new Set<string>();
  const threadIds = new Set<string>();

  for (const r of unreadRows) {
    if (!r.threadId) {
      latestByThread.set(`m${r.id}`, {
        fromEmail: r.fromEmail,
        fromName: r.fromName,
        subject: r.subject,
        snippet: r.snippet,
        hasUnsubscribe: Number(r.hasUnsubscribe),
        at: r.internalDate?.getTime() ?? 0,
      });
    } else {
      threadIds.add(r.threadId);
    }
  }

  if (threadIds.size > 0) {
    const ids = [...threadIds];
    // Chunk IN (...) safely below SQLite's bind parameter limit.
    for (let i = 0; i < ids.length; i += 400) {
      const slice = ids.slice(i, i + 400);
      const threadMsgs = db
        .select({
          threadId: emailMessages.gmailThreadId,
          direction: emailMessages.direction,
          fromEmail: emailMessages.fromEmail,
          fromName: emailMessages.fromName,
          subject: emailMessages.subject,
          snippet: emailMessages.snippet,
          internalDate: emailMessages.internalDate,
          hasUnsubscribe: hasUnsubSql,
        })
        .from(emailMessages)
        .where(inArray(emailMessages.gmailThreadId, slice))
        .all();
      for (const m of threadMsgs) {
        if (!m.threadId) continue;
        if (m.direction === "out") {
          threadsWithOut.add(m.threadId);
          continue;
        }
        const at = m.internalDate?.getTime() ?? 0;
        const cur = latestByThread.get(m.threadId);
        if (!cur || at > cur.at) {
          latestByThread.set(m.threadId, {
            fromEmail: m.fromEmail,
            fromName: m.fromName,
            subject: m.subject,
            snippet: m.snippet,
            hasUnsubscribe: Number(m.hasUnsubscribe),
            at,
          });
        }
      }
    }
  }

  let count = 0;
  for (const [key, r] of latestByThread) {
    const bucket = inboundEmailBucket({
      ...r,
      isReply: threadsWithOut.has(key),
    });
    if (inUnreadView({ unread: true, bucket })) count++;
  }
  return count;
}

function sentLogItems(): InboxItem[] {
  return listRecentClientEmails(100).map((m) => ({
    key: `sent:${m.id}`,
    type: "sent" as const,
    channel: "email" as const,
    name: m.clientName,
    address: m.toEmail,
    subject: m.subject,
    snippet: `You: ${cleanSnippet(m.body).slice(0, 160)}`,
    at: m.createdAt,
    unread: false,
    needsReply: false,
    bucket: "people" as const,
    outbound: true,
    hasInbound: false,
    messageCount: 1,
    threadId: null,
    contact: { type: "client" as const, id: m.clientId },
    conv: null,
    failed: m.status === "failed",
    body: m.body,
  }));
}

function conversationItems(): InboxItem[] {
  const inboxOnly = new Set(
    db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.inboxOnly, true)).all().map((r) => r.id),
  );
  return listConversations().map((c) => {
    const channel: InboxChannel = inboxChannel(c.channel);
    const text = c.lastDirection === "outbound" ? `You: ${c.lastMessage}` : c.lastMessage;
    return {
      key: `conv:${c.kind}-${c.contactId}`,
      type: "conversation" as const,
      channel,
      name: c.name,
      address: null,
      subject: null,
      snippet: cleanSnippet(text),
      at: new Date(c.lastAt).getTime(),
      unread: c.unread,
      needsReply: c.needsReply,
      bucket: chatBucket(c.aiCategory),
      outbound: c.lastDirection === "outbound",
      hasInbound: c.hasInbound,
      messageCount: 0,
      threadId: null,
      contact: c.kind === "lead" && inboxOnly.has(c.contactId) ? { type: c.kind, id: c.contactId, inboxOnly: true } : { type: c.kind, id: c.contactId },
      conv: {
        kind: c.kind,
        contactId: c.contactId,
        href: c.href,
        aiCategory: c.aiCategory,
        aiPriority: c.aiPriority,
        tags: c.tags,
      },
    };
  });
}

/** Google reviews copied in by lib/google/business (never fetched here). */
function reviewItems(tenantId: number): InboxItem[] {
  return listStoredReviews(tenantId).map((r) => ({
    key: `review:${r.id}`,
    type: "review" as const,
    channel: "google" as const,
    name: r.reviewer,
    address: null,
    subject: `${r.rating}-star review`,
    snippet: r.reply ? `You replied: ${cleanSnippet(r.reply)}` : cleanSnippet(r.comment) || "Left a rating without a written review.",
    at: r.updatedAt.getTime(),
    unread: !r.isRead,
    needsReply: !r.reply,
    bucket: "people" as const,
    outbound: !!r.reply,
    hasInbound: true,
    messageCount: 0,
    threadId: null,
    contact: null,
    conv: null,
    review: { id: r.id, rating: r.rating, comment: r.comment, reply: r.reply, repliedAt: r.repliedAt ? r.repliedAt.getTime() : null },
  }));
}

export function listInboxItems(emailMode: EmailMode, tenantId?: number): InboxItem[] {
  const items = [
    ...(emailMode === "two-way" ? emailItems(contactIndex(), 300) : sentLogItems()),
    ...conversationItems(),
    ...(tenantId ? reviewItems(tenantId) : []),
  ];
  items.sort((a, b) => b.at - a.at);
  return items;
}
