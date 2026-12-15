import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { bookAppointment } from "@/lib/appointments/book";
import {
  parseAppointmentTherapyIds,
  rescheduleAppointment,
  transitionAppointmentStatus,
} from "@/lib/appointments/lifecycle";
import { invalidateChatActionsCache } from "@/lib/chatActions/extract";
import {
  buildConfirmationReply,
  formatShortDay,
  isValidHmTime,
  isValidIsoDate,
  type SmartActionKind,
} from "@/lib/chatActions/model";
import { db } from "@/lib/db";
import { appointments, clients, leads, therapies } from "@/lib/db/schema";
import { usablePackages } from "@/lib/packageBalance";
import { perSessionValue } from "@/lib/packageBalanceModel";

export const dynamic = "force-dynamic";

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

  // ── 1. BOOK (routed through Appointment lifecycle `bookAppointment`) ───────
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

    const paymentMode = body.paymentMode ?? "unpaid";
    const existingClientId =
      contactKind === "client"
        ? contactId
        : (db.select({ clientId: leads.clientId }).from(leads).where(eq(leads.id, contactId)).get()?.clientId ?? null);

    let pkg = null;
    if (paymentMode === "package") {
      if (!existingClientId) {
        return NextResponse.json(
          { ok: false, error: "No usable prepaid package found for this treatment on that date." },
          { status: 409 },
        );
      }
      const avail = usablePackages(existingClientId, date, therapy.id);
      pkg = (body.packageId ? avail.find((p) => p.id === body.packageId) : avail[0]) ?? null;
      if (!pkg) {
        return NextResponse.json(
          { ok: false, error: "No usable prepaid package found for this treatment on that date." },
          { status: 409 },
        );
      }
    }

    const res = await bookAppointment({
      clientId: existingClientId,
      leadId: existingClientId ? null : contactKind === "lead" ? contactId : null,
      date,
      startTime,
      durationMinutes: therapy.defaultDurationMinutes || 60,
      therapyIds: [therapy.id],
      totalPriceEur: pkg ? perSessionValue(pkg) : therapy.defaultPriceEur,
      paymentMethod: pkg ? "package" : paymentMode,
      packageId: pkg?.id ?? null,
      packageMode: "existing",
      notes: paymentMode === "unpaid" ? "Booked from chat smart action (pay at clinic)" : "Booked from chat smart action",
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

    const bookedClient = db.select({ firstName: clients.firstName }).from(clients).where(eq(clients.id, res.clientId)).get();
    invalidate();
    return NextResponse.json({
      ok: true,
      appointmentId: res.id,
      summary: `Booked ${therapy.name} on ${formatShortDay(date)} at ${startTime}${
        pkg ? " (prepaid package)" : paymentMode === "unpaid" ? " (pay at clinic)" : ""
      }`,
      replyDraft: buildConfirmationReply({
        kind: "book",
        firstName: bookedClient?.firstName ?? null,
        therapyName: therapy.name,
        date,
        startTime,
      }),
    });
  }

  // ── 2. RESCHEDULE / CANCEL / CONFIRM (routed through Appointment lifecycle) ─
  const appointmentId = Number(body.appointmentId);
  if (!Number.isInteger(appointmentId) || appointmentId <= 0) {
    return NextResponse.json({ ok: false, error: "Choose an appointment first." }, { status: 400 });
  }
  const appt = db.select().from(appointments).where(eq(appointments.id, appointmentId)).get();
  if (!appt) {
    return NextResponse.json({ ok: false, error: "Appointment not found." }, { status: 404 });
  }
  const client = db.select({ firstName: clients.firstName }).from(clients).where(eq(clients.id, appt.clientId)).get();
  const firstName = client?.firstName ?? null;
  const therapyIds = parseAppointmentTherapyIds(appt.therapyIds);
  const therapyRows = therapyIds.length
    ? db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().filter((t) => therapyIds.includes(t.id))
    : [];
  const therapyName = therapyRows.map((t) => t.name).join(", ") || "your appointment";

  if (kind === "reschedule") {
    const newDate = isValidIsoDate(body.date) ? body.date : appt.date;
    const newStart = isValidHmTime(body.startTime) ? body.startTime : appt.startTime;
    const res = await rescheduleAppointment({
      appointmentId: appt.id,
      date: newDate,
      startTime: newStart,
      override: Boolean(body.override),
      enforceGrid: false,
      activityMessage: `Moved ${therapyName} from ${appt.date} ${appt.startTime} to ${newDate} ${newStart}`,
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

  const targetStatus = kind === "cancel" ? "cancelled" : "confirmed";
  const res = await transitionAppointmentStatus({
    appointmentId: appt.id,
    status: targetStatus,
    override: Boolean(body.override),
    activityMessage:
      kind === "cancel"
        ? `Cancelled ${therapyName} on ${appt.date} ${appt.startTime} from chat`
        : `Confirmed ${therapyName} on ${appt.date} ${appt.startTime} from chat`,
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
    appointmentId: appt.id,
    summary:
      kind === "cancel"
        ? `Cancelled ${therapyName} on ${formatShortDay(appt.date)} at ${appt.startTime}`
        : `Confirmed ${therapyName} on ${formatShortDay(appt.date)} at ${appt.startTime}`,
    replyDraft: buildConfirmationReply({
      kind,
      firstName,
      therapyName,
      date: appt.date,
      startTime: appt.startTime,
    }),
  });
}
