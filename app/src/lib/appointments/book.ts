import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, clients, leads, packages, packageTemplates, therapies } from "@/lib/db/schema";
import { copyLeadCustomFieldsToClient } from "@/lib/customFields/store";
import { packageRefusal, perSessionValue } from "@/lib/packageBalanceModel";
import { bookedByPackage } from "@/lib/packageBalance";
import { voucherUseAtBooking } from "@/lib/vouchers/redeem";
import { recordMoney, type VoucherUse } from "@/lib/money/record";
import { logActivity } from "@/lib/queries";
import { appointmentStatusDates } from "@/lib/statusDates";
import { check } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { onAppointmentBooked, leadIdForClient } from "@/lib/pipeline/stage";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { fireTrigger } from "@/lib/automations";
import { createPackage, expiryFromMonths } from "@/lib/packages";
import { formatDate } from "@/lib/utils";
import { clientName, findOrCreateClient, findSameClient } from "@/lib/people/clients";
import { linkMatchingLeadsToClient } from "@/lib/people/linkLead";
import { firstNameKey } from "@/lib/people/samePersonModel";
import { recordCompletedSessionRows } from "@/lib/appointments/complete";
import { appointmentDepositStatus } from "@/lib/appointments/lifecycle";
import { sendAppointmentConfirmation } from "@/lib/appointments/notifications";
import { formatAppointmentDay, formatDepositLine, isFutureAppointment } from "@/lib/appointments/notificationsModel";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { zonedTimeToUtc } from "@/lib/leadFlows/sendingWindow";

/**
 * Booking a 1:1 appointment: the one function the booking screen
 * (POST /api/appointments) and Adonis's create_appointment both call, so a
 * booking made either way checks the same slot rules, pays the same way and
 * moves the same lead card.
 *
 * In order: the slot check (the Booking rules, @/lib/scheduling/bookingRules:
 * opening hours, block-outs, rooms and machines, the rota, the closing rule,
 * the daily limits, and the start grid for Adonis) with the real treatments; a prepaid package (the client's, active,
 * usable on the date, a session left once booked sessions are held, valued at
 * what it cost per session); the walk-in client; the appointment; a new
 * package sold at booking; the voucher check; then the booking's money through
 * Money recording (lib/money/record.ts), with the activity log and the
 * booking's lead move run between its rows and its own follow-ons. A failure
 * after the first write removes what it wrote.
 * Runs on the ambient tenant db (inside a request, or runWithTenant).
 */

export type BookingPaymentMethod = "unpaid" | "cash" | "card" | "package" | "voucher" | "bank_transfer" | "deposit";
export type BookingStatus = "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show";

export interface NewPackageAtBooking {
  /** A package template, or 0 for a custom package. */
  templateId: number;
  name: string;
  sessions: number;
  priceEur: number;
  expiry: string;
  paymentMethod: "cash" | "card" | "bank_transfer";
}

export interface BookAppointmentInput {
  /** An existing client, a lead to convert atomically, or a walk-in below. */
  clientId?: number | null;
  /** Convert/link this lead cleanly after slot checks pass (with Same person household guard). */
  leadId?: number | null;
  walkIn?: { firstName?: string; lastName?: string; email?: string; phone?: string } | null;
  date: string;
  startTime: string;
  durationMinutes: number;
  therapyIds: number[];
  totalPriceEur: number;
  paymentMethod: BookingPaymentMethod;
  /** The prepaid package that pays (paymentMethod "package", packageMode "existing"). */
  packageId?: number | null;
  packageMode?: "existing" | "new";
  newPackage?: NewPackageAtBooking | null;
  voucherCode?: string;
  secondaryPaymentMethod?: string | null;
  /** Partial deposit amount received at booking (required when paymentMethod === "deposit"). */
  depositAmountEur?: number | null;
  /** How the deposit itself was paid (cash, card, or bank_transfer; defaults to card). */
  depositMethod?: "cash" | "card" | "bank_transfer" | null;
  notes?: string | null;
  status?: BookingStatus;
  /** Who redeems a voucher (the staff member, or null). */
  userId?: number | null;
  /**
   * Staff pressed "Book anyway" past a soft refusal (the Booking rules'
   * `canOverride`: a turnaround into a block-out or past closing, or a full
   * daily limit). Only the booking screen sets it;
   * Adonis never does.
   */
  override?: boolean;
  /**
   * Keep to the treatment's start pattern: a start off it is refused with the
   * nearest free starts. Adonis sets it; staff typing a time by hand do not.
   */
  enforceGrid?: boolean;
}

