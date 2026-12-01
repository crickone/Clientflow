import "server-only";

import { voidBookingPayments } from "@/lib/bookingPayments";
import { checkBookingSlot } from "@/lib/schedule";
import { offPatternRefusal } from "@/lib/scheduling/onPattern";
import { bookAppointment } from "@/lib/appointments/book";
import { usablePackages } from "@/lib/packageBalance";
import { perSessionValue } from "@/lib/packageBalanceModel";
import { and, eq, gte, lte, ne } from "drizzle-orm";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { appointments, calendarEvents, clients, therapies } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { appointmentStatusDates } from "@/lib/statusDates";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { DAY, iso, eur, clientName, findOneClient, addMinutes, paidWords } from "@/lib/agents/toolLookups";

/**
 * Appointments: the diary, calendar events, and booking, cancelling and moving 1:1 appointments.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const APPOINTMENT_TOOLS = {
  list_appointments: defineTool({
    name: "list_appointments",
    description: "Upcoming appointments/bookings in the next N days with client names.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Look-ahead window in days (default 7)." },
      },
    },
    category: "appointments",
    stepLabel: "Checking the diary",
    run: (ctx, input) => listAppointments(ctx, Number(input.days) || 7),
  }),
  create_calendar_event: defineTool({
    name: "create_calendar_event",
    description:
      "Add an event to the general Calendar (meetings, reminders, admin — NOT client bookings). Confirm the details with the user before creating.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm (24h). Omit for all-day." },
        endTime: { type: "string", description: "HH:mm (24h), optional." },
        allDay: { type: "boolean" },
        location: { type: "string" },
        notes: { type: "string" },
      },
      required: ["title", "date"],
    },
    category: "appointments",
    stepLabel: "Adding to the calendar",
    write: { label: "Add calendar event", summarize: ({ v }) => `Add “${v("title")}” to the calendar${v("date") ? ` on ${v("date")}` : ""}` },
    run: (ctx, input) => createCalendarEvent(ctx, input),
  }),
  create_appointment: defineTool({
    name: "create_appointment",
    description:
      "Book a 1:1 appointment for an existing client (appointments-mode accounts only), the same way the booking screen does. The treatments set the length. By default one of the client's prepaid sessions for the treatment pays (get_client lists them). If the client has none for it, set usePackage to false: it is then paid at the treatment's list price, or priceEur. Some treatments only start at set times (a start pattern, e.g. every 20 minutes from :10): if a time is refused for that, offer the client the nearest times named in the error. Confirm the client, treatment, date and time first.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        treatments: {
          type: "array",
          items: { type: "string" },
          description: "The treatments, by name or id (from the treatment list). A prepaid session pays for one treatment.",
        },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:mm (24h)" },
        usePackage: { type: "boolean", description: "Pay with one of the client's prepaid sessions for the treatment (default true)." },
        priceEur: { type: "number", description: "Only with usePackage false: the price, if not the list price." },
        paymentMethod: { type: "string", enum: ["cash", "card", "bank_transfer"], description: "Only with usePackage false (default cash)." },
        notes: { type: "string" },
      },
      required: ["clientName", "treatments", "date", "startTime"],
    },
    category: "appointments",
    stepLabel: "Booking the appointment",
    modes: { scheduling: "appointments" },
    write: {
      label: "Book appointment",
      summarize: ({ v, who, input }) => {
        const list = (Array.isArray(input.treatments) ? input.treatments : input.treatments != null ? [input.treatments] : []).map((t) => String(t).trim()).filter(Boolean);
        const names = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "";
        const pay = input.usePackage === false
          ? `, ${paidWords(v("paymentMethod"))} ${v("priceEur") ? `(€${v("priceEur")})` : "(list price)"}`
          : ", using 1 prepaid session";
        return [
          `Book ${who || "an appointment"}`,
          names ? ` for ${names}` : "",
          v("date") ? ` on ${v("date")}` : "",
          v("startTime") ? ` at ${v("startTime")}` : "",
          pay,
        ].join("");
      },
    },
    run: (ctx, input) => createAppointment(ctx, input),
  }),
  cancel_appointment: defineTool({
    name: "cancel_appointment",
    description: "Cancel a client's appointment (marks it cancelled). Confirm first.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD of the appointment." },
        startTime: { type: "string", description: "HH:mm — only if they have more than one that day." },
      },
      required: ["clientName", "date"],
    },
    category: "appointments",
    stepLabel: "Cancelling the appointment",
    modes: { scheduling: "appointments" },
    write: { label: "Cancel appointment", summarize: ({ v, who }) => `Cancel the appointment${who ? ` for ${who}` : ""}${v("date") ? ` on ${v("date")}` : ""}` },
    run: (ctx, input) => cancelAppointment(ctx, input),
  }),
  reschedule_appointment: defineTool({
    name: "reschedule_appointment",
    description:
      "Move a client's appointment to a new date and/or time (duration is preserved). Some treatments only start at set times (a start pattern): if a new time is refused for that, offer the nearest times named in the error. Confirm first.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        date: { type: "string", description: "Current date YYYY-MM-DD." },
        startTime: { type: "string", description: "Current HH:mm — only if more than one that day." },
        newDate: { type: "string", description: "New date YYYY-MM-DD (optional)." },
        newStartTime: { type: "string", description: "New HH:mm (optional)." },
      },
      required: ["clientName", "date"],
    },
    category: "appointments",
    stepLabel: "Rescheduling the appointment",
    modes: { scheduling: "appointments" },
    write: { label: "Reschedule appointment", summarize: ({ v, who }) => `Reschedule ${who ? `${who}'s` : "an"} appointment${v("date") ? ` to ${v("date")}` : ""}` },
    run: (ctx, input) => rescheduleAppointment(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

function listAppointments(ctx: ToolContext, days: number): string {
  const db = tdb(ctx);
  const today = iso(new Date());
  const end = iso(new Date(Date.now() + days * DAY));
  const rows = db
    .select()
    .from(appointments)
    .where(and(gte(appointments.date, today), lte(appointments.date, end), ne(appointments.status, "cancelled")))
    .orderBy(appointments.date, appointments.startTime)
    .all();
  const clientMap = new Map(db.select().from(clients).all().map((c) => [c.id, clientName(c)]));
  return JSON.stringify({
    days,
    count: rows.length,
    appointments: rows.map((a) => ({ date: a.date, time: a.startTime, client: clientMap.get(a.clientId) ?? `#${a.clientId}`, status: a.status, priceEur: a.totalPriceEur })),
  });
}

function createCalendarEvent(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const title = String(input.title || "").trim();
  if (!title) return JSON.stringify({ error: "A title is required." });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const allDay = Boolean(input.allDay);
  const startTime = input.startTime ? String(input.startTime) : null;
  db.insert(calendarEvents)
    .values({
      title,
      description: input.notes ? String(input.notes) : null,
      date,
      startTime: allDay ? null : startTime,
      endTime: allDay ? null : input.endTime ? String(input.endTime) : null,
      allDay,
      location: input.location ? String(input.location) : null,
      color: null,
      createdByUserId: ctx.userId ?? null,
    })
    .run();
  return JSON.stringify({
    result: `Added "${title}" to the calendar on ${date}${allDay ? " (all day)" : startTime ? ` at ${startTime}` : ""}.`,
  });
}

type TherapyRow = typeof therapies.$inferSelect;

/** Treatments by id or name (case-insensitive, exact first, else one partial match). Retired treatments cannot be booked. */
function resolveTreatments(db: ReturnType<typeof tdb>, raw: unknown): { rows: TherapyRow[] } | { error: string } {
  const terms = (Array.isArray(raw) ? raw : raw != null && raw !== "" ? [raw] : []).map((t) => String(t).trim()).filter(Boolean);
  const active = db.select().from(therapies).where(eq(therapies.isActive, true)).all();
  const options = active.map((t) => t.name).join(", ") || "none set up";
  if (terms.length === 0) return { error: `Name the treatment to book. The treatments are: ${options}.` };
  const rows: TherapyRow[] = [];
  for (const term of terms) {
    let hit: TherapyRow | undefined;
    if (/^\d+$/.test(term)) {
      hit = active.find((t) => t.id === Number(term));
      if (!hit) return { error: `No treatment with id ${term}. The treatments are: ${options}.` };
    } else {
      const lower = term.toLowerCase();
      const exact = active.filter((t) => t.name.trim().toLowerCase() === lower);
      const partial = exact.length > 0 ? exact : active.filter((t) => t.name.toLowerCase().includes(lower));
      if (partial.length === 0) return { error: `No treatment called "${term}". The treatments are: ${options}.` };
      if (partial.length > 1) return { error: `"${term}" matches several treatments: ${partial.map((t) => `${t.name} (id ${t.id})`).join(", ")}. Which one?` };
      hit = partial[0];
    }
    if (!rows.some((r) => r.id === hit!.id)) rows.push(hit);
  }
  return { rows };
}

