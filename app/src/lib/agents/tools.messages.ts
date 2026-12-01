import "server-only";

import { and, desc, gte, like, ne, or, sql } from "drizzle-orm";
import { fenceUntrusted, tdb, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { clientMessages, clients, emailMessages, leadMessages, leads } from "@/lib/db/schema";
import { sendClientEmail } from "@/lib/clientEmail";
import { tryMarkConversationRead } from "@/lib/inbox/conversationReads";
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
    const chatFilter = channel === "all" ? undefined : channel;
    const onChannel = (col: typeof leadMessages.channel | typeof clientMessages.channel) =>
      chatFilter === "whatsapp" ? sql`coalesce(${col}, 'whatsapp') = 'whatsapp'` : sql`${col} = ${chatFilter}`;
    const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
    const leadMap = leadNameMap(db);
    const lm = db
      .select()
      .from(leadMessages)
      .where(chatFilter ? and(gte(leadMessages.createdAt, since), onChannel(leadMessages.channel)) : gte(leadMessages.createdAt, since))
      .orderBy(desc(leadMessages.createdAt))
      .limit(40)
      .all();
    for (const m of lm) out.push({ channel: chatChannel(m.channel), direction: m.direction, who: leadMap.get(m.leadId) ?? "Lead", content: m.content, at: m.createdAt.toISOString() });
    const cm = db
      .select()
      .from(clientMessages)
      .where(chatFilter ? and(gte(clientMessages.createdAt, since), onChannel(clientMessages.channel)) : gte(clientMessages.createdAt, since))
      .orderBy(desc(clientMessages.createdAt))
      .limit(40)
      .all();
    for (const m of cm) out.push({ channel: chatChannel(m.channel), direction: m.direction, who: clientMap.get(m.clientId) ?? "Client", content: m.content, at: m.createdAt.toISOString() });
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

  const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
  const fromClients = db
    .select()
    .from(clientMessages)
    .where(and(gte(clientMessages.createdAt, since), like(clientMessages.content, q), ne(clientMessages.direction, "note")))
    .orderBy(desc(clientMessages.createdAt))
    .limit(30)
    .all()
    .map((m) => ({ channel: chatChannel(m.channel), direction: m.direction, who: clientMap.get(m.clientId) ?? "Client", content: m.content, at: m.createdAt.toISOString() }));

  // Leads' messages too, Inbox-only DM contacts included: those chats are what staff search for.
  const leadMap = leadNameMap(db);
  const fromLeads = db
    .select()
    .from(leadMessages)
    .where(and(gte(leadMessages.createdAt, since), like(leadMessages.content, q), ne(leadMessages.direction, "note")))
    .orderBy(desc(leadMessages.createdAt))
    .limit(30)
    .all()
    .map((m) => ({ channel: chatChannel(m.channel), direction: m.direction, who: leadMap.get(m.leadId) ?? "Lead", content: m.content, at: m.createdAt.toISOString() }));

  const chats = [...fromClients, ...fromLeads].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
  return fenceUntrusted(JSON.stringify({ query, matches: [...emails, ...chats] }));
}

/** A chat row's channel as stored. A row with none is legacy WhatsApp (from before rows carried a channel), as the business map reads it. */
function chatChannel(channel: string | null): string {
  return channel ?? "whatsapp";
}

function leadNameMap(db: ReturnType<typeof tdb>): Map<number, string> {
  return new Map(db.select().from(leads).all().map((l) => [l.id, `${l.firstName ?? ""} ${l.lastName ?? ""}`.trim() || "Lead"]));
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