export type BookAppointmentResult =
  | {
      ok: true;
      id: number;
      clientId: number;
      endTime: string;
      /** The package the session is paid from, if any. */
      packageId: number | null;
      /** What the booking is worth: the price, or the package's per-session value. */
      totalPriceEur: number;
      /** A walk-in client row was created. */
      createdClient: boolean;
    }
  | { ok: false; error: string; status: 400 | 409; canOverride?: true };

function addMinutes(time: string, mins: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + mins;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export async function bookAppointment(input: BookAppointmentInput): Promise<BookAppointmentResult> {
  const therapyIds = input.therapyIds.filter((n) => Number.isFinite(n) && n > 0);
  if (therapyIds.length === 0) return { ok: false, error: "Select at least one therapy.", status: 400 };
  const walkInFirstName = input.walkIn?.firstName;
  if (!input.clientId && !input.leadId && !walkInFirstName) {
    return { ok: false, error: "Pick a client or enter a walk-in name.", status: 400 };
  }
  const depositAmount =
    input.paymentMethod === "deposit" ? Math.round((Number(input.depositAmountEur) || 0) * 100) / 100 : 0;
  if (input.paymentMethod === "deposit") {
    if (depositAmount <= 0) {
      return { ok: false, error: "Enter the deposit amount paid.", status: 400 };
    }
    if (input.totalPriceEur > 0 && depositAmount >= input.totalPriceEur) {
      return { ok: false, error: "Deposit must be less than the full price — use Card, Cash, or Bank transfer for full payment.", status: 400 };
    }
  }

  const status: BookingStatus = input.status ?? "scheduled";
  const notes = input.notes || null;
  const packageMode = input.packageMode ?? "existing";
  let packageId = input.packageId ?? null;
  const voucherCode = input.voucherCode ?? "";
  const endTime = addMinutes(input.startTime, input.durationMinutes);

  // Slot check before any DB writes — saves us from rolling back a fresh
  // walk-in client if the time happens to be invalid.
  const slot = check(dayPlan(input.date), {
    start: input.startTime,
    durationMinutes: input.durationMinutes,
    therapyIds,
    override: input.override === true,
    enforceGrid: input.enforceGrid === true,
  });
  if (!slot.ok) {
    return { ok: false, error: slot.reason, status: 409, ...(slot.canOverride ? { canOverride: true as const } : {}) };
  }

  // Paying with an existing prepaid package (e.g. a Black Friday bundle):
  // it must be this client's, still active, usable on the booking's date,
  // and have a session left once the sessions already booked on it are held.
  let packageSessionValue: number | null = null;
  if (input.paymentMethod === "package" && packageId && packageMode !== "new") {
    const pkg = db.select().from(packages).where(eq(packages.id, packageId)).get();
    if (!pkg || (input.clientId && pkg.clientId !== input.clientId)) {
      return { ok: false, error: "That package doesn't belong to this client.", status: 400 };
    }
    const refusal = packageRefusal(pkg, bookedByPackage([pkg.id]).get(pkg.id) ?? 0, input.date, formatDate);
    if (refusal) return { ok: false, error: refusal, status: 409 };
    // The session is worth what the package cost per session, not the list price.
    packageSessionValue = perSessionValue(pkg);
  }

  // Pre-validate lead household guard before any DB writes so a nameless lead
  // sharing a household phone/email never lands on someone else's record.
  const leadRow = !input.clientId && input.leadId
    ? db.select().from(leads).where(eq(leads.id, input.leadId)).get()
    : undefined;
  if (!input.clientId && input.leadId && !leadRow) {
    return { ok: false, error: "Lead not found.", status: 400 };
  }
  if (leadRow && leadRow.clientId == null && !firstNameKey(leadRow.firstName)) {
    const named = findSameClient({ firstName: null, email: leadRow.email, phone: leadRow.phone });
    if (named && firstNameKey(named.firstName)) {
      return {
        ok: false,
        error: `Add this person's first name before booking — their contact details match ${clientName(named)}.`,
        status: 409,
      };
    }
  }

  // Resolve client (existing, lead conversion, or walk-in) only after the slot & package checks pass.
  let resolvedClientId: number;
  let createdWalkInId: number | null = null;
  let createdClientLabel: string | null = null;
  let linkedLeadFromNull = false;
  let createdPackageId: number | null = null;
  if (input.clientId) {
    resolvedClientId = input.clientId;
  } else if (leadRow) {
    if (leadRow.clientId != null) {
      resolvedClientId = leadRow.clientId;
    } else {
      const made = findOrCreateClient({
        firstName: (leadRow.firstName ?? "").trim() || "Unknown",
        lastName: (leadRow.lastName ?? "").trim() || "—",
        email: (leadRow.email ?? "").trim() || null,
        phone: (leadRow.phone ?? "").trim() || "—",
      });
      resolvedClientId = made.client.id;
      if (made.created) {
        createdWalkInId = resolvedClientId;
        createdClientLabel = `${made.client.firstName} ${made.client.lastName}`.trim();
      }
      db.update(leads).set({ clientId: resolvedClientId, updatedAt: new Date() }).where(eq(leads.id, leadRow.id)).run();
      linkedLeadFromNull = true;
      try {
        copyLeadCustomFieldsToClient(leadRow.id, resolvedClientId, "lead_copy");
      } catch (err) {
        console.error("[appointments] lead custom field copy failed:", err);
      }
    }
  } else {
    const cleanFirst = walkInFirstName!.trim();
    const cleanLast = (input.walkIn?.lastName ?? "").trim();
    const cleanEmail = (input.walkIn?.email ?? "").trim() || null;
    const cleanPhone = (input.walkIn?.phone ?? "").trim();
    const hasContact = Boolean(cleanEmail || (cleanPhone && cleanPhone !== "—"));

    // Guard against empty walk-in duplicates (e.g. staff typing an existing
    // client's full name without email/phone): if there is ONE unambiguous
    // existing client with the exact same first + last name who already has
    // contact details, book onto their real record so confirmations & reminders go out.
    let matchedByName: number | null = null;
    if (!hasContact && cleanFirst && cleanLast && cleanLast !== "—") {
      const candidates = db
        .select({ id: clients.id, phone: clients.phone, email: clients.email })
        .from(clients)
        .where(
          and(
            sql`lower(trim(${clients.firstName})) = ${cleanFirst.toLowerCase()}`,
            sql`lower(trim(${clients.lastName})) = ${cleanLast.toLowerCase()}`,
          ),
        )
        .all()
        .filter((c) => Boolean(c.email?.trim()) || Boolean(c.phone?.trim() && c.phone.trim() !== "—"));
      if (candidates.length === 1) {
        matchedByName = candidates[0]!.id;
      }
    }

    if (matchedByName != null) {
      resolvedClientId = matchedByName;
    } else {
      // A walk-in who is already a client (same email or phone and a compatible
      // first name, lib/people) is booked on their record, not a second one.
      const walkIn = findOrCreateClient({
        firstName: cleanFirst,
        lastName: cleanLast || "—",
        email: cleanEmail,
        phone: cleanPhone || "—",
      });
      resolvedClientId = walkIn.client.id;
      if (walkIn.created) {
        createdWalkInId = resolvedClientId;
        createdClientLabel = `${cleanFirst} ${cleanLast}`.trim();
      }
    }
    // Auto-link any unlinked leads for this person so desk/self-bookings and
    // downstream payments automatically attribute back to the ad that brought them.
    linkMatchingLeadsToClient({
      id: resolvedClientId,
      firstName: cleanFirst,
      email: cleanEmail,
      phone: cleanPhone || null,
    });
  }

  // Tear down everything written so far and return the error.
  const rollback = (apptId: number | null, error: string): BookAppointmentResult => {
    if (apptId != null) db.delete(appointments).where(eq(appointments.id, apptId)).run();
    if (createdPackageId != null) db.delete(packages).where(eq(packages.id, createdPackageId)).run();
    if (linkedLeadFromNull && leadRow) db.update(leads).set({ clientId: null }).where(eq(leads.id, leadRow.id)).run();
    if (createdWalkInId != null) db.delete(clients).where(eq(clients.id, createdWalkInId)).run();
    return { ok: false, error, status: 400 };
  };

  const totalPriceEur = packageSessionValue ?? input.totalPriceEur;
  const insert = db
    .insert(appointments)
    .values({
      clientId: resolvedClientId,
      date: input.date,
      startTime: input.startTime,
      endTime,
      status,
      ...appointmentStatusDates(null, status, new Date()),
      therapyIds: JSON.stringify(therapyIds),
      totalPriceEur,
      notes,
    })
    .returning({ id: appointments.id })
    .all();
  const apptId = insert[0].id;

  // Sign up for a NEW package as part of this booking: create the package +
  // record the sale, then attach it to this appointment so the session books
  // at €0 and the credit decrements on completion (like redeeming one).
  let packageSale: { packageId: number; name: string; amountEur: number; method: "cash" | "card" | "bank_transfer" } | null = null;
  if (input.paymentMethod === "package" && packageMode === "new") {
    const np = input.newPackage;
    let pkgName: string;
    let pkgSessions: number;
    let pkgPrice: number;
    let pkgExpiry: string;
    if (np?.templateId) {
      const tpl = db.select().from(packageTemplates).where(eq(packageTemplates.id, np.templateId)).get();
      if (!tpl) return rollback(apptId, "Package template not found.");
      pkgName = tpl.name;
      pkgSessions = tpl.totalSessions;
      pkgPrice = tpl.priceEur;
      pkgExpiry = expiryFromMonths(tpl.validityMonths);
    } else {
      if (!np || !np.name || np.sessions <= 0 || !np.expiry) {
        return rollback(apptId, "Fill in the new package's name, sessions and expiry.");
      }
      pkgName = np.name;
      pkgSessions = np.sessions;
      pkgPrice = np.priceEur;
      pkgExpiry = np.expiry;
    }
    createdPackageId = createPackage({
      clientId: resolvedClientId,
      therapyId: therapyIds[0],
      packageName: pkgName,
      totalSessions: pkgSessions,
      pricePaidEur: pkgPrice,
      expiryDate: pkgExpiry,
    });
    packageId = createdPackageId; // this session attaches to the new package
    // The package sale (the revenue) is recorded with the booking's money below.
    packageSale = { packageId: createdPackageId, name: pkgName, amountEur: pkgPrice, method: np?.paymentMethod ?? "card" };
  }

  // The voucher pays what it can and any rest is a second payment, with one
  // voucher_redemptions row and the new balance (lib/vouchers/redeem plans it).
  // An expired voucher is still taken: staff saw the warning on the form.
  let voucher: VoucherUse | null = null;
  if (input.paymentMethod === "voucher" && voucherCode.trim()) {
    const plan = voucherUseAtBooking({
      code: voucherCode,
      clientId: resolvedClientId,
      priceEur: input.totalPriceEur,
      therapyIds,
      secondaryMethod: input.secondaryPaymentMethod || null,
      userId: input.userId ?? null,
    });
    if (!plan.ok) return rollback(apptId, plan.error);
    voucher = plan.use;
  }

  const runAfterWrite = async () => {
    if (createdWalkInId != null) {
      await logActivity(
        "client.new",
        leadRow
          ? `Client created from lead during booking: ${createdClientLabel ?? ""}`.trim()
          : `Walk-in added during booking: ${createdClientLabel ?? ""}`.trim(),
        { clientId: createdWalkInId, walkIn: !leadRow },
      );
      void fireTrigger("new_client_created", createdWalkInId);
    }
    await logActivity("appointment.new", `Appointment booked for ${input.date} ${input.startTime}`, {
      appointmentId: apptId,
      clientId: resolvedClientId,
    });
    // Pipeline: advance the originating lead (no-op for walk-ins / non-lead clients).
    try {
      onAppointmentBooked(resolvedClientId, status);
    } catch (err) {
      console.error("[pipeline] booking hook failed:", err);
    }
  };

  // Pay-at-clinic ("unpaid") bookings skip Money recording until payment is taken
  // at arrival, while running the exact same activity & pipeline hooks.
  if (input.paymentMethod === "unpaid") {
    await runAfterWrite();
  } else {
    // The booking's money (lib/money/record.ts): the package sold with it, then
    // the voucher use, or (no voucher, or a paper voucher with no code, the old
    // desk path) a single payment row for the full session. Its receipts are
    // issued now and emailed when the appointment is marked completed, never at
    // booking. The booking's own entries and lead move come first.
    const depositMethod = input.depositMethod ?? "card";
    const balanceDue = Math.max(0, Math.round((input.totalPriceEur - depositAmount) * 100) / 100);
    const recorded = await recordMoney(
      {
        kind: "booking",
        clientId: resolvedClientId,
        appointmentId: apptId,
        packageSale,
        voucher,
        payment: voucher
          ? null
          : input.paymentMethod === "deposit"
            ? {
                amountEur: depositAmount,
                method: depositMethod,
                packageId: null,
                notes: `Deposit paid (${depositMethod.replace("_", " ")}) · €${balanceDue.toFixed(2)} balance due`,
              }
            : { amountEur: input.paymentMethod === "package" ? 0 : input.totalPriceEur, method: input.paymentMethod, packageId },
      },
      { afterWrite: runAfterWrite },
    );
    if (!recorded.ok) return rollback(apptId, recorded.error);
  }

  const buildAppointmentWorkflowPayload = () => {
    const tz = getTenantLocale().timeZone;
    const apptEpochMs =
      /^\d{4}-\d{2}-\d{2}$/.test(input.date) && /^\d{2}:\d{2}$/.test(input.startTime)
        ? zonedTimeToUtc(input.date, input.startTime, tz)
        : NaN;
    const therapyNames =
      therapyIds.length > 0
        ? db
            .select({ id: therapies.id, name: therapies.name })
            .from(therapies)
            .where(inArray(therapies.id, therapyIds))
            .all()
            .map((t) => t.name)
            .join(" + ")
        : "";
    let depositLine = "";
    try {
      const deposit = appointmentDepositStatus({ id: apptId, status, totalPriceEur });
      depositLine = deposit.isPartial ? formatDepositLine(deposit.paidEur, deposit.totalEur) : "";
    } catch {
      depositLine = "";
    }
    return {
      tz,
      apptEpochMs,
      context: {
        appointmentId: apptId,
        eventAt: Number.isFinite(apptEpochMs) ? apptEpochMs : null,
        treatment: therapyNames || "Appointment",
        appointmentDay: formatAppointmentDay(input.date),
        appointmentTime: input.startTime,
        depositLine,
      },
    };
  };

  // Send immediate confirmation (WhatsApp or email, including 12-hour cancellation
  // policy and any deposit balance line) for upcoming bookings. Fail-soft.
  if (status === "scheduled" || status === "confirmed") {
    void sendAppointmentConfirmation(apptId);
    try {
      const nowMs = Date.now();
      const { tz, apptEpochMs, context } = buildAppointmentWorkflowPayload();
      const isFuture =
        tz === "Europe/Dublin"
          ? isFutureAppointment(input.date, input.startTime, nowMs)
          : Number.isFinite(apptEpochMs) && apptEpochMs > nowMs - 15 * 60_000;
      if (isFuture) {
        void emitWorkflowEvent({
          type: "appointment.booked",
          clientId: resolvedClientId,
          leadId: leadIdForClient(resolvedClientId),
          therapyIds,
          entityKey: `appointment:${apptId}`,
          context,
        });
      }
    } catch (err) {
      console.error(`[workflows] appointment.booked emit failed for #${apptId}:`, err);
    }
  }

  // If the booking was created already marked completed (e.g. logging a past
  // or walk-in session), write its session logs and deduct any package credit
  // immediately so the package balance stays accurate.
  if (status === "completed") {
    recordCompletedSessionRows(
      {
        id: apptId,
        clientId: resolvedClientId,
        date: input.date,
        startTime: input.startTime,
        endTime,
        therapyIds: JSON.stringify(therapyIds),
      },
      {
        packageId: input.paymentMethod === "package" ? packageId : null,
      },
    );
    try {
      const { context } = buildAppointmentWorkflowPayload();
      void emitWorkflowEvent({
        type: "appointment.completed",
        clientId: resolvedClientId,
        leadId: leadIdForClient(resolvedClientId),
        therapyIds,
        entityKey: `appointment:${apptId}`,
        context,
      });
    } catch (err) {
      console.error(`[workflows] appointment.completed emit failed for #${apptId}:`, err);
    }
  }

  return {
    ok: true,
    id: apptId,
    clientId: resolvedClientId,
    endTime,
    packageId,
    totalPriceEur,
    createdClient: createdWalkInId != null,
  };
}
