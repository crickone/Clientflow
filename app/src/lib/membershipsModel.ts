// Pure date rules for memberships and packages (no db, safe in tests and on the client).

export type Interval = "day" | "week" | "month" | "year";
export type PriorityBookingUnit = "minute" | "hour" | "day" | "week";
export type ProductVisibility = "public" | "all" | "private";

export const FITNESS_CATEGORIES = [
  "Gym",
  "Mixed",
  "Strength and Conditioning",
  "Functional Training",
  "Circuit Training",
  "Personal Training",
  "Pilates",
  "Yoga",
  "HIIT / Boot Camp",
  "Mobility",
  "Rehab Training",
  "Physiotherapy",
  "Massage",
  "Sauna",
  "Boxing",
  "Cardio",
  "Athletic Performance",
  "HYROX",
  "CrossFit",
  "Powerlifting",
  "Olympic Lifting",
  "Senior Fitness",
  "Pre/Post-Natal Fitness",
  "Nutritionist",
  "Spin",
  "Core",
  "Bodyweight Training",
  "Kettlebell",
  "Endurance Training",
  "Recovery",
] as const;

const pad = (n: number) => String(n).padStart(2, "0");
function toIso(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Add days, weeks, months or years. A month end stays in its month: 31 Jan + 1 month = 28 Feb. */
export function addInterval(iso: string, interval: Interval, count: number) {
  const d = new Date(`${iso}T00:00:00`);
  if (interval === "day") {
    d.setDate(d.getDate() + count);
    return toIso(d);
  }
  if (interval === "week") {
    d.setDate(d.getDate() + 7 * count);
    return toIso(d);
  }
  const months = interval === "month" ? count : 12 * count;
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return toIso(d);
}

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toIso(d);
}

/** The billing date k cycles after the start (k >= 0), always counted from the start so month ends do not drift. */
function billingDateAt(startDate: string, interval: Interval, count: number, k: number) {
  return addInterval(startDate, interval, Math.max(1, count) * k);
}

/** How many cycles after the start the first billing date on or after `onOrAfter` is (at least 1). */
function cyclesUntil(startDate: string, interval: Interval, count: number, onOrAfter: string) {
  let k = 1;
  while (k < 100_000 && billingDateAt(startDate, interval, count, k) < onOrAfter) k++;
  return k;
}

/**
 * The next billing date of a membership: the first date on or after `today`
 * that is a whole number of billing cycles (one or more) after the start.
 * Computed on read; the stored next_billing_date is set once and never rolled.
 */
export function currentBillingDate(startDate: string, interval: Interval, count: number, today: string): string {
  return billingDateAt(startDate, interval, count, cyclesUntil(startDate, interval, count, today));
}

/**
 * The billing period that holds `today`: [start, end), where end is the first
 * billing date after today. On a billing day the new period has begun.
 * Before the membership starts, it is the first period.
 */
export function billingPeriod(
  startDate: string,
  interval: Interval,
  count: number,
  today: string,
): { start: string; end: string } {
  const k = cyclesUntil(startDate, interval, count, addDays(today, 1));
  return { start: billingDateAt(startDate, interval, count, k - 1), end: billingDateAt(startDate, interval, count, k) };
}

/**
 * The usage allowance period holding `today`: [start, end), used when a plan
 * resets session credits on its own cadence rather than the billing cycle.
 */
export function usagePeriod(
  startDate: string,
  interval: Interval,
  count: number,
  today: string,
): { start: string; end: string } {
  return billingPeriod(startDate, interval, count, today);
}

/**
 * The active billing/usage period holding `today`, honoring a shifted stored
 * `nextBillingDate` (e.g. after a freeze/pause or LegitFit migration) while
 * keeping standard unshifted rows anchored to `startDate` so month-ends do not
 * drift.
 */
export function anchoredUsagePeriod(
  startDate: string,
  nextBillingDate: string | null | undefined,
  interval: Interval,
  count: number,
  today: string,
): { start: string; end: string } {
  const step = Math.max(1, count);
  const defaultFirstBill = addInterval(startDate, interval, step);
  const shifted = Boolean(nextBillingDate && nextBillingDate !== defaultFirstBill);
  if (!shifted || !nextBillingDate || today < startDate) {
    return billingPeriod(startDate, interval, step, today);
  }
  if (today < nextBillingDate) {
    const prev = addInterval(nextBillingDate, interval, -step);
    if (today >= prev) {
      return { start: prev < startDate ? startDate : prev, end: nextBillingDate };
    }
    // Scheduled future-starting plan (e.g. startDate === nextBillingDate > today).
    return billingPeriod(startDate, interval, step, today);
  }
  return billingPeriod(nextBillingDate, interval, step, today);
}

export interface BillingCycle {
  billingInterval: Interval;
  billingCount: number;
}

/**
 * A membership's billing cycle: the row's own snapshot when set (written on
 * sign-up, and on existing holders when the plan's cycle is edited), else the
 * plan's. Null when neither is known.
 */
export function membershipCycle(
  row: { billingInterval?: Interval | null; billingCount?: number | null },
  plan: { billingInterval: Interval | null; billingCount: number | null } | null | undefined,
): BillingCycle | null {
  if (row.billingInterval && row.billingCount) {
    return { billingInterval: row.billingInterval, billingCount: row.billingCount };
  }
  if (plan?.billingInterval) {
    return { billingInterval: plan.billingInterval, billingCount: plan.billingCount ?? 1 };
  }
  return null;
}

/**
 * The next billing date to show for a membership row:
 *  - Frozen memberships return their stored resume billing date;
 *  - Ending, expired, and cancelled memberships will not rebill and return null;
 *  - Active memberships with a stored future/today `nextBillingDate` honor that
 *    authoritative date directly (preserving migrated/freeze-shifted anchors and
 *    Stripe period ends); once passed, they roll forward by their cycle (from a
 *    shifted anchor if modified, else from `startDate` so month-ends never drift).
 */
export function nextBillingFor(
  row: {
    status: string;
    startDate: string;
    nextBillingDate: string | null;
    billingInterval?: Interval | null;
    billingCount?: number | null;
  },
  plan: { billingInterval: Interval | null; billingCount: number | null } | null | undefined,
  today: string,
): string | null {
  if (row.status === "frozen") return row.nextBillingDate;
  if (row.status !== "active") return null;
  if (row.nextBillingDate && row.nextBillingDate >= today) return row.nextBillingDate;
  const cycle = membershipCycle(row, plan);
  if (!cycle) return row.nextBillingDate;
  const defaultFirstBill = addInterval(row.startDate, cycle.billingInterval, Math.max(1, cycle.billingCount));
  const anchor =
    row.nextBillingDate && row.nextBillingDate !== defaultFirstBill
      ? row.nextBillingDate
      : row.startDate;
  return currentBillingDate(anchor, cycle.billingInterval, cycle.billingCount, today);
}
