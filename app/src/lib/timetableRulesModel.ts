// Pure gym class booking and cancellation rules (no db, safe in tests and on the client).

import type { PriorityBookingUnit } from "@/lib/membershipsModel";
import { dublinToMs } from "@/lib/remindersModel";

export const GYM_BOOKING_RULES_KEY = "gym_booking_rules";

export interface GymBookingRules {
  bookingWindowEnabled: boolean;
  bookingWindowDays: number;
  bookingCutoffEnabled: boolean;
  defaultBookingCutoffMinutes: number;
  cancelCutoffEnabled: boolean;
  defaultCancelCutoffMinutes: number;
  noShowFeeCents: number;
}

export const DEFAULT_GYM_BOOKING_RULES: GymBookingRules = {
  bookingWindowEnabled: true,
  bookingWindowDays: 30,
  bookingCutoffEnabled: true,
  defaultBookingCutoffMinutes: 120,
  cancelCutoffEnabled: true,
  defaultCancelCutoffMinutes: 60,
  noShowFeeCents: 0,
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function readBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizeGymBookingRules(
  input: Partial<Record<keyof GymBookingRules, unknown>> | null | undefined,
): GymBookingRules {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ...DEFAULT_GYM_BOOKING_RULES };
  }
  return {
    bookingWindowEnabled: readBool(input.bookingWindowEnabled, DEFAULT_GYM_BOOKING_RULES.bookingWindowEnabled),
    bookingWindowDays: clampInt(input.bookingWindowDays, 1, 365, DEFAULT_GYM_BOOKING_RULES.bookingWindowDays),
    bookingCutoffEnabled: readBool(input.bookingCutoffEnabled, DEFAULT_GYM_BOOKING_RULES.bookingCutoffEnabled),
    defaultBookingCutoffMinutes: clampInt(
      input.defaultBookingCutoffMinutes,
      0,
      2880,
      DEFAULT_GYM_BOOKING_RULES.defaultBookingCutoffMinutes,
    ),
    cancelCutoffEnabled: readBool(input.cancelCutoffEnabled, DEFAULT_GYM_BOOKING_RULES.cancelCutoffEnabled),
    defaultCancelCutoffMinutes: clampInt(
      input.defaultCancelCutoffMinutes,
      0,
      2880,
      DEFAULT_GYM_BOOKING_RULES.defaultCancelCutoffMinutes,
    ),
    noShowFeeCents: clampInt(input.noShowFeeCents, 0, 50000, DEFAULT_GYM_BOOKING_RULES.noShowFeeCents),
  };
}

export function parseGymBookingRules(raw: string | null | undefined): GymBookingRules {
  if (!raw || typeof raw !== "string") return { ...DEFAULT_GYM_BOOKING_RULES };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ...DEFAULT_GYM_BOOKING_RULES };
    }
    return normalizeGymBookingRules(parsed as Partial<Record<keyof GymBookingRules, unknown>>);
  } catch {
    return { ...DEFAULT_GYM_BOOKING_RULES };
  }
}

export function priorityLeadMinutes(count: number, unit: PriorityBookingUnit): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const n = Math.floor(count);
  switch (unit) {
    case "minute":
      return n;
    case "hour":
      return n * 60;
    case "day":
      return n * 24 * 60;
    case "week":
      return n * 7 * 24 * 60;
  }
}

export function formatCutoffDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m === 0) return "0 minutes";
  if (m < 60) return m === 1 ? "1 minute" : `${m} minutes`;
  const hours = Math.floor(m / 60);
  const rem = m % 60;
  const hourPart = hours === 1 ? "1 hour" : `${hours} hours`;
  if (rem === 0) return hourPart;
  const minPart = rem === 1 ? "1 minute" : `${rem} minutes`;
  return `${hourPart} ${minPart}`;
}

function formatBookingWindowMessage(maxLeadMinutes: number): string {
  const dayMinutes = 24 * 60;
  if (maxLeadMinutes % dayMinutes === 0) {
    const days = maxLeadMinutes / dayMinutes;
    return `Bookings open ${days} ${days === 1 ? "day" : "days"} in advance.`;
  }
  const days = Math.floor(maxLeadMinutes / dayMinutes);
  const rem = maxLeadMinutes % dayMinutes;
  if (days === 0) {
    return `Bookings open ${formatCutoffDuration(rem)} in advance.`;
  }
  return `Bookings open ${days} ${days === 1 ? "day" : "days"} and ${formatCutoffDuration(rem)} in advance.`;
}

export type BookingWindowCheckResult =
  | { ok: true }
  | { ok: false; code: "past" | "too_early" | "cutoff_passed"; error: string };

export function checkBookingWindowAndCutoff(opts: {
  sessionDate: string;
  sessionStartTime: string;
  nowMs: number;
  rules: GymBookingRules;
  classBookingCutoffMinutes?: number | null;
  priorityExtraMinutes?: number;
}): BookingWindowCheckResult {
  const sessionStartMs = dublinToMs(opts.sessionDate, opts.sessionStartTime);
  const leadMs = sessionStartMs - opts.nowMs;

  if (leadMs <= 0) {
    return { ok: false, code: "past", error: "This class has already started." };
  }

  if (opts.rules.bookingWindowEnabled) {
    const extraMinutes = Math.max(0, opts.priorityExtraMinutes ?? 0);
    const maxLeadMinutes = opts.rules.bookingWindowDays * 24 * 60 + extraMinutes;
    if (leadMs > maxLeadMinutes * 60_000) {
      return {
        ok: false,
        code: "too_early",
        error: formatBookingWindowMessage(maxLeadMinutes),
      };
    }
  }

  const effectiveCutoff =
    opts.classBookingCutoffMinutes ??
    (opts.rules.bookingCutoffEnabled ? opts.rules.defaultBookingCutoffMinutes : 0);

  if (effectiveCutoff > 0 && leadMs < effectiveCutoff * 60_000) {
    return {
      ok: false,
      code: "cutoff_passed",
      error: `Booking closes ${formatCutoffDuration(effectiveCutoff)} before class starts.`,
    };
  }

  return { ok: true };
}

export type CancelCutoffCheckResult =
  | { ok: true; withinRefundWindow: boolean }
  | { ok: false; code: "past" | "cancel_cutoff_passed"; error: string };

export function checkCancelCutoff(opts: {
  sessionDate: string;
  sessionStartTime: string;
  nowMs: number;
  rules: GymBookingRules;
  classCancelCutoffMinutes?: number | null;
}): CancelCutoffCheckResult {
  const sessionStartMs = dublinToMs(opts.sessionDate, opts.sessionStartTime);
  const leadMs = sessionStartMs - opts.nowMs;

  if (leadMs <= 0) {
    return { ok: false, code: "past", error: "This class has already started." };
  }

  const effectiveCutoff =
    opts.classCancelCutoffMinutes ??
    (opts.rules.cancelCutoffEnabled ? opts.rules.defaultCancelCutoffMinutes : 0);

  if (effectiveCutoff > 0 && leadMs < effectiveCutoff * 60_000) {
    return {
      ok: false,
      code: "cancel_cutoff_passed",
      error: `Cancellations close ${formatCutoffDuration(effectiveCutoff)} before class starts. Contact the gym if you cannot make it.`,
    };
  }

  return { ok: true, withinRefundWindow: true };
}
