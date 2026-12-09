import "server-only";
import { and, eq, gte, lte, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import { appointments, blockOuts, resources, therapies, therapyResources, type BlockOut } from "@/lib/db/schema";
import { getSettings } from "@/lib/settings";
// Imported by its @/ path so a test can count the loads (dayLimitsTenant.test.ts).
import { listDayLimits } from "@/lib/scheduling/dayLimitRepo";

import type { DayPlan, PlanTreatment } from "./bookingRules";
import { parseBlockTherapyIds } from "./blockOutsModel";
import { dayOfWeek, hmToMin } from "./clock";
import { limitsForDay } from "./dayLimits";
import { staffCoverResolver } from "./rotaRepo";

/**
 * Loading side of the Booking rules (./bookingRules): the day plan `offer`
 * and `check` read. Everything is read ONCE per call, however many days and
 * however many candidate times the caller then asks about: the opening hours
 * and buffer, the block-outs, the day's bookings (cancelled ones left out),
 * every treatment with its start pattern, gap, staffing and resources, the
 * active resources, the rota and the daily limits.
 *
 * Every plan comes back frozen (deeply: its objects and arrays, and the
 * treatments and resources in its two shared maps). The rules cache what
 * they work out per plan, so a plan never changes once built.
 *
 * Runs on the ambient tenant db (inside a request, or runWithTenant).
 */

/** One plan per date, in the order given, from a single load. */
export function dayPlans(dates: string[]): DayPlan[] {
  if (dates.length === 0) return [];
  const sorted = [...dates].sort();
  const { openingHours, bufferMinutes } = getSettings();

  const booked = db
    .select({
      id: appointments.id,
      date: appointments.date,
      startTime: appointments.startTime,
      endTime: appointments.endTime,
      therapyIds: appointments.therapyIds,
    })
    .from(appointments)
    .where(and(gte(appointments.date, sorted[0]), lte(appointments.date, sorted[sorted.length - 1]), ne(appointments.status, "cancelled")))
    .all();
  const allBlocks = db.select().from(blockOuts).all();
  const allLimits = listDayLimits();
  const treatments = loadTreatments();
  for (const t of treatments.values()) deepFreeze(t);
  const limits = new Map(
    db
      .select({ id: resources.id, name: resources.name, concurrency: resources.concurrency })
      .from(resources)
      .where(eq(resources.isActive, true))
      .all()
      .map((r) => [r.id, r]),
  );
  for (const r of limits.values()) deepFreeze(r);
  const coverOf = staffCoverResolver();

  return dates.map((date): DayPlan => {
    const dow = dayOfWeek(date);
    const oh = openingHours.find((o) => o.dow === dow);
    const open = oh && !oh.closed;
    return deepFreeze({
      date,
      hours: open ? { open: oh.open, close: oh.close, openMin: hmToMin(oh.open ?? "00:00"), closeMin: hmToMin(oh.close ?? "23:59") } : null,
      blockOuts: allBlocks
        .filter((b) => blockOutOn(b, date, dow))
        .map((b) => ({
          startTime: b.startTime,
          endTime: b.endTime,
          reason: b.reason,
          therapyIds: parseBlockTherapyIds(b.therapyIds),
        })),
      bookings: booked
        .filter((a) => a.date === date)
        .map((a) => ({ id: a.id, startMin: hmToMin(a.startTime), endMin: hmToMin(a.endTime), therapyIds: parseIds(a.therapyIds) })),
      businessGapMinutes: bufferMinutes,
      treatments,
      resources: limits,
      cover: open ? coverOf(date) : { mode: "off" },
      dayLimits: limitsForDay(allLimits, date, dow),
    });
  });
}

/**
 * Freeze an object and everything it holds. A Map's entries cannot be frozen
 * in place, so a Map is left as it is (the plan types it ReadonlyMap) and its
 * values are frozen separately above.
 */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || value instanceof Map || Object.isFrozen(value)) return value;
  for (const v of Object.values(value)) deepFreeze(v);
  return Object.freeze(value);
}

/** The plan for one day. */
export function dayPlan(date: string): DayPlan {
  return dayPlans([date])[0];
}

/** The block-outs that fall on a date (the new-booking screen greys out a day they cover). */
export function blockOutsForDate(dateIso: string): BlockOut[] {
  const dow = dayOfWeek(dateIso);
  return db.select().from(blockOuts).all().filter((b) => blockOutOn(b, dateIso, dow));
}

/**
 * Does a block-out fall on this date (whose weekday is `dow`)?
 *  - one_off: date <= dateIso <= endDate (just the date when endDate is null)
 *  - recurring: its weekday list (days_of_week, else the single day_of_week)
 */
function blockOutOn(b: BlockOut, dateIso: string, dow: number): boolean {
  if (b.type === "one_off") {
    const start = b.date ?? "";
    const end = b.endDate ?? b.date ?? "";
    return start <= dateIso && dateIso <= end;
  }
  if (b.daysOfWeek) {
    return b.daysOfWeek
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      .includes(dow);
  }
  return b.dayOfWeek != null && b.dayOfWeek === dow;
}

/** Every treatment (active or not: an old booking can still carry one), with the resources it uses. */
function loadTreatments(): Map<number, PlanTreatment> {
  const uses = new Map<number, { resourceId: number; units: number }[]>();
  for (const r of db
    .select({ therapyId: therapyResources.therapyId, resourceId: therapyResources.resourceId, units: therapyResources.units })
    .from(therapyResources)
    .all()) {
    const list = uses.get(r.therapyId);
    if (list) list.push({ resourceId: r.resourceId, units: r.units });
    else uses.set(r.therapyId, [{ resourceId: r.resourceId, units: r.units }]);
  }
  const rows = db
    .select({
      id: therapies.id,
      name: therapies.name,
      staffing: therapies.staffing,
      slotIntervalMinutes: therapies.slotIntervalMinutes,
      slotOffsetMinutes: therapies.slotOffsetMinutes,
      bufferMinutes: therapies.bufferMinutes,
    })
    .from(therapies)
    .all();
  return new Map(rows.map((t) => [t.id, { ...t, uses: uses.get(t.id) ?? [] }]));
}

/** A booking's stored therapy_ids JSON; anything unreadable is no treatments. */
function parseIds(json: string | null): number[] {
  try {
    const parsed = JSON.parse(json || "[]");
    return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}
