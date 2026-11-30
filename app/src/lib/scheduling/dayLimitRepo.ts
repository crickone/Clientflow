import "server-only";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { dayLimits, therapies } from "@/lib/db/schema";
import {
  dayLimitReason,
  firstFullLimit,
  limitsForDay,
  parseIds,
  type DayBooking,
  type DayLimit,
} from "./dayLimits";

/**
 * Loading side of ./dayLimits: the day_limits rows, and the refusal a
 * booking gets when a limit is full. The rules are pure, in ./dayLimits.
 */

export function listDayLimits(): DayLimit[] {
  return db
    .select()
    .from(dayLimits)
    .all()
    .map((r) => ({ id: r.id, weekday: r.weekday, date: r.date, therapyIds: parseIds(r.therapyIdsJson), maxBookings: r.maxBookings }));
}

export function saveDayLimit(id: number | null, value: Omit<DayLimit, "id">): number {
  const row = {
    weekday: value.weekday,
    date: value.date,
    therapyIdsJson: JSON.stringify(value.therapyIds),
    maxBookings: value.maxBookings,
  };
  if (id != null) {
    db.update(dayLimits).set(row).where(eq(dayLimits.id, id)).run();
    return id;
  }
  return db.insert(dayLimits).values(row).returning({ id: dayLimits.id }).all()[0].id;
}

export function deleteDayLimit(id: number): void {
  db.delete(dayLimits).where(eq(dayLimits.id, id)).run();
}

function therapyNames(ids: number[]): string[] {
  if (ids.length === 0) return [];
  const rows = db.select({ id: therapies.id, name: therapies.name }).from(therapies).where(inArray(therapies.id, ids)).all();
  const byId = new Map(rows.map((r) => [r.id, r.name]));
  return ids.map((id) => byId.get(id)).filter((n): n is string => Boolean(n));
}

/**
 * The refusal for a new booking of `therapyIds` on `date` when a daily limit
 * is full, else null. `bookings` are that day's appointments (any status);
 * the one being moved (excludeId) does not count against itself.
 */
export function dayLimitRefusal(
  date: string,
  weekday: number,
  therapyIds: number[],
  bookings: { id: number; therapyIds: string | null; status: string }[],
  excludeId?: number,
  all: DayLimit[] = listDayLimits(),
): string | null {
  const limits = limitsForDay(all, date, weekday);
  if (limits.length === 0) return null;
  const day: DayBooking[] = bookings.map((b) => ({ id: b.id, therapyIds: parseIds(b.therapyIds), status: b.status }));
  const full = firstFullLimit({ limits, bookings: day, therapyIds, excludeId });
  return full ? dayLimitReason(full, therapyNames(full.limit.therapyIds)) : null;
}
