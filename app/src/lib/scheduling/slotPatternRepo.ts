import "server-only";
import { inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { therapies } from "@/lib/db/schema";
import { getSettings } from "@/lib/settings";
import { gapForTreatments, gridForTreatments, type SlotGrid, type TherapyPattern } from "./slotPattern";

/**
 * Loading side of ./slotPattern: each treatment's start grid and gap, read
 * from the therapies row, with the business buffer (settings.buffer_minutes)
 * as the fallback gap. The rules themselves are pure, in ./slotPattern.
 */

function patternRows(ids: number[]): Map<number, TherapyPattern> {
  if (ids.length === 0) return new Map();
  const rows = db
    .select({
      id: therapies.id,
      slotIntervalMinutes: therapies.slotIntervalMinutes,
      slotOffsetMinutes: therapies.slotOffsetMinutes,
      bufferMinutes: therapies.bufferMinutes,
    })
    .from(therapies)
    .where(inArray(therapies.id, ids))
    .all();
  return new Map(rows.map((r) => [r.id, r]));
}

/** In the booking's own order; an id with no row (deleted treatment) is left out. */
function orderedRows(ids: number[]): TherapyPattern[] {
  const rows = patternRows(ids);
  return ids.map((id) => rows.get(id)).filter((r): r is TherapyPattern => r != null);
}

export interface BookingPattern {
  /** The first treatment's start grid, or null: the caller's ordinary grid. */
  grid: SlotGrid | null;
  /** Minutes the booking keeps its resources after it ends. */
  gapMinutes: number;
}

/** The pattern a booking of these treatments follows. */
export function patternForTherapies(therapyIds: number[], businessBufferMinutes = getSettings().bufferMinutes): BookingPattern {
  const rows = orderedRows(therapyIds);
  return { grid: gridForTreatments(rows), gapMinutes: gapForTreatments(rows, businessBufferMinutes) };
}

/**
 * The gap of many existing appointments, keyed by the therapy_ids JSON they
 * carry (combinations repeat, so each is resolved once).
 */
export function gapResolver(businessBufferMinutes = getSettings().bufferMinutes): (therapyIdsJson: string | null) => number {
  const cache = new Map<string, number>();
  return (json) => {
    const key = json || "[]";
    const hit = cache.get(key);
    if (hit != null) return hit;
    let ids: number[] = [];
    try {
      const parsed = JSON.parse(key);
      if (Array.isArray(parsed)) ids = parsed.map(Number).filter((n) => Number.isFinite(n));
    } catch {
      ids = [];
    }
    const gap = gapForTreatments(orderedRows(ids), businessBufferMinutes);
    cache.set(key, gap);
    return gap;
  };
}
