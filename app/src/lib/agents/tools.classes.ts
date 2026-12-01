import "server-only";

import { and, eq, gte, like, lte, ne, or } from "drizzle-orm";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { classSessions, clients, sessionBookings } from "@/lib/db/schema";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { DAY, iso, clientName, findOneClient, num, str, addMinutes } from "@/lib/agents/toolLookups";

/**
 * Timetable classes: listing, creating and cancelling classes, and booking a client in or out.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const CLASS_TOOLS = {
  list_classes: defineTool({
    name: "list_classes",
    description: "List upcoming timetable classes in the next N days with how many spots are booked/left. Use before booking someone in.",
    inputSchema: {
      type: "object",
      properties: { days: { type: "integer", description: "Look-ahead window (default 14)." } },
    },
    category: "classes",
    stepLabel: "Checking the timetable",
    modes: { scheduling: "timetable" },
    run: (ctx, input) => listClasses(ctx, Number(input.days) || 14),
  }),
  create_class: defineTool({
    name: "create_class",
    description: "Create a one-off timetable class/session on a given date and time.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm (24h)" },
        durationMin: { type: "number", description: "Length in minutes (default 60)." },
        capacity: { type: "number", description: "Max attendees (default 12)." },
        instructor: { type: "string" },
        location: { type: "string" },
        description: { type: "string" },
      },
      required: ["name", "date", "startTime"],
    },
    category: "classes",
    stepLabel: "Creating the class",
    modes: { scheduling: "timetable" },
    write: { label: "Create class", summarize: ({ v }) => `Create a class${v("name") ? ` “${v("name")}”` : ""}` },
    run: (ctx, input) => createClass(ctx, input),
  }),
  book_client_into_class: defineTool({
    name: "book_client_into_class",
    description: "Book a client into a specific timetable class (by class name + date, and time if there are several that day).",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        className: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm — needed only if multiple same-named classes that day." },
      },
      required: ["clientName", "className", "date"],
    },
    category: "classes",
    stepLabel: "Booking into the class",
    modes: { scheduling: "timetable" },
    write: { label: "Book into class", summarize: ({ who }) => `Book ${who || "a client"} into a class` },
    run: (ctx, input) => bookClientIntoClass(ctx, input),
  }),
  cancel_class: defineTool({
    name: "cancel_class",
    description: "Cancel a timetable class/session (marks it cancelled for everyone). Confirm first.",
    inputSchema: {
      type: "object",
      properties: {
        className: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm — only if several that day." },
      },
      required: ["className", "date"],
    },
    category: "classes",
    stepLabel: "Cancelling the class",
    modes: { scheduling: "timetable" },
    write: { label: "Cancel class", summarize: ({ v }) => `Cancel a class${v("date") ? ` on ${v("date")}` : ""}` },
    run: (ctx, input) => cancelClass(ctx, input),
  }),
  cancel_booking: defineTool({
    name: "cancel_booking",
    description: "Cancel one client's booking in a class (frees their spot; the class still runs). Confirm first.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        className: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm — only if several that day." },
      },
      required: ["clientName", "className", "date"],
    },
    category: "classes",
    stepLabel: "Cancelling the booking",
    modes: { scheduling: "timetable" },
    write: { label: "Cancel booking", summarize: ({ who }) => `Cancel ${who ? `${who}'s` : "a"} booking` },
    run: (ctx, input) => cancelBooking(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

function listClasses(ctx: ToolContext, days: number): string {
  const db = tdb(ctx);
  const today = iso(new Date());
  const end = iso(new Date(Date.now() + days * DAY));
  const rows = db
    .select()
    .from(classSessions)
    .where(and(gte(classSessions.date, today), lte(classSessions.date, end), eq(classSessions.status, "scheduled")))
    .orderBy(classSessions.date, classSessions.startTime)
    .limit(80)
    .all();
  const out = rows.map((s) => {
    const booked = db
      .select({ id: sessionBookings.id })
      .from(sessionBookings)
      .where(and(eq(sessionBookings.sessionId, s.id), ne(sessionBookings.status, "cancelled")))
      .all().length;
    return { name: s.name, date: s.date, time: s.startTime, capacity: s.capacity, booked, spotsLeft: s.capacity - booked, instructor: s.instructor };
  });
  return JSON.stringify({ days, count: out.length, classes: out });
}

function createClass(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const name = String(input.name || "").trim();
  if (!name) return JSON.stringify({ error: "A class name is required." });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const start = String(input.startTime || "");
  if (!/^\d{2}:\d{2}$/.test(start)) return JSON.stringify({ error: "startTime must be HH:mm." });
  const dur = Math.max(5, Math.round(num(input.durationMin, 60)));
  const capacity = Math.max(1, Math.round(num(input.capacity, 12)));
  db.insert(classSessions)
    .values({
      scheduleId: null,
      date,
      startTime: start,
      endTime: addMinutes(start, dur),
      name,
      description: str(input.description),
      category: str(input.category),
      color: "#3b82f6",
      capacity,
      location: str(input.location),
      instructor: str(input.instructor),
      visibility: "public",
      status: "scheduled",
    })
    .run();
  return JSON.stringify({ result: `Created class "${name}" on ${date} at ${start} (${dur} min, capacity ${capacity}).` });
}

function bookClientIntoClass(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const cn = String(input.className || "").trim();
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const conds = [eq(classSessions.date, date), eq(classSessions.status, "scheduled"), like(classSessions.name, `%${cn}%`)];
  const startTime = String(input.startTime || "");
  if (/^\d{2}:\d{2}$/.test(startTime)) conds.push(eq(classSessions.startTime, startTime));
  const found = db.select().from(classSessions).where(and(...conds)).limit(6).all();
  if (found.length === 0) return JSON.stringify({ error: `No "${cn}" class on ${date}${startTime ? ` at ${startTime}` : ""}. Create it first or check the details.` });
  if (found.length > 1) return JSON.stringify({ error: `Multiple "${cn}" classes on ${date} (at ${found.map((s) => s.startTime).join(", ")}). Specify the time.` });
  const s = found[0];
  const active = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, s.id), ne(sessionBookings.status, "cancelled")))
    .all();
  const already = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, s.id), eq(sessionBookings.clientId, c.id), ne(sessionBookings.status, "cancelled")))
    .get();
  if (already) return JSON.stringify({ result: `${c.name} is already booked into ${s.name} on ${date} at ${s.startTime}.` });
  if (active.length >= s.capacity) return JSON.stringify({ error: `That class is full (${s.capacity}/${s.capacity}).` });
  db.insert(sessionBookings)
    .values({ sessionId: s.id, clientId: c.id, status: "booked" })
    .onConflictDoUpdate({ target: [sessionBookings.sessionId, sessionBookings.clientId], set: { status: "booked" } })
    .run();
  return JSON.stringify({ result: `Booked ${c.name} into ${s.name} on ${date} at ${s.startTime}.` });
}

/** Find a single scheduled class by name + date (+ optional time). */
function findScheduledClass(db: ReturnType<typeof tdb>, className: string, date: string, startTime?: string) {
  const conds = [eq(classSessions.date, date), eq(classSessions.status, "scheduled"), like(classSessions.name, `%${className}%`)];
  if (startTime && /^\d{2}:\d{2}$/.test(startTime)) conds.push(eq(classSessions.startTime, startTime));
  return db.select().from(classSessions).where(and(...conds)).limit(6).all();
}