async function createAppointment(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}". Create the client first.` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}. Be more specific.` });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const start = String(input.startTime || "");
  if (!/^\d{2}:\d{2}$/.test(start)) return JSON.stringify({ error: "startTime must be HH:mm." });
  const resolved = resolveTreatments(db, input.treatments);
  if ("error" in resolved) return JSON.stringify({ error: resolved.error });
  const treatments = resolved.rows;
  const names = treatments.map((t) => t.name).join(", ");
  // The treatments set the length, as on the booking screen.
  const durationMinutes = treatments.reduce((sum, t) => sum + t.defaultDurationMinutes, 0);
  const usePackage = input.usePackage !== false;

  return runWithTenant(ctx.tenantId, async () => {
    // Adonis keeps to the treatment's start times (lib/scheduling/slotPattern);
    // staff can still book an exception by hand on the booking screen.
    const offPattern = offPatternRefusal(date, start, durationMinutes, treatments.map((t) => t.id));
    if (offPattern) return JSON.stringify({ error: `Cannot book ${date} at ${start}: ${offPattern}` });
    // Bookings default to a prepaid session: the newest usable package for the treatment, as the screen picks.
    let pkg: ReturnType<typeof usablePackages>[number] | null = null;
    if (usePackage) {
      if (treatments.length > 1) {
        return JSON.stringify({ error: "A prepaid session pays for one treatment. Book the treatments one at a time, or set usePackage to false." });
      }
      pkg = usablePackages(c.id, date, treatments[0].id)[0] ?? null;
      if (!pkg) {
        return JSON.stringify({
          error: `${c.name} has no prepaid session for ${names} on ${date}. Set usePackage to false to book it paid (list price ${eur(treatments[0].defaultPriceEur)}).`,
        });
      }
    }
    const listPrice = treatments.reduce((sum, t) => sum + t.defaultPriceEur, 0);
    const priceRaw = Number(input.priceEur);
    const price = !usePackage && input.priceEur != null && isFinite(priceRaw) && priceRaw >= 0 ? priceRaw : listPrice;
    const method = (["cash", "card", "bank_transfer"] as const).find((m) => m === input.paymentMethod) ?? "cash";
    const res = await bookAppointment({
      clientId: c.id,
      date,
      startTime: start,
      durationMinutes,
      therapyIds: treatments.map((t) => t.id),
      totalPriceEur: pkg ? perSessionValue(pkg) : price,
      paymentMethod: pkg ? "package" : method,
      packageId: pkg?.id ?? null,
      packageMode: "existing",
      notes: input.notes ? String(input.notes) : null,
      status: "scheduled",
      userId: ctx.userId ?? null,
    });
    if (!res.ok) return JSON.stringify({ error: `Cannot book ${date} at ${start}: ${res.error}` });
    const paidWith = pkg
      ? `using 1 prepaid session from ${pkg.packageName} (${pkg.available - 1} left)`
      : `${paidWords(method)} (${eur(res.totalPriceEur)})`;
    return JSON.stringify({
      result: `Booked ${c.name} for ${names} on ${date}, ${start} to ${res.endTime}, ${paidWith}.`,
      appointmentId: res.id,
    });
  });
}

