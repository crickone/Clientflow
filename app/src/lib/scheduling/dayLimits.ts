/**
 * PURE daily treatment limits. No DB, no `server-only`.
 *
 * A limit caps how many bookings of a set of treatments a day takes: "no
 * more than 3 massages on Thursdays". Two kinds:
 *
 *   weekly    weekday set, date null: applies every such weekday
 *   one date  date set, weekday null: applies on that date only
 *
 * A one-date limit REPLACES a weekly limit on that date when it covers every
 * treatment of the weekly one (the same set, or more). So "24 Dec: no more
 * than 6 massages" lifts the Thursday cap of 3 for that day. A weekly limit
 * the date limit does not cover still applies.
 *
 * COUNTING. A booking counts towards a limit when it is not cancelled and
 * shares at least one treatment with the limit. A no-show counts: the time
 * was taken. A booking with two limited treatments counts once per limit.
 * The booking being moved (excludeId) never counts against itself.
 */

export interface DayLimit {
  id: number;
  /** 0 = Sunday .. 6 = Saturday, for a weekly limit; null for a one-date limit. */
  weekday: number | null;
  /** "YYYY-MM-DD" for a one-date limit; null for a weekly one. */
  date: string | null;
  therapyIds: number[];
  maxBookings: number;
}

/** One booking on the day, as much of it as counting needs. */
export interface DayBooking {
  id: number;
  therapyIds: number[];
  status: string;
}

export const MAX_BOOKINGS_CAP = 200;

/** Therapy ids from the stored JSON; anything unreadable is no ids. */
export function parseIds(json: string | null | undefined): number[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  } catch {
    return [];
  }
}

function intersects(a: number[], b: number[]): boolean {
  if (a.length === 0 || b.length === 0) return false;
  const set = new Set(a);
  return b.some((id) => set.has(id));
}

function covers(outer: number[], inner: number[]): boolean {
  const set = new Set(outer);
  return inner.length > 0 && inner.every((id) => set.has(id));
}

/** The limits in force on `date` (whose weekday is `weekday`): its one-date limits, then the weekly ones they leave in place. */
export function limitsForDay(all: DayLimit[], date: string, weekday: number): DayLimit[] {
  const onDate = all.filter((l) => l.date === date);
  const weekly = all.filter(
    (l) => l.date == null && l.weekday === weekday && !onDate.some((d) => covers(d.therapyIds, l.therapyIds)),
  );
  return [...onDate, ...weekly];
}

/** How many of the day's bookings count towards `limit`. */
export function countTowards(limit: DayLimit, bookings: DayBooking[], excludeId?: number): number {
  let n = 0;
  for (const b of bookings) {
    if (b.status === "cancelled") continue;
    if (excludeId != null && b.id === excludeId) continue;
    if (intersects(limit.therapyIds, b.therapyIds)) n++;
  }
  return n;
}

export interface FullLimit {
  limit: DayLimit;
  /** Bookings already counted, not including the new one. */
  count: number;
}

/**
 * The first limit a new booking of `therapyIds` would take past its maximum,
 * or null when it fits. `limits` are the ones in force that day (limitsForDay).
 */
export function firstFullLimit(input: {
  limits: readonly DayLimit[];
  bookings: DayBooking[];
  therapyIds: number[];
  excludeId?: number;
}): FullLimit | null {
  for (const limit of input.limits) {
    if (!intersects(limit.therapyIds, input.therapyIds)) continue;
    const count = countTowards(limit, input.bookings, input.excludeId);
    if (count + 1 > limit.maxBookings) return { limit, count };
  }
  return null;
}

/** Plain refusal for staff or Adonis to read. `names` are the limit's treatment names. */
export function dayLimitReason(full: FullLimit, names: string[]): string {
  const what = names.length > 0 ? names.join(", ") : "these treatments";
  const n = full.limit.maxBookings;
  return `Day limit reached: no more than ${n} ${n === 1 ? "booking" : "bookings"} of ${what} that day.`;
}

export const WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** "No more than 3 bookings of Deep tissue massage, Sports massage on Thursdays." `dayLabel` names a one-date limit's day. */
export function limitSentence(limit: Pick<DayLimit, "weekday" | "date" | "maxBookings">, names: string[], dayLabel?: string): string {
  const what = names.length > 0 ? names.join(", ") : "no treatments";
  const n = limit.maxBookings;
  const when = limit.weekday != null ? WEEKDAY_PLURAL[limit.weekday] ?? "" : dayLabel ?? limit.date ?? "";
  return `No more than ${n} ${n === 1 ? "booking" : "bookings"} of ${what} on ${when}.`;
}

/**
 * Validate a limit as sent by the settings form. It arrives from the
 * browser, so every field is checked for its type, not just its value.
 * Exactly one of weekday (a whole number 0-6) or date (a real calendar
 * date); a list of treatment ids, at least one; a whole number of bookings
 * from 0. Whether the ids are real treatments is the caller's check.
 */
export function parseDayLimit(raw: unknown):
  | { ok: true; value: Omit<DayLimit, "id"> }
  | { ok: false; error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  const weekday = r.weekday == null ? null : r.weekday;
  const date = r.date == null || r.date === "" ? null : r.date;
  if ((weekday == null) === (date == null)) return { ok: false, error: "Pick a weekday or a date." };
  if (weekday != null && !(typeof weekday === "number" && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6)) {
    return { ok: false, error: "Pick a weekday." };
  }
  if (date != null && !(typeof date === "string" && isCalendarDate(date))) {
    return { ok: false, error: "Pick a real date." };
  }

  const ids = r.therapyIds;
  if (!Array.isArray(ids) || ids.some((n) => !(typeof n === "number" && Number.isInteger(n) && n > 0))) {
    return { ok: false, error: "Pick treatments from the list." };
  }
  const therapyIds = [...new Set(ids as number[])];
  if (therapyIds.length === 0) return { ok: false, error: "Pick at least one treatment." };

  const max = r.maxBookings;
  if (!(typeof max === "number" && Number.isInteger(max) && max >= 0 && max <= MAX_BOOKINGS_CAP)) {
    return { ok: false, error: `Bookings: a whole number from 0 to ${MAX_BOOKINGS_CAP}.` };
  }
  return { ok: true, value: { weekday: weekday as number | null, date: date as string | null, therapyIds, maxBookings: max } };
}

/** "YYYY-MM-DD" naming a day that exists (no 2030-02-30). */
export function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
