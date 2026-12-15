import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { bookAppointment } from "@/lib/appointments/book";
import { invalidateChatActionsCache } from "@/lib/chatActions/extract";
import {
  buildConfirmationReply,
  formatShortDay,
  isValidHmTime,
  isValidIsoDate,
  type SmartActionKind,
} from "@/lib/chatActions/model";
import { copyLeadCustomFieldsToClient } from "@/lib/customFields/store";
import { db } from "@/lib/db";
import { appointments, clients, leads, therapies } from "@/lib/db/schema";
import { recordBookingCancelled } from "@/lib/money/record";
import { usablePackages } from "@/lib/packageBalance";
import { perSessionValue } from "@/lib/packageBalanceModel";
import { findOrCreateClient } from "@/lib/people/clients";
import { onAppointmentBooked } from "@/lib/pipeline/stage";
import { logActivity } from "@/lib/queries";
import { check } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { appointmentStatusDates } from "@/lib/statusDates";

export const dynamic = "force-dynamic";

function addMinutes(time: string, mins: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + mins;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function minutesBetween(a: string, b: string): number {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  const diff = bh * 60 + bm - (ah * 60 + am);
  return Number.isFinite(diff) && diff > 0 ? diff : 60;
}

export async function POST(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;

  const membership = getCurrentMembership();
  if (!membership) {
    return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  }

  let body: {
    kind?: SmartActionKind;
    contactKind?: "lead" | "client";
    contactId?: number;
    therapyId?: number | null;
    date?: string | null;
    startTime?: string | null;
    appointmentId?: number | null;
    paymentMode?: "unpaid" | "package" | "cash" | "card" | "bank_transfer";
    packageId?: number | null;
    override?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const kind = body.kind;
  const contactKind = body.contactKind === "lead" ? "lead" : body.contactKind === "client" ? "client" : null;
  const contactId = Number(body.contactId);
  if (
    !kind ||
    !["book", "reschedule", "cancel", "confirm"].includes(kind) ||
    !contactKind ||
    !Number.isInteger(contactId) ||
    contactId <= 0
  ) {
    return NextResponse.json({ ok: false, error: "Invalid action request." }, { status: 400 });
  }

  const invalidate = () => {
    invalidateChatActionsCache(membership.tenant.id, contactKind, contactId);
    revalidatePath("/appointments");
    revalidatePath("/dashboard");
    revalidatePath("/communication");
    if (contactKind === "client") revalidatePath(`/clients/${contactId}`);
    else revalidatePath(`/leads/${contactId}`);
  };

  // ── 1. BOOK ────────────────────────────────────────────────────────────────
  if (kind === "book") {
    const therapyId = Number(body.therapyId);
    const date = String(body.date ?? "");
    const startTime = String(body.startTime ?? "");

    if (!Number.isInteger(therapyId) || therapyId <= 0) {
      return NextResponse.json({ ok: false, error: "Choose a treatment first." }, { status: 400 });
    }
    if (!isValidIsoDate(date)) {
      return NextResponse.json({ ok: false, error: "Choose a valid date (YYYY-MM-DD)." }, { status: 400 });
    }
    if (!isValidHmTime(startTime)) {
      return NextResponse.json({ ok: false, error: "Choose a valid start time (HH:mm)." }, { status: 400 });
    }

    const therapy = db.select().from(therapies).where(eq(therapies.id, therapyId)).get();
    if (!therapy || !therapy.isActive) {
      return NextResponse.json({ ok: false, error: "That treatment is no longer active." }, { status: 400 });
    }

    // Resolve client (convert lead cleanly if needed, avoiding duplicates)
    let clientId: number;
    let firstName: string;
    if (contactKind === "client") {
      const c = db.select().from(clients).where(eq(clients.id, contactId)).get();
      if (!c) return NextResponse.json({ ok: false, error: "Client not found." }, { status: 404 });
      clientId = c.id;
      firstName = c.firstName;
    } else {
      const lead = db.select().from(leads).where(eq(leads.id, contactId)).get();
      if (!lead) return NextResponse.json({ ok: false, error: "Lead not found." }, { status: 404 });
      if (lead.clientId) {
        const c = db.select().from(clients).where(eq(clients.id, lead.clientId)).get();
        clientId = c ? c.id : lead.clientId;
        firstName = c?.firstName ?? lead.firstName ?? "";
      } else {
        const made = findOrCreateClient({
          firstName: (lead.firstName ?? "").trim() || "Unknown",
          lastName: (lead.lastName ?? "").trim() || "—",
          email: (lead.email ?? "").trim() || null,
          phone: (lead.phone ?? "").trim() || "—",
        });
        clientId = made.client.id;
        firstName = made.client.firstName;
        db.update(leads).set({ clientId, updatedAt: new Date() }).where(eq(leads.id, lead.id)).run();
        try {
          copyLeadCustomFieldsToClient(lead.id, clientId, "lead_copy");
        } catch (err) {
          console.error("[chat-actions] lead custom field copy failed:", err);
        }
      }
    }

    const durationMinutes = therapy.defaultDurationMinutes || 60;
    const paymentMode = body.paymentMode ?? "unpaid";

    // When booking as a prepaid package or immediate paid booking, use bookAppointment()
    if (paymentMode === "package" || paymentMode === "cash" || paymentMode === "card" || paymentMode === "bank_transfer") {
      let pkg = null;
      if (paymentMode === "package") {
        const avail = usablePackages(clientId, date, therapy.id);
        pkg = (body.packageId ? avail.find((p) => p.id === body.packageId) : avail[0]) ?? null;
        if (!pkg) {
          return NextResponse.json(
            { ok: false, error: "No usable prepaid package found for this treatment on that date." },
            { status: 409 },
          );
        }
      }
      const res = await bookAppointment({
        clientId,
        date,
        startTime,
        durationMinutes,
        therapyIds: [therapy.id],
        totalPriceEur: pkg ? perSessionValue(pkg) : therapy.defaultPriceEur,
        paymentMethod: pkg ? "package" : paymentMode,
        packageId: pkg?.id ?? null,
        packageMode: "existing",
        notes: "Booked from chat smart action",
        status: "scheduled",
        userId: membership.user.id,
        override: Boolean(body.override),
        enforceGrid: false,
      });
      if (!res.ok) {
        return NextResponse.json(
          { ok: false, error: res.error, ...(res.canOverride ? { canOverride: true } : {}) },
          { status: res.status },
        );
      }
      invalidate();
      return NextResponse.json({
        ok: true,
        appointmentId: res.id,
        summary: `Booked ${therapy.name} on ${formatShortDay(date)} at ${startTime}${pkg ? " (prepaid package)" : ""}`,
        replyDraft: buildConfirmationReply({
          kind: "book",
          firstName,
          therapyName: therapy.name,
          date,
          startTime,
        }),
      });
    }

    // Pay-on-arrival ("unpaid") chat booking: check slot rules, create appointment WITHOUT recording fake cash today.
    const slot = check(dayPlan(date), {
      start: startTime,
      durationMinutes,
      therapyIds: [therapy.id],
      override: Boolean(body.override),
      enforceGrid: false,
    });
    if (!slot.ok) {
      return NextResponse.json(
        { ok: false, error: slot.reason, ...(slot.canOverride ? { canOverride: true } : {}) },
        { status: 409 },
      );
    }

    const endTime = addMinutes(startTime, durationMinutes);
    const now = new Date();
    const created = db
      .insert(appointments)
      .values({
        clientId,
        date,
        startTime,
        endTime,
        status: "scheduled",
        ...appointmentStatusDates(null, "scheduled", now),
        therapyIds: JSON.stringify([therapy.id]),
        totalPriceEur: therapy.defaultPriceEur,
        notes: "Booked from chat smart action (pay at clinic)",
      })
      .returning({ id: appointments.id })
      .get();

    await logActivity("appointment.new", `Appointment booked from chat: ${therapy.name} on ${date} ${startTime}`, {
      appointmentId: created.id,
      clientId,
    });
    try {
      onAppointmentBooked(clientId, "scheduled");
    } catch {}

    invalidate();
    return NextResponse.json({
      ok: true,
      appointmentId: created.id,
      summary: `Booked ${therapy.name} on ${formatShortDay(date)} at ${startTime} (pay at clinic)`,
      replyDraft: buildConfirmationReply({
        kind: "book",
        firstName,
        therapyName: therapy.name,
        date,
        startTime,
      }),
    });
  }

  // ── 2. RESCHEDULE / CANCEL / CONFIRM ───────────────────────────────────────
  const appointmentId = Number(body.appointmentId);
  if (!Number.isInteger(appointmentId) || appointmentId <= 0) {
    return NextResponse.json({ ok: false, error: "Choose an appointment first." }, { status: 400 });
  }
  const appt = db.select().from(appointments).where(eq(appointments.id, appointmentId)).get();
  if (!appt) {
    return NextResponse.json({ ok: false, error: "Appointment not found." }, { status: 404 });
  }
  const client = db.select().from(clients).where(eq(clients.id, appt.clientId)).get();
  const firstName = client?.firstName ?? null;
  let therapyIds: number[] = [];
  try {
    const parsed = JSON.parse(appt.therapyIds || "[]");
    if (Array.isArray(parsed)) therapyIds = parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {}
  const therapyRows = therapyIds.length
    ? db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().filter((t) => therapyIds.includes(t.id))
    : [];
  const therapyName = therapyRows.map((t) => t.name).join(", ") || "your appointment";

  if (kind === "reschedule") {
    const newDate = isValidIsoDate(body.date) ? body.date : appt.date;
    const newStart = isValidHmTime(body.startTime) ? body.startTime : appt.startTime;
    if (newDate === appt.date && newStart === appt.startTime) {
      return NextResponse.json({ ok: false, error: "Pick a different date or time to move this booking." }, { status: 400 });
    }
    const dur = minutesBetween(appt.startTime, appt.endTime);
    const slot = check(dayPlan(newDate), {
      start: newStart,
      durationMinutes: dur,
      therapyIds,
      excludeAppointmentId: appt.id,
      override: Boolean(body.override),
      enforceGrid: false,
    });
    if (!slot.ok) {
      return NextResponse.json(
        { ok: false, error: slot.reason, ...(slot.canOverride ? { canOverride: true } : {}) },
        { status: 409 },
      );
    }
    const newEnd = addMinutes(newStart, dur);
    db.update(appointments)
      .set({ date: newDate, startTime: newStart, endTime: newEnd, updatedAt: new Date() })
      .where(eq(appointments.id, appt.id))
      .run();
    await logActivity("appointment.reschedule", `Moved ${therapyName} from ${appt.date} ${appt.startTime} to ${newDate} ${newStart}`, {
      appointmentId: appt.id,
      clientId: appt.clientId,
    });
    invalidate();
    return NextResponse.json({
      ok: true,
      appointmentId: appt.id,
      summary: `Moved ${therapyName} to ${formatShortDay(newDate)} at ${newStart}`,
      replyDraft: buildConfirmationReply({
        kind: "reschedule",
        firstName,
        therapyName,
        date: newDate,
        startTime: newStart,
      }),
    });
  }

  if (kind === "cancel") {
    const now = new Date();
    db.update(appointments)
      .set({
        status: "cancelled",
        updatedAt: now,
        ...appointmentStatusDates(appt.status, "cancelled", now),
      })
      .where(eq(appointments.id, appt.id))
      .run();
    if (appt.status !== "cancelled") {
      try {
        recordBookingCancelled(appt.id);
      } catch {}
    }
    await logActivity("appointment.cancel", `Cancelled ${therapyName} on ${appt.date} ${appt.startTime} from chat`, {
      appointmentId: appt.id,
      clientId: appt.clientId,
    });
    invalidate();
    return NextResponse.json({
      ok: true,
      appointmentId: appt.id,
      summary: `Cancelled ${therapyName} on ${formatShortDay(appt.date)} at ${appt.startTime}`,
      replyDraft: buildConfirmationReply({
        kind: "cancel",
        firstName,
        therapyName,
        date: appt.date,
        startTime: appt.startTime,
      }),
    });
  }

  // confirm
  const now = new Date();
  db.update(appointments)
    .set({
      status: "confirmed",
      updatedAt: now,
      ...appointmentStatusDates(appt.status, "confirmed", now),
    })
    .where(eq(appointments.id, appt.id))
    .run();
  await logActivity("appointment.confirm", `Confirmed ${therapyName} on ${appt.date} ${appt.startTime} from chat`, {
    appointmentId: appt.id,
    clientId: appt.clientId,
  });
  invalidate();
  return NextResponse.json({
    ok: true,
    appointmentId: appt.id,
    summary: `Confirmed ${therapyName} on ${formatShortDay(appt.date)} at ${appt.startTime}`,
    replyDraft: buildConfirmationReply({
      kind: "confirm",
      firstName,
      therapyName,
      date: appt.date,
      startTime: appt.startTime,
    }),
  });
}
