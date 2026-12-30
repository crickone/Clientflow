import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { therapies } from "@/lib/db/schema";
import { getTenantRegion } from "@/lib/locale/regionStore";
import { offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { hmToMin, minToHm } from "@/lib/scheduling/clock";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_TIME_RE = /^\d{2}:\d{2}$/;

/** Maximum days ahead a member or public visitor can self-book. */
export const MAX_SELF_BOOK_DAYS = 60;

/** Minimum lead-time buffer (in minutes) before a same-day self-booked start time. */
const SAME_DAY_LEAD_MINUTES = 15;

export function localNow(
  timeZone: string = getTenantRegion().timeZone,
  nowMs: number = Date.now(),
): { dateIso: string; minutesNow: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const dateIso = `${pick("year")}-${pick("month")}-${pick("day")}`;
  const hour = Number(pick("hour")) % 24;
  const minute = Number(pick("minute"));
  return { dateIso, minutesNow: hour * 60 + minute };
}

/** Backwards-compatible alias resolving current date/time in `timeZone` (defaults to the active tenant's timezone). */
export function dublinNow(timeZone: string = getTenantRegion().timeZone): { dateIso: string; minutesNow: number } {
  return localNow(timeZone);
}

function addIsoDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function validateSelfBookDate(
  date: string,
  timeZone: string = getTenantRegion().timeZone,
): { ok: true } | { ok: false; error: string } {
  if (!ISO_DATE_RE.test(date)) {
    return { ok: false, error: "Choose a valid date (YYYY-MM-DD)." };
  }
  const { dateIso: today } = localNow(timeZone);
  if (date < today) {
    return { ok: false, error: "Choose today or a future date." };
  }
  if (date > addIsoDays(today, MAX_SELF_BOOK_DAYS)) {
    return { ok: false, error: `Bookings can be made up to ${MAX_SELF_BOOK_DAYS} days ahead.` };
  }
  return { ok: true };
}

export function validateSelfBookTime(
  date: string,
  startTime: string,
  timeZone: string = getTenantRegion().timeZone,
): { ok: true } | { ok: false; error: string } {
  if (!HM_TIME_RE.test(startTime)) {
    return { ok: false, error: "Choose a valid time slot." };
  }
  const { dateIso: today, minutesNow } = localNow(timeZone);
  if (date === today && hmToMin(startTime) < minutesNow + SAME_DAY_LEAD_MINUTES) {
    return { ok: false, error: "That time has already passed. Pick a later slot." };
  }
  return { ok: true };
}

export interface SelfBookTherapy {
  id: number;
  name: string;
  durationMinutes: number;
  priceEur: number;
  description: string | null;
}

export function findActiveTherapy(therapyId: number): SelfBookTherapy | null {
  if (!Number.isInteger(therapyId) || therapyId <= 0) return null;
  const row = db
    .select({
      id: therapies.id,
      name: therapies.name,
      defaultDurationMinutes: therapies.defaultDurationMinutes,
      defaultPriceEur: therapies.defaultPriceEur,
      description: therapies.description,
    })
    .from(therapies)
    .where(and(eq(therapies.id, therapyId), eq(therapies.isActive, true)))
    .get();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    durationMinutes: row.defaultDurationMinutes,
    priceEur: row.defaultPriceEur,
    description: row.description,
  };
}

/**
 * Compute strictly available (non-override, future) start times for one active
 * therapy on one date, using the exact same Booking Rules engine as staff and Voice AI.
 */
export function computeSelfBookSlots(
  date: string,
  therapy: SelfBookTherapy,
  timeZone: string = getTenantRegion().timeZone,
): {
  date: string;
  closed: boolean;
  open: string;
  close: string;
  slots: string[];
} {
  const plan = dayPlan(date);
  const day = offer(plan, {
    therapyIds: [therapy.id],
    durationMinutes: therapy.durationMinutes,
  });

  const { dateIso: today, minutesNow } = localNow(timeZone);
  const minStart = date === today ? minutesNow + SAME_DAY_LEAD_MINUTES : -1;

  const slots = day.times
    .filter((t) => t.free && hmToMin(t.time) >= minStart)
    .map((t) => t.time);

  return {
    date,
    closed: day.closed,
    open: plan.hours ? minToHm(plan.hours.openMin) : "00:00",
    close: plan.hours ? minToHm(plan.hours.closeMin) : "00:00",
    slots,
  };
}
