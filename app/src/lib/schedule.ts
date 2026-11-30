import "server-only";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { appointments, blockOuts, type BlockOut } from "./db/schema";
import { getSettings, type OpeningHour } from "./settings";
import { conflictReason, firstConflict } from "./scheduling/resourceDemand";
import { demandForTherapies, demandResolver, resourceLimits } from "./scheduling/resourceRepo";
import { firstStaffShortfall, staffShortfallReason } from "./scheduling/staffDemand";
import { staffCoverFor, staffingForTherapies, staffingResolver } from "./scheduling/rotaRepo";
import { gapResolver, patternForTherapies } from "./scheduling/slotPatternRepo";
import { endsTooCloseToClosing } from "./scheduling/slotPattern";
// Imported by its @/ path so a test can count the loads (dayLimitsTenant.test.ts).
import { dayLimitRefusal, listDayLimits } from "@/lib/scheduling/dayLimitRepo";
import type { DayLimit } from "./scheduling/dayLimits";

/**
 * Convert "HH:mm" to minutes from midnight.
 */
export function hmToMin(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

export function minToHm(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function dayOfWeek(dateIso: string): number {
  return new Date(`${dateIso}T00:00:00`).getDay();
}

export function daysForBlock(b: BlockOut): number[] {
  if (b.daysOfWeek) {
    return b.daysOfWeek
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  }
  if (b.dayOfWeek != null) return [b.dayOfWeek];
  return [];
}

export function listBlockOuts(): BlockOut[] {
  return db.select().from(blockOuts).all();
}

/**
 * Return the block-outs that intersect a given date.
 *  - one_off blocks where date <= dateIso <= endDate (or just date if endDate null)
 *  - recurring blocks where day_of_week matches
 */
export function blockOutsForDate(dateIso: string): BlockOut[] {
  const dow = dayOfWeek(dateIso);
  return db
    .select()
    .from(blockOuts)
    .all()
    .filter((b) => {
      if (b.type === "one_off") {
        const start = b.date ?? "";
        const end = b.endDate ?? b.date ?? "";
        return start <= dateIso && dateIso <= end;
      }
      return daysForBlock(b).includes(dow);
    });
}

export interface OverlapCheckResult {
  ok: boolean;
  reason?: string;
  /**
   * Set on a refusal staff may override ("Book anyway"): a full daily limit
   * ("day_limit") or a turnaround that runs past closing ("near_closing").
   * Absent on every other refusal. Adonis never overrides.
   */
  code?: "day_limit" | "near_closing";
  canOverride?: true;
}

export interface BookingCheckOptions {
  /** Staff chose "Book anyway": skip the closing rule and the daily limits. Never set for Adonis. */
  override?: boolean;
  /**
   * Every daily limit (listDayLimits), when the caller checks many times in
   * a row (the free-slot screen, the lead engine) and has loaded them once.
   * Absent: loaded here.
   */
  dayLimits?: DayLimit[];
}

/**
 * Validate a proposed booking against opening hours, block-outs, resource
 * limits (spaces and equipment), and then the staff rule when the business
 * uses the rota.
 *
 * Times are inclusive-exclusive: [start, end).
 *
 * The gap around bookings is per treatment (./scheduling/slotPattern): each
 * booking holds its resources until its end plus its treatment's gap, else
 * the business buffer. A start OFF the treatment's start grid is NOT refused
 * here: staff typing a time by hand can book an exception. The places that
 * OFFER times (booking screen, Adonis) keep to the grid themselves.
 *
 * Two rules staff may override (`opts.override`, the booking screen's "Book
 * anyway"): the closing rule (start + duration + turnaround <= closing,
 * ./scheduling/slotPattern) and the daily treatment limits
 * (./scheduling/dayLimits). Their refusals carry `canOverride`. Every other
 * refusal is checked first and wins, so "Book anyway" never books over a
 * clash.
 */
export function checkBookingSlot(
  dateIso: string,
  startTime: string,
  durationMinutes: number,
  therapyIds: number[] = [],
  excludeAppointmentId?: number,
  opts: BookingCheckOptions = {},
): OverlapCheckResult {
  const startMin = hmToMin(startTime);
  const endMin = startMin + durationMinutes;
  const settings = getSettings();

  // 1. Opening hours
  const dow = dayOfWeek(dateIso);
  const oh: OpeningHour | undefined = settings.openingHours.find(
    (o) => o.dow === dow,
  );
  if (!oh || oh.closed) {
    return { ok: false, reason: "Clinic is closed that day." };
  }
  const openMin = hmToMin(oh.open ?? "00:00");
  const closeMin = hmToMin(oh.close ?? "23:59");
  if (startMin < openMin || endMin > closeMin) {
    return {
      ok: false,
      reason: `Outside opening hours (${oh.open}–${oh.close}).`,
    };
  }

  // 2. Block-outs
  const blocks = blockOutsForDate(dateIso);
  for (const b of blocks) {
    const bs = hmToMin(b.startTime);
    const be = hmToMin(b.endTime);
    if (startMin < be && bs < endMin) {
      return { ok: false, reason: `Blocked: ${b.reason}` };
    }
  }

  // 3. Existing appointments — RESOURCES. A booking conflicts when it would
  //    over-subscribe something it needs: one HBOT chamber takes one booking,
  //    three treatment rooms take three, one gym floor takes one class. The
  //    arithmetic is @/lib/scheduling/resourceDemand, shared with the
  //    free-slot engine so a time offered to a lead is a time they can have.
  //
  //    This replaces "conflict iff the two share a therapy", which was never a
  //    capacity model — it behaved like one-of-each-therapy-at-a-time, right
  //    only for a clinic with exactly one of every machine. A therapy with no
  //    resource mapped still falls back to exactly that (see resourceRepo), so
  //    an unconfigured tenant is unaffected.
  const buffer = patternForTherapies(therapyIds, settings.bufferMinutes).gapMinutes;
  const gapOf = gapResolver(settings.bufferMinutes);
  const demandOf = demandResolver();
  const existing = db
    .select()
    .from(appointments)
    .where(eq(appointments.date, dateIso))
    .all();

  const kept = existing.filter(
    (a) => a.status !== "cancelled" && (excludeAppointmentId == null || a.id !== excludeAppointmentId),
  );

  const conflict = firstConflict({
    startMin,
    endMin,
    demand: demandForTherapies(therapyIds),
    bufferMinutes: buffer,
    limits: resourceLimits(),
    booked: kept.map((a) => ({
      startMin: hmToMin(a.startTime),
      endMin: hmToMin(a.endTime),
      demand: demandOf(a.therapyIds),
      gapAfterMinutes: gapOf(a.therapyIds),
    })),
  });
  if (conflict) return { ok: false, reason: conflictReason(conflict) };

  // 4. Staff on the rota. Only when the business uses the rota (setting
  //    staff_rota_on); off, `staffCoverFor` says "off" and this is skipped,
  //    so every other business books exactly as before. The arithmetic is
  //    @/lib/scheduling/staffDemand, shared with the free-slot engine.
  const cover = staffCoverFor(dateIso);
  if (cover.mode !== "off") {
    const staffingOfAppt = staffingResolver();
    const short = firstStaffShortfall({
      startMin,
      endMin,
      staffing: staffingForTherapies(therapyIds),
      cover,
      booked: kept.map((a) => ({
        startMin: hmToMin(a.startTime),
        endMin: hmToMin(a.endTime),
        ...staffingOfAppt(a.therapyIds),
      })),
    });
    if (short) return { ok: false, reason: staffShortfallReason(short) };
  }

  if (opts.override) return { ok: true };

  // 5. Closing rule: the turnaround after the session ends by closing too.
  if (endsTooCloseToClosing(startMin, durationMinutes, buffer, closeMin)) {
    return {
      ok: false,
      reason: `Finishes too close to closing: it needs ${buffer} minutes' turnaround before ${oh.close ?? "23:59"}.`,
      code: "near_closing",
      canOverride: true,
    };
  }

  // 6. Daily treatment limits, counted over the day's bookings (cancelled
  //    ones left out). The booking being moved does not count against itself.
  const limited = dayLimitRefusal(dateIso, dow, therapyIds, existing, excludeAppointmentId, opts.dayLimits ?? listDayLimits());
  if (limited) return { ok: false, reason: limited, code: "day_limit", canOverride: true };

  return { ok: true };
}

/**
 * Returns the appointment-friendly working window for a given date based on
 * settings. Used by the calendar header to know how many rows to render.
 */
export function dayWindow(dateIso: string): {
  closed: boolean;
  open: string;
  close: string;
} {
  const dow = dayOfWeek(dateIso);
  const oh = getSettings().openingHours.find((o) => o.dow === dow);
  if (!oh || oh.closed) return { closed: true, open: "00:00", close: "00:00" };
  return { closed: false, open: oh.open ?? "08:00", close: oh.close ?? "20:00" };
}

/**
 * Calendar grid bounds = the union of every weekday's open/close pair, so all
 * days fit in the same vertical range.
 */
export function weekWindow(): { open: string; close: string } {
  const settings = getSettings();
  let min = 24 * 60;
  let max = 0;
  for (const oh of settings.openingHours) {
    if (oh.closed) continue;
    min = Math.min(min, hmToMin(oh.open ?? "08:00"));
    max = Math.max(max, hmToMin(oh.close ?? "20:00"));
  }
  if (max === 0) {
    min = 8 * 60;
    max = 20 * 60;
  }
  return { open: minToHm(min), close: minToHm(max) };
}
