import "server-only";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { dayLimits, therapies } from "@/lib/db/schema";
import { parseDayLimit, parseIds, type DayLimit } from "./dayLimits";

/**
 * Loading side of ./dayLimits: the day_limits rows and the settings form's
 * save. The rules are pure, in ./dayLimits; a booking meets them through the
 * Booking rules (./bookingRules).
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

/**
 * The settings form's save: validates the payload (parseDayLimit), checks
 * every treatment id is a real treatment and an edited limit still exists,
 * then saves. Never throws: a plain error comes back instead.
 */
export function saveDayLimitFromForm(raw: unknown): { ok: true; id: number } | { ok: false; error: string } {
  try {
    const parsed = parseDayLimit(raw);
    if (!parsed.ok) return parsed;
    const ids = parsed.value.therapyIds;
    const known = new Set(
      db.select({ id: therapies.id }).from(therapies).where(inArray(therapies.id, ids)).all().map((r) => r.id),
    );
    if (ids.some((id) => !known.has(id))) return { ok: false, error: "Pick treatments from the list." };

    const rawId = (raw as { id?: unknown }).id;
    const id = typeof rawId === "number" && Number.isInteger(rawId) && rawId > 0 ? rawId : null;
    if (id != null && !db.select({ id: dayLimits.id }).from(dayLimits).where(eq(dayLimits.id, id)).get()) {
      return { ok: false, error: "That limit no longer exists. Reload the page." };
    }
    return { ok: true, id: saveDayLimit(id, parsed.value) };
  } catch (err) {
    console.error("[day-limits] save failed:", err);
    return { ok: false, error: "Could not save the limit." };
  }
}

export function deleteDayLimit(id: number): void {
  db.delete(dayLimits).where(eq(dayLimits.id, id)).run();
}