function minutesBetween(a: string, b: string): number {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return bh * 60 + bm - (ah * 60 + am);
}

/** Find a single scheduled appointment for a client by date (+ optional time). */
function findClientAppointment(db: ReturnType<typeof tdb>, clientId: number, date: string, startTime?: string) {
  const conds = [eq(appointments.clientId, clientId), eq(appointments.date, date), ne(appointments.status, "cancelled")];
  if (startTime && /^\d{2}:\d{2}$/.test(startTime)) conds.push(eq(appointments.startTime, startTime));
  return db.select().from(appointments).where(and(...conds)).limit(6).all();
}

function cancelAppointment(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "date must be YYYY-MM-DD." });
  const found = findClientAppointment(db, c.id, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No appointment for ${c.name} on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `${c.name} has several appointments on ${date} (${found.map((a) => a.startTime).join(", ")}). Specify the time.` });
  db.update(appointments)
    .set({ status: "cancelled", updatedAt: new Date(), ...appointmentStatusDates(found[0].status, "cancelled", new Date()) })
    .where(eq(appointments.id, found[0].id))
    .run();
  // The payment the booking recorded goes with it (see lib/bookingPayments).
  if (found[0].status !== "cancelled") voidBookingPayments(found[0].id);
  return JSON.stringify({ result: `Cancelled ${c.name}'s appointment on ${date} at ${found[0].startTime}.` });
}

