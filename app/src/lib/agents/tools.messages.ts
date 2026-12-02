import "server-only";

import { and, desc, gte, like, or } from "drizzle-orm";
import { fenceUntrusted, tdb, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { clients, emailMessages, leads } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { sendClientEmail } from "@/lib/clientEmail";
import { messagesInRange, tryMarkConversationRead, type RangeMessage } from "@/lib/conversation";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { DAY, clientName, findOneClient } from "@/lib/agents/toolLookups";

/**
 * Messages: recent and searched email and chat messages, and an email to a client.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const MESSAGE_TOOLS = {
  list_recent_messages: defineTool({
    name: "list_recent_messages",
    description:
      "List recent messages across channels (email, WhatsApp, Messenger, Instagram, SMS) within the last N days, newest first. Each message says its channel. Use for 'what came in today / this week', triage, and spotting what needs a reply.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Look-back window in days (default 7)." },
        channel: { type: "string", enum: ["all", "email", "whatsapp", "messenger", "instagram", "sms"], description: "Filter by channel (default all)." },
      },
    },
    category: "messaging",
    stepLabel: "Scanning recent messages",
    run: (ctx, input) => listRecentMessages(ctx, Number(input.days) || 7, String(input.channel || "all")),
  }),
  search_messages: defineTool({
    name: "search_messages",
    description:
      "Full-text search across emails and every chat message (WhatsApp, Messenger, Instagram, SMS) from clients, leads and Inbox contacts, for a keyword or phrase (e.g. a person, company, or topic). Each match says its channel.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search text." },
        days: { type: "integer", description: "Look-back window in days (default 120)." },
      },
      required: ["query"],
    },
    category: "messaging",
    stepLabel: "Searching messages",
    run: (ctx, input) => searchMessages(ctx, String(input.query || ""), Number(input.days) || 120),
  }),
  send_client_email: defineTool({
    name: "send_client_email",
    description:
      "Send an email to a client from the business's connected sender. ONLY call this when the user has explicitly asked to SEND (not just draft). Show them the subject + body first and get a clear go-ahead.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        subject: { type: "string" },
        body: { type: "string", description: "Plain text; it's wrapped in the business's branded template." },
      },
      required: ["clientName", "subject", "body"],
    },
    category: "messaging",
    stepLabel: "Sending the email",
    write: { label: "Send email", summarize: ({ v, who }) => `Send an email to ${who || "a client"}${v("subject") ? ` — “${v("subject")}”` : ""}` },
    run: (ctx, input) => sendClientEmailTool(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

function listRecentMessages(ctx: ToolContext, days: number, channel: string): string {
  const db = tdb(ctx);
  const since = new Date(Date.now() - days * DAY);
  const out: Record<string, unknown>[] = [];

  if (channel === "all" || channel === "email") {
    const rows = db.select().from(emailMessages).where(gte(emailMessages.internalDate, since)).orderBy(desc(emailMessages.internalDate)).limit(60).all();
    for (const r of rows) {
      out.push({
        channel: "email",
        direction: r.direction === "in" ? "received" : "sent",
        from: r.direction === "in" ? r.fromName || r.fromEmail : r.toEmail,
        subject: r.subject,
        snippet: r.snippet,
        at: r.internalDate ? r.internalDate.toISOString() : null,
        unread: r.direction === "in" && !r.isRead,
      });
    }
  }

  if (channel !== "email") {
    // Chat rows carry their own channel; a filter other than "all" keeps only
    // that channel (a row with none is legacy WhatsApp, see chatChannel).
    const who = whoOf(db);
    const chats = chatMessagesSince(ctx, since)
      .filter((m) => channel === "all" || chatChannel(m.channel) === channel)
      .slice(0, 80);
    for (const m of chats) out.push({ channel: chatChannel(m.channel), direction: m.direction, who: who(m), content: m.content, at: m.createdAt.toISOString() });
  }

  out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return fenceUntrusted(JSON.stringify({ days, count: out.length, messages: out.slice(0, 80) }));
}

function searchMessages(ctx: ToolContext, query: string, days: number): string {
  const db = tdb(ctx);
  const since = new Date(Date.now() - days * DAY);
  const q = `%${query}%`;
  const emails = db
    .select()
    .from(emailMessages)
    .where(and(gte(emailMessages.internalDate, since), or(like(emailMessages.subject, q), like(emailMessages.bodyText, q), like(emailMessages.fromEmail, q), like(emailMessages.snippet, q))))
    .orderBy(desc(emailMessages.internalDate))
    .limit(30)
    .all()
    .map((r) => ({ channel: "email", from: r.fromName || r.fromEmail, subject: r.subject, snippet: r.snippet, at: r.internalDate?.toISOString() ?? null }));

  // Every chat message of clients, leads and Inbox-only DM contacts: those chats are what staff search for.
  const who = whoOf(db);
  const needle = query.toLowerCase();
  const chats = chatMessagesSince(ctx, since)
    .filter((m) => m.direction !== "note" && m.content.toLowerCase().includes(needle))
    .slice(0, 40)
    .map((m) => ({ channel: chatChannel(m.channel), direction: m.direction, who: who(m), content: m.content, at: m.createdAt.toISOString() }));
  return fenceUntrusted(JSON.stringify({ query, matches: [...emails, ...chats] }));
}

/** A chat row's channel as stored. A row with none is legacy WhatsApp (from before rows carried a channel), as the business map reads it. */
function chatChannel(channel: string | null): string {
  return channel ?? "whatsapp";
}

/**
 * Lead and client messages stored since `since`, newest first, from
 * lib/conversation: each message once, and a lead whose chat its client owns
 * is the client (one person).
 */
function chatMessagesSince(ctx: ToolContext, since: Date): RangeMessage[] {
  return runWithTenant(ctx.tenantId, () => messagesInRange(since.getTime(), Date.now() + DAY))
    .filter((m) => m.createdAt.getTime() >= since.getTime())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** The person's name for a message: the client, else the lead. */
function whoOf(db: ReturnType<typeof tdb>): (m: RangeMessage) => string {
  const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
  const leadMap = new Map(db.select().from(leads).all().map((l) => [l.id, `${l.firstName ?? ""} ${l.lastName ?? ""}`.trim() || "Lead"]));
  return (m) => (m.person.type === "client" ? (clientMap.get(m.person.id) ?? "Client") : (leadMap.get(m.person.id) ?? "Lead"));
}

async function sendClientEmailTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return { text: JSON.stringify({ error: `No client matching "${input.clientName}".` }) };
  if ("ambiguous" in c) return { text: JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` }) };
  if (!c.email) return { text: JSON.stringify({ error: `${c.name} has no email address on file.` }) };
  const subject = String(input.subject || "").trim();
  const body = String(input.body || "").trim();
  if (!subject || !body) return { text: JSON.stringify({ error: "subject and body are required." }) };
  const res = await sendClientEmail(c.id, { subject, body, sentByUserId: ctx.userId });
  if (res.ok) tryMarkConversationRead("client", c.id, "email");
  return {
    text: res.ok
      ? JSON.stringify({ result: `Email sent to ${c.name} (${c.email}).` })
      : JSON.stringify({ error: res.error }),
  };
}
