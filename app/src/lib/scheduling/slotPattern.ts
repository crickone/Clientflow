/**
 * PURE per-treatment booking pattern: when a treatment may start, and how
 * long it keeps its room or machine after it ends. No DB, no `server-only`.
 *
 * THE GRID. A treatment with a start pattern starts on a clock-anchored
 * grid: a start (minutes from midnight) is on the grid when
 * `(start - offset) % interval == 0`. Infrared 20/10 gives 09:10, 09:30,
 * 09:50, 10:10 and, after a lunch block, 14:10, 14:30; HBOT 60/0 gives
 * 09:00, 10:00; PEMF 30/15 gives 09:15, 09:45. A treatment with no pattern
 * (null interval) uses the caller's ordinary grid, exactly as before.
 *
 * THE GAP. Each booking holds its resources from its start until its end
 * plus its own gap: the treatment's `buffer_minutes` when set, else the
 * business setting (settings.buffer_minutes). Two bookings clash when those
 * held spans overlap (see ./resourceDemand `firstConflict`). With every
 * treatment on the business default this is exactly the old rule (the same
 * buffer either side of every booking); a treatment set to 0 can run
 * back-to-back.
 *
 * SEVERAL TREATMENTS IN ONE BOOKING. The grid is the FIRST treatment's (the
 * one the booking screen lists first). The gap is the LARGEST of the
 * treatments' gaps, so a room is never handed back sooner than any of them
 * needs.
 */

export interface SlotGrid {
  intervalMinutes: number;
  offsetMinutes: number;
}

/** The columns a therapies row carries for this. Null = not set. */
export interface TherapyPattern {
  slotIntervalMinutes: number | null;
  slotOffsetMinutes: number | null;
  bufferMinutes: number | null;
}

export const INTERVAL_MIN = 5;
export const INTERVAL_MAX = 240;
export const GAP_MAX = 120;

/** A usable grid from stored values, or null (no pattern: the caller's ordinary grid applies). */
export function gridOf(p: Pick<TherapyPattern, "slotIntervalMinutes" | "slotOffsetMinutes"> | null | undefined): SlotGrid | null {
  const interval = p?.slotIntervalMinutes;
  if (interval == null || !Number.isInteger(interval) || interval < INTERVAL_MIN || interval > INTERVAL_MAX) return null;
  const raw = p?.slotOffsetMinutes ?? 0;
  const offset = Number.isInteger(raw) ? ((raw % interval) + interval) % interval : 0;
  return { intervalMinutes: interval, offsetMinutes: offset };
}

/** True when `startMin` (minutes from midnight) sits on the grid. */
export function onSlotGrid(startMin: number, grid: SlotGrid): boolean {
  return (((startMin - grid.offsetMinutes) % grid.intervalMinutes) + grid.intervalMinutes) % grid.intervalMinutes === 0;
}

/** The first grid start at or after `floorMin`. */
export function firstGridStart(floorMin: number, grid: SlotGrid): number {
  const { intervalMinutes: i, offsetMinutes: o } = grid;
  return Math.ceil((floorMin - o) / i) * i + o;
}

/** Every grid start in [openMin, closeMin) whose session also ends by close. */
export function gridStarts(openMin: number, closeMin: number, durationMinutes: number, grid: SlotGrid): number[] {
  if (!(durationMinutes > 0)) return [];
  const out: number[] = [];
  for (let s = firstGridStart(openMin, grid); s + durationMinutes <= closeMin; s += grid.intervalMinutes) out.push(s);
  return out;
}

/**
 * Grid starts ordered by distance from `targetMin`, earlier first on a tie,
 * so a refusal can name "09:50 or 10:10" for a requested 10:00.
 */
export function startsNearest(targetMin: number, starts: number[]): number[] {
  return [...starts].sort((a, b) => Math.abs(a - targetMin) - Math.abs(b - targetMin) || a - b);
}

/** The grid a booking of these treatments follows: the first treatment's. */
export function gridForTreatments(rows: Pick<TherapyPattern, "slotIntervalMinutes" | "slotOffsetMinutes">[]): SlotGrid | null {
  return rows.length > 0 ? gridOf(rows[0]) : null;
}

/** The gap one treatment keeps after a booking: its own when set, else the business's. */
export function gapOf(p: Pick<TherapyPattern, "bufferMinutes"> | null | undefined, businessBufferMinutes: number): number {
  const own = p?.bufferMinutes;
  return own != null && Number.isFinite(own) && own >= 0 ? own : businessBufferMinutes;
}

/** The gap a booking of these treatments keeps: the largest of theirs. No treatments = the business's. */
export function gapForTreatments(rows: Pick<TherapyPattern, "bufferMinutes">[], businessBufferMinutes: number): number {
  if (rows.length === 0) return businessBufferMinutes;
  return Math.max(...rows.map((r) => gapOf(r, businessBufferMinutes)));
}

/**
 * THE CLOSING RULE. The last start a treatment is offered is the latest one
 * whose session AND turnaround end by closing: start + duration + gap <=
 * close. The gap is the booking's own (gapForTreatments): the treatment's
 * buffer_minutes, else the business buffer.
 */
export function lastStartBeforeClosing(closeMin: number, durationMinutes: number, gapMinutes: number): number {
  return closeMin - durationMinutes - Math.max(0, gapMinutes);
}

/** True when the session fits by closing but its turnaround runs past it. */
export function endsTooCloseToClosing(startMin: number, durationMinutes: number, gapMinutes: number, closeMin: number): boolean {
  return startMin + durationMinutes <= closeMin && startMin > lastStartBeforeClosing(closeMin, durationMinutes, gapMinutes);
}

/**
 * Validate the three settings as typed into the treatment form. Blank = not
 * set. Returns the stored values, or a plain error to show.
 */
export function parseSlotPattern(raw: { interval: string; offset: string; gap: string }):
  | { ok: true; value: TherapyPattern }
  | { ok: false; error: string } {
  const num = (s: string) => (s.trim() === "" ? null : Number(s.trim()));
  const interval = num(raw.interval);
  const offset = num(raw.offset);
  const gap = num(raw.gap);

  if (interval != null && (!Number.isInteger(interval) || interval < INTERVAL_MIN || interval > INTERVAL_MAX)) {
    return { ok: false, error: `Every must be a whole number from ${INTERVAL_MIN} to ${INTERVAL_MAX}.` };
  }
  if (offset != null) {
    if (interval == null) return { ok: false, error: "Set Every before Starting at." };
    if (!Number.isInteger(offset) || offset < 0) return { ok: false, error: "Starting at must be a whole number, 0 or more." };
    if (offset > interval - 1) return { ok: false, error: "Starting at must be less than Every." };
  }
  if (gap != null && (!Number.isInteger(gap) || gap < 0 || gap > GAP_MAX)) {
    return { ok: false, error: `Gap after each session must be a whole number from 0 to ${GAP_MAX}, or blank for your standard gap.` };
  }
  return {
    ok: true,
    value: {
      slotIntervalMinutes: interval,
      slotOffsetMinutes: interval == null ? null : (offset ?? 0),
      bufferMinutes: gap,
    },
  };
}
