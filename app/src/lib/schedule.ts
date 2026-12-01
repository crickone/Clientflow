import "server-only";
import { db } from "./db";
import { blockOuts, type BlockOut } from "./db/schema";
import { getSettings } from "./settings";
import { check } from "./scheduling/bookingRules";
import { dayPlan } from "./scheduling/bookingRulesRepo";
import { dayOfWeek, hmToMin, minToHm } from "./scheduling/clock";

export function listBlockOuts(): BlockOut[] {
  return db.select().from(blockOuts).all();
}

export interface OverlapCheckResult {
  ok: boolean;
  reason?: string;
  /**
   * Set on a refusal staff may override ("Book anyway"): a full daily limit
   * ("day_limit"), a turnaround that runs past closing ("near_closing") or
   * into a block-out ("turnaround_into_blockout"). Absent on every other
   * refusal. Adonis never overrides.
   */
  code?: "day_limit" | "near_closing" | "turnaround_into_blockout";
  canOverride?: true;
}

/**
 * Is this hand-typed time allowed? A thin call-through to the Booking rules
 * (@/lib/scheduling/bookingRules `check` on that day's plan), kept for the
 * older call shape. New code calls `check(dayPlan(date), ...)` directly.
 *
 * Staff typing a time are not held to the treatment's start grid, so this
 * never enforces it. `override` is the booking screen's "Book anyway": it
 * skips the closing rule and the daily limits, never a clash.
 */
export function checkBookingSlot(
  dateIso: string,
  startTime: string,
  durationMinutes: number,
  therapyIds: number[] = [],
  excludeAppointmentId?: number,
  opts: { override?: boolean } = {},
): OverlapCheckResult {
  const verdict = check(dayPlan(dateIso), { start: startTime, durationMinutes, therapyIds, excludeAppointmentId, override: opts.override });
  if (verdict.ok) return { ok: true };
  if (verdict.canOverride && (verdict.code === "day_limit" || verdict.code === "near_closing" || verdict.code === "turnaround_into_blockout")) {
    return { ok: false, reason: verdict.reason, code: verdict.code, canOverride: true };
  }
  return { ok: false, reason: verdict.reason };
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
