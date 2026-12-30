/**
 * Money taken, by day, for Reports and Money received. Days default to Irish
 * calendar days (Europe/Dublin) and accept any tenant IANA timezone (so a
 * payment at 00:30 local time counts on that local calendar day, not the
 * previous day in UTC). Pure, so the bucketing can be tested.
 */

import { DEFAULT_REGION, localDateIso } from "@/lib/locale/region";

export function localDay(ms: number, timeZone: string = DEFAULT_REGION.timeZone): string {
  return localDateIso(ms, timeZone);
}

export function dublinDay(ms: number): string {
  return localDay(ms, DEFAULT_REGION.timeZone);
}

/** Sum amounts into each local day from `start` to `end` (ISO dates, inclusive), zero-filled. */
export function bucketByDay(
  rows: { at: number; amount: number }[],
  start: string,
  end: string,
  timeZone: string = DEFAULT_REGION.timeZone,
): { day: string; total: number }[] {
  const totals = new Map<string, number>();
  for (const r of rows) {
    const d = localDay(r.at, timeZone);
    if (d < start || d > end) continue;
    totals.set(d, (totals.get(d) ?? 0) + r.amount);
  }
  const out: { day: string; total: number }[] = [];
  const cur = new Date(`${start}T12:00:00Z`);
  const last = new Date(`${end}T12:00:00Z`);
  while (cur.getTime() <= last.getTime()) {
    const key = cur.toISOString().slice(0, 10);
    out.push({ day: key, total: Math.round((totals.get(key) ?? 0) * 100) / 100 });
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** Millisecond bounds wide enough to cover every local day (UTC-12..UTC+14) in [start, end]; bucketByDay trims the edges. */
export function rangeBoundsMs(start: string, end: string): { from: number; to: number } {
  const DAY = 86_400_000;
  return { from: Date.parse(`${start}T00:00:00Z`) - DAY, to: Date.parse(`${end}T23:59:59Z`) + DAY };
}
