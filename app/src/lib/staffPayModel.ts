/**
 * PURE payroll rules for the Staff page (lib/staff.ts loads the numbers).
 *
 * - Per session: classes they taught in the range x the rate.
 * - Per hour: hours x the rate. Hours are their rota shifts in the range when
 *   they have any there, otherwise the length of the classes they taught.
 * - Fixed: the rate is a monthly amount, prorated to the range. Each calendar
 *   month the range touches pays rate x (days of the range in that month /
 *   days in that month), so a whole month pays the rate once, two whole months
 *   pay it twice, and 1-15 June pays half.
 */

export type PayType = "per_session" | "per_hour" | "fixed";

const DAY = 86_400_000;

function utc(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/** A monthly amount prorated to the dates from..to (inclusive), in cents. 0 when to is before from. */
export function fixedPayForRange(monthlyCents: number, fromIso: string, toIso: string): number {
  const start = utc(fromIso);
  const end = utc(toIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || monthlyCents <= 0) return 0;
  let total = 0;
  let cursor = start;
  while (cursor <= end) {
    const d = new Date(cursor);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const monthEnd = Date.UTC(y, m, daysInMonth(y, m));
    const last = Math.min(end, monthEnd);
    const days = Math.round((last - cursor) / DAY) + 1;
    total += (monthlyCents * days) / daysInMonth(y, m);
    cursor = monthEnd + DAY;
  }
  return Math.round(total);
}

/** Gross pay in cents for one person over the range. */
export function grossPay(input: {
  payType: PayType;
  rateCents: number;
  sessions: number;
  hours: number;
  fromIso: string;
  toIso: string;
}): number {
  if (input.payType === "per_session") return input.sessions * input.rateCents;
  if (input.payType === "per_hour") return Math.round(input.hours * input.rateCents);
  return fixedPayForRange(input.rateCents, input.fromIso, input.toIso);
}
