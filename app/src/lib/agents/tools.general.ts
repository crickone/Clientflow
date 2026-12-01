import "server-only";

import { and, eq, gte, lte, ne } from "drizzle-orm";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { appointments, clientMessages, clients, emailMessages, formQuestions, forms, leadMessages } from "@/lib/db/schema";
import { dublinDay } from "@/lib/cashModel";
import { moneyReceivedBetween } from "@/lib/money/received";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { DAY, iso, str } from "@/lib/agents/toolLookups";

/**
 * General tools: the business overview and building a form.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const GENERAL_TOOLS = {
  business_overview: defineTool({
    name: "business_overview",
    description:
      "A snapshot of the whole business right now: client count, upcoming appointments (next 7 days), revenue so far this month, unread emails, and recent inbound WhatsApp. Use this first when asked for a general 'breakdown' or 'what's important'.",
    inputSchema: { type: "object", properties: {} },
    category: "general",
    stepLabel: "Reading the business overview",
    run: (ctx) => businessOverview(ctx),
  }),
  create_form: defineTool({
    name: "create_form",
    description:
      "Build a form for the Forms section. Types: initial (questionnaire), checkin, habits, contact, terms. For questionnaire-style forms, GENERATE sensible questions yourself. For 'terms', put the policy text in `content`.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["initial", "checkin", "habits", "contact", "terms"] },
        title: { type: "string" },
        content: { type: "string", description: "Body text (for 'terms' forms)." },
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              fieldType: { type: "string", enum: ["short", "long", "number", "dropdown", "photo", "video", "metric"] },
              options: { type: "string", description: "Comma-separated choices (for dropdown)." },
              required: { type: "boolean" },
            },
            required: ["label"],
          },
        },
      },
      required: ["type", "title"],
    },
    category: "general",
    stepLabel: "Building the form",
    write: { label: "Create form", summarize: ({ v }) => `Create a form${v("title") ? ` “${v("title")}”` : ""}` },
    run: (ctx, input) => createForm(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

function businessOverview(ctx: ToolContext): string {
  const db = tdb(ctx);
  const now = Date.now();
  const today = iso(new Date());
  const in7 = iso(new Date(now + 7 * DAY));

  const clientCount = db.select({ id: clients.id }).from(clients).all().length;

  const upcoming = db
    .select()
    .from(appointments)
    .where(and(gte(appointments.date, today), lte(appointments.date, in7), ne(appointments.status, "cancelled")))
    .all();

  // Money received this Irish calendar month to today (lib/money/received).
  const todayIrish = dublinDay(now);
  const month = moneyReceivedBetween(`${todayIrish.slice(0, 7)}-01`, todayIrish, db);

  const unreadEmails = db
    .select({ id: emailMessages.id })
    .from(emailMessages)
    .where(and(eq(emailMessages.direction, "in"), eq(emailMessages.isRead, false)))
    .all().length;

  const weekAgo = new Date(now - 7 * DAY);
  const inbLead = db.select({ id: leadMessages.id }).from(leadMessages).where(and(eq(leadMessages.direction, "inbound"), gte(leadMessages.createdAt, weekAgo))).all().length;
  const inbClient = db.select({ id: clientMessages.id }).from(clientMessages).where(and(eq(clientMessages.direction, "inbound"), gte(clientMessages.createdAt, weekAgo))).all().length;

  return JSON.stringify({
    date: today,
    clients: clientCount,
    upcomingAppointments7d: upcoming.length,
    revenueThisMonthEur: month.total,
    paymentsThisMonth: month.count,
    unreadEmails,
    inboundWhatsApp7d: inbLead + inbClient,
  });
}

const FORM_TITLES: Record<string, string> = {
  initial: "Initial Questionnaire",
  checkin: "Check-in Form",
  habits: "Daily Habits",
  contact: "Contact Form",
  terms: "Terms & Conditions",
};

function createForm(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const type = String(input.type || "");
  if (!["initial", "checkin", "habits", "contact", "terms"].includes(type)) {
    return JSON.stringify({ error: "type must be one of: initial, checkin, habits, contact, terms." });
  }
  const t = type as "initial" | "checkin" | "habits" | "contact" | "terms";
  const title = String(input.title || "").trim() || FORM_TITLES[t];
  const form = db
    .insert(forms)
    .values({ type: t, title, content: t === "terms" ? str(input.content) : null })
    .returning({ id: forms.id })
    .get();

  const questions = Array.isArray(input.questions) ? input.questions : [];
  const validTypes = ["short", "long", "number", "dropdown", "photo", "video", "metric"];
  let pos = 0;
  for (const q of questions as { label?: unknown; fieldType?: unknown; options?: unknown; required?: unknown }[]) {
    const label = str(q.label);
    if (!label) continue;
    db.insert(formQuestions)
      .values({
        formId: form.id,
        section: "main",
        label,
        fieldType: validTypes.includes(String(q.fieldType)) ? String(q.fieldType) : "short",
        options: str(q.options),
        required: Boolean(q.required),
        position: pos++,
      })
      .run();
  }
  return JSON.stringify({ result: `Created ${t} form "${title}" with ${pos} question(s). Find it under Forms.`, formId: form.id });
}