function cancelClass(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const cn = String(input.className || "").trim();
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const found = findScheduledClass(db, cn, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No "${cn}" class on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `Multiple "${cn}" classes on ${date} (${found.map((s) => s.startTime).join(", ")}). Specify the time.` });
  db.update(classSessions).set({ status: "cancelled", updatedAt: new Date() }).where(eq(classSessions.id, found[0].id)).run();
  return JSON.stringify({ result: `Cancelled ${found[0].name} on ${date} at ${found[0].startTime}.` });
}

function cancelBooking(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const cn = String(input.className || "").trim();
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const found = findScheduledClass(db, cn, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No "${cn}" class on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `Multiple "${cn}" classes on ${date} (${found.map((s) => s.startTime).join(", ")}). Specify the time.` });
  const s = found[0];
  const booking = db
    .select({ id: sessionBookings.id })
    .from(sessionBookings)
    .where(and(eq(sessionBookings.sessionId, s.id), eq(sessionBookings.clientId, c.id), ne(sessionBookings.status, "cancelled")))
    .get();
  if (!booking) return JSON.stringify({ error: `${c.name} isn't booked into ${s.name} on ${date}.` });
  db.update(sessionBookings).set({ status: "cancelled" }).where(eq(sessionBookings.id, booking.id)).run();
  return JSON.stringify({ result: `Cancelled ${c.name}'s spot in ${s.name} on ${date} at ${s.startTime}.` });
}