function rescheduleAppointment(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const date = String(input.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return JSON.stringify({ error: "current date must be YYYY-MM-DD." });
  const found = findClientAppointment(db, c.id, date, input.startTime ? String(input.startTime) : undefined);
  if (found.length === 0) return JSON.stringify({ error: `No appointment for ${c.name} on ${date}.` });
  if (found.length > 1) return JSON.stringify({ error: `${c.name} has several appointments on ${date} (${found.map((a) => a.startTime).join(", ")}). Specify the time.` });
  const appt = found[0];
  const newDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.newDate || "")) ? String(input.newDate) : appt.date;
  const newStart = /^\d{2}:\d{2}$/.test(String(input.newStartTime || "")) ? String(input.newStartTime) : appt.startTime;
  if (newDate === appt.date && newStart === appt.startTime) return JSON.stringify({ error: "Give a new date or time to move it to." });
  const dur = Math.max(5, minutesBetween(appt.startTime, appt.endTime) || 60);
  let therapyIds: number[] = [];
  try {
    const parsed = JSON.parse(appt.therapyIds ?? "[]");
    if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    // An unreadable list checks as no treatments.
  }
  // Only a new start time is held to the treatment's start times; moving the day keeps the booked time.
  const offPattern = newStart === appt.startTime ? null : runWithTenant(ctx.tenantId, () => offPatternRefusal(newDate, newStart, dur, therapyIds, appt.id));
  if (offPattern) return JSON.stringify({ error: `Cannot move it to ${newDate} at ${newStart}: ${offPattern}` });
  const slot = runWithTenant(ctx.tenantId, () => checkBookingSlot(newDate, newStart, dur, therapyIds, appt.id));
  if (!slot.ok) return JSON.stringify({ error: `Cannot move it to ${newDate} at ${newStart}: ${slot.reason}` });
  db.update(appointments).set({ date: newDate, startTime: newStart, endTime: addMinutes(newStart, dur) }).where(eq(appointments.id, appt.id)).run();
  return JSON.stringify({ result: `Moved ${c.name}'s appointment to ${newDate} at ${newStart}.` });
}
