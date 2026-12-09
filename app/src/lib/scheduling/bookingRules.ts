/**
 * BOOKING RULES. The one module that answers both questions the diary asks:
 *
 *   offer(plan, ...)  what start times can this treatment be offered that day
 *   check(plan, ...)  is this one start time allowed
 *
 * Both read the same day plan (built once per day by ./bookingRulesRepo
 * `dayPlan` / `dayPlans`): opening hours, block-outs, the day's bookings with
 * their turnaround, rooms and machines, who is on the rota, the daily limits,
 * each treatment's start pattern and the closing rule. `offer` is `check` run
 * over the day's start grid, so a time offered as free is a time `check`
 * accepts: there is one copy of every rule, here.
 *
 * PURE: no DB, no `server-only`. The plan is plain data, so the rules are
 * tested by handing them a plan (bookingRules.test.ts). The loading side is
 * the module's internal seam, ./bookingRulesRepo.
 *
 * The arithmetic underneath stays in its own pure modules, each with one
 * rule: ./resourceDemand (rooms and machines, and the gap a booking keeps),
 * ./staffDemand (the rota), ./slotPattern (start grid, gap, closing rule),
 * ./dayLimits (daily treatment caps).
 *
 * THE ORDER OF THE RULES (the first refusal wins):
 *   1. the start grid, only when the caller asks (`enforceGrid`): Adonis, the
 *      lead engine's consultations and the booking screen's list keep to the
 *      treatment's start pattern; staff typing a time by hand do not
 *   2. opening hours
 *   3. block-outs: the session may not overlap one. Nothing is cleaned up
 *      after a block-out, so a booking may start the minute it ends.
 *   4. rooms and machines (./resourceDemand)
 *   5. staff on the rota, when the business uses it (./staffDemand)
 *   6. the turnaround ends by the next block-out              canOverride
 *   7. the closing rule (the turnaround ends by closing)       canOverride
 *   8. the daily treatment limits                              canOverride
 * Staff may book past 6, 7 and 8 ("Book anyway", `override`). Everything
 * before them is checked first, so "Book anyway" never books over a clash.
 * Rules 6 and 7 are the same rule: the turnaround after a session is soft
 * against a block-out as it is against closing time. Adonis
 * never overrides.
 */

import { blockAppliesToTherapies } from "./blockOutsModel";
import { hmToMin, minToHm } from "./clock";
import { dayLimitReason, firstFullLimit, type DayLimit } from "./dayLimits";
import { conflictReason, firstConflict, type BookedSpan, type Demand, type ResourceLimit } from "./resourceDemand";
import {
  endsTooCloseToClosing,
  gapForTreatments,
  gridForTreatments,
  gridStarts,
  onSlotGrid,
  startsNearest,
  type SlotGrid,
  type TherapyPattern,
} from "./slotPattern";
import { firstStaffShortfall, staffingOf, staffShortfallReason, type DayCover, type Staffing, type StaffedSpan } from "./staffDemand";

/**
 * Start times of a treatment with no pattern of its own land on this grid
 * (:00 :15 :30 :45). The old per-tenant slot_length_minutes setting was
 * removed on 2026-09-09 as dead (nothing read it), so the grid is fixed here
 * rather than resurrecting a hidden knob. The booking screen and the
 * treatment form read it too.
 */
export const BOOKING_STEP_MINUTES = 15;

/** True when block-outs together cover the whole opening window, so the day is effectively closed. */
export function blocksCoverDay(open: string, close: string, blocks: readonly { startTime: string; endTime: string }[]): boolean {
  const openMin = hmToMin(open);
  const closeMin = hmToMin(close);
  if (closeMin <= openMin) return true;
  const spans = blocks
    .map((b) => [Math.max(openMin, hmToMin(b.startTime)), Math.min(closeMin, hmToMin(b.endTime))] as const)
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let reach = openMin;
  for (const [s, e] of spans) {
    if (s > reach) return false;
    reach = Math.max(reach, e);
    if (reach >= closeMin) return true;
  }
  return reach >= closeMin;
}

// ─── The day plan ────────────────────────────────────────────────────────────

/** One treatment, as much of it as the rules need. */
export interface PlanTreatment extends TherapyPattern {
  id: number;
  name: string;
  staffing: Staffing;
  /** The resources one booking of it consumes. Empty = none mapped (see `demandOf`). */
  readonly uses: readonly { readonly resourceId: number; readonly units: number }[];
}

/** One booking already in the diary that day. Cancelled bookings are never in the plan. */
export interface PlanBooking {
  readonly id: number;
  readonly startMin: number;
  readonly endMin: number;
  readonly therapyIds: readonly number[];
}

export interface PlanBlockOut {
  startTime: string;
  endTime: string;
  reason: string;
  /** Empty/undefined = whole business; otherwise blocks bookings containing any of these therapy IDs. */
  readonly therapyIds?: readonly number[];
}

/**
 * Everything the rules read for one day. Built by ./bookingRulesRepo; plain
 * data, and IMMUTABLE: the repo freezes every plan (its objects and arrays),
 * and the two maps are shared by every plan from one load. The rules cache
 * what they work out per plan, so a plan must never change after it is built;
 * a test that wants a different day builds a new plan.
 */
export interface DayPlan {
  /** ISO date, YYYY-MM-DD. */
  readonly date: string;
  /**
   * That day's opening hours, null when closed. `open`/`close` are the stored
   * strings, kept for the refusal text; the minutes fall back to 00:00/23:59.
   */
  readonly hours: { readonly open?: string; readonly close?: string; readonly openMin: number; readonly closeMin: number } | null;
  readonly blockOuts: readonly PlanBlockOut[];
  readonly bookings: readonly PlanBooking[];
  /** The business buffer (settings.buffer_minutes): the gap of a treatment with none of its own. */
  readonly businessGapMinutes: number;
  /** Every treatment, by id. */
  readonly treatments: ReadonlyMap<number, PlanTreatment>;
  /** Active resources and their concurrency. A resource not here counts as concurrency 1. */
  readonly resources: ReadonlyMap<number, ResourceLimit>;
  /** Who is on (./staffDemand). Mode "off" when the business does not use the rota. */
  readonly cover: DayCover;
  /** The daily limits in force that day (./dayLimits `limitsForDay`). */
  readonly dayLimits: readonly DayLimit[];
}

// ─── Requests and answers ────────────────────────────────────────────────────

export interface BookingRequest {
  /** "HH:mm". */
  start: string;
  durationMinutes: number;
  therapyIds: number[];
  /** The booking being moved or reopened: it does not clash or count against itself. */
  excludeAppointmentId?: number;
  /** Staff chose "Book anyway": skip the closing rule and the daily limits. Never set for Adonis. */
  override?: boolean;
  /** Refuse a start off the treatment's start pattern, naming the nearest free starts. */
  enforceGrid?: boolean;
}

export type RefusalCode =
  | "off_grid"
  | "closed"
  | "outside_hours"
  | "blocked"
  | "resource"
  | "staff"
  | "turnaround_into_blockout"
  | "near_closing"
  | "day_limit";

export interface Refusal {
  ok: false;
  code: RefusalCode;
  /** Plain words for staff, the booking screen or Adonis to relay. */
  reason: string;
  /** Staff may book past it (a turnaround into a block-out or past closing, and the daily limits only). */
  canOverride?: true;
  /** For "off_grid": up to two free starts on the pattern nearest the one asked for, earliest first. */
  nearest?: string[];
}

export type Verdict = { ok: true } | Refusal;

export interface OfferRequest {
  therapyIds: number[];
  durationMinutes: number;
  excludeAppointmentId?: number;
  /** The grid for a treatment with no start pattern of its own. Default 15 (on the quarter hour). */
  stepMinutes?: number;
  /** Nothing starting before this minute of the day is offered (a lead time). */
  fromMin?: number;
}

export interface OfferedTime {
  time: string;
  free: boolean;
  /** Set on a time that is not free: why, as `check` refuses it. */
  code?: RefusalCode;
  reason?: string;
  canOverride?: true;
}

export interface DayOffer {
  /** Closed that day, or block-outs cover the whole opening window. */
  closed: boolean;
  /** The grid the times follow: the treatment's own interval, else `stepMinutes`. */
  stepMinutes: number;
  /** Every start on the grid whose session ends by closing, earliest first. */
  times: OfferedTime[];
}

// ─── The rules ───────────────────────────────────────────────────────────────

/** Is this one start time allowed? The first rule it breaks, in the order above. */
export function check(plan: DayPlan, req: BookingRequest): Verdict {
  const ids = req.therapyIds;
  const startMin = hmToMin(req.start);
  const endMin = startMin + req.durationMinutes;

  // 1. The start grid, when the caller keeps to it.
  if (req.enforceGrid) {
    const grid = gridForTreatments(rowsOf(plan, ids));
    if (grid && !onSlotGrid(startMin, grid)) return offGrid(plan, req, grid, startMin);
  }

  // 2. Opening hours.
  const hours = plan.hours;
  if (!hours) return refuse("closed", "Clinic is closed that day.");
  if (startMin < hours.openMin || endMin > hours.closeMin) {
    return refuse("outside_hours", `Outside opening hours (${hours.open}–${hours.close}).`);
  }

  // The booking's own turnaround: its treatments' largest gap, else the business buffer.
  const gap = gapForTreatments(rowsOf(plan, ids), plan.businessGapMinutes);

  // 3. Block-outs: the session itself may not overlap one that applies to these treatments.
  const applicableBlocks = plan.blockOuts.filter((b) => blockAppliesToTherapies(b.therapyIds, ids));
  for (const b of applicableBlocks) {
    if (startMin < hmToMin(b.endTime) && hmToMin(b.startTime) < endMin) return refuse("blocked", `Blocked: ${b.reason}`);
  }

  // 4. Rooms and machines. One HBOT chamber takes one booking, three treatment
  //    rooms take three; each booking holds its resources until its end plus
  //    its own gap.
  const { spans, staffed } = derived(plan);
  const without = <T extends { id: number }>(list: T[]) =>
    req.excludeAppointmentId == null ? list : list.filter((s) => s.id !== req.excludeAppointmentId);
  const conflict = firstConflict({
    startMin,
    endMin,
    demand: demandOf(plan, ids),
    bufferMinutes: gap,
    limits: plan.resources,
    booked: without(spans),
  });
  if (conflict) return refuse("resource", conflictReason(conflict));

  // 5. Staff on the rota, only when the business uses it.
  if (plan.cover.mode !== "off") {
    const short = firstStaffShortfall({
      startMin,
      endMin,
      staffing: staffingOf(ids.map((id) => plan.treatments.get(id)?.staffing ?? "whole")),
      cover: plan.cover,
      booked: without(staffed),
    });
    if (short) return refuse("staff", staffShortfallReason(short));
  }

  if (req.override) return { ok: true };

  // 6. The turnaround after the session ends by the next block-out (the
  //    session itself clearing it is rule 3).
  for (const b of applicableBlocks) {
    const blockStart = hmToMin(b.startTime);
    if (startMin < hmToMin(b.endTime) && blockStart < endMin + gap) {
      return {
        ok: false,
        code: "turnaround_into_blockout",
        reason: `Too close to ${b.reason}: it needs ${gap} minutes' turnaround before ${b.startTime}.`,
        canOverride: true,
      };
    }
  }

  // 7. The closing rule: the turnaround after the session ends by closing too.
  if (endsTooCloseToClosing(startMin, req.durationMinutes, gap, hours.closeMin)) {
    return {
      ok: false,
      code: "near_closing",
      reason: `Finishes too close to closing: it needs ${gap} minutes' turnaround before ${hours.close ?? "23:59"}.`,
      canOverride: true,
    };
  }

  // 8. Daily treatment limits. The booking being moved does not count against itself.
  if (plan.dayLimits.length > 0) {
    const full = firstFullLimit({
      limits: plan.dayLimits,
      // Plan bookings are never cancelled, so each one counts.
      bookings: plan.bookings.map((b) => ({ id: b.id, therapyIds: limitIds(b.therapyIds), status: "booked" })),
      therapyIds: ids,
      excludeId: req.excludeAppointmentId,
    });
    if (full) {
      const names = full.limit.therapyIds.map((id) => plan.treatments.get(id)?.name).filter((n): n is string => Boolean(n));
      return { ok: false, code: "day_limit", reason: dayLimitReason(full, names), canOverride: true };
    }
  }

  return { ok: true };
}

/**
 * The day's start times for this treatment, each marked free or not with the
 * reason `check` gives. The times follow the treatment's own start pattern,
 * else `stepMinutes` on the hour; every one ends by closing.
 */
export function offer(plan: DayPlan, req: OfferRequest): DayOffer {
  const grid: SlotGrid = gridForTreatments(rowsOf(plan, req.therapyIds)) ?? {
    intervalMinutes: req.stepMinutes ?? BOOKING_STEP_MINUTES,
    offsetMinutes: 0,
  };
  const stepMinutes = grid.intervalMinutes;
  const hours = plan.hours;
  const relevantBlocks = plan.blockOuts.filter((b) => blockAppliesToTherapies(b.therapyIds, req.therapyIds));
  const closed = !hours || blocksCoverDay(minToHm(hours.openMin), minToHm(hours.closeMin), relevantBlocks);
  if (!hours || closed || !(grid.intervalMinutes > 0)) return { closed, stepMinutes, times: [] };

  const times = gridStarts(hours.openMin, hours.closeMin, req.durationMinutes, grid)
    .filter((s) => req.fromMin == null || s >= req.fromMin)
    .map((s): OfferedTime => {
      const time = minToHm(s);
      const verdict = check(plan, {
        start: time,
        durationMinutes: req.durationMinutes,
        therapyIds: req.therapyIds,
        excludeAppointmentId: req.excludeAppointmentId,
      });
      if (verdict.ok) return { time, free: true };
      return verdict.canOverride
        ? { time, free: false, code: verdict.code, reason: verdict.reason, canOverride: true }
        : { time, free: false, code: verdict.code, reason: verdict.reason };
    });
  return { closed, stepMinutes, times };
}

// ─── Inside ──────────────────────────────────────────────────────────────────

function refuse(code: RefusalCode, reason: string): Refusal {
  return { ok: false, code, reason };
}

/** The refusal for a start off the pattern, with the nearest free starts on it. */
function offGrid(plan: DayPlan, req: BookingRequest, grid: SlotGrid, startMin: number): Refusal {
  const pattern = `every ${grid.intervalMinutes} minutes from :${String(grid.offsetMinutes % 60).padStart(2, "0")}`;
  const free = offer(plan, {
    therapyIds: req.therapyIds,
    durationMinutes: req.durationMinutes,
    excludeAppointmentId: req.excludeAppointmentId,
  })
    .times.filter((t) => t.free)
    .map((t) => hmToMin(t.time));
  const nearest = startsNearest(startMin, free)
    .slice(0, 2)
    .sort((a, b) => a - b)
    .map(minToHm);
  const words = nearest.length > 0 ? `Nearest free times that day: ${nearest.join(", ")}.` : "Nothing on that pattern is free that day.";
  return { ok: false, code: "off_grid", reason: `${req.start} is off this treatment's start times (${pattern}). ${words}`, nearest };
}

/** The treatments' rows in the booking's own order; an id with no treatment (deleted) is left out. */
function rowsOf(plan: DayPlan, ids: readonly number[]): PlanTreatment[] {
  return ids.map((id) => plan.treatments.get(id)).filter((t): t is PlanTreatment => t != null);
}

/**
 * What one booking of these treatments consumes.
 *
 * THE FALLBACK IS THE IMPORTANT PART. A treatment with no resource mapped
 * (added after the seeding migration, or by a business that never opened the
 * settings) would otherwise consume nothing and clash with nothing. So it
 * falls back to a virtual resource of its own at concurrency 1, keyed by a
 * NEGATIVE id so it never collides with a real one: the old "one of each
 * treatment at a time" rule, so an unconfigured business books as before.
 * No treatments at all consumes nothing.
 */
function demandOf(plan: DayPlan, ids: readonly number[]): Demand {
  const demand: Demand = new Map();
  const counted = new Set<number>();
  for (const id of ids) {
    const uses = plan.treatments.get(id)?.uses ?? [];
    if (uses.length === 0) {
      demand.set(-id, (demand.get(-id) ?? 0) + 1);
      continue;
    }
    if (counted.has(id)) continue;
    counted.add(id);
    for (const u of uses) demand.set(u.resourceId, (demand.get(u.resourceId) ?? 0) + u.units);
  }
  return demand;
}

/** A booking's treatment ids as the daily limits count them: whole, positive, once each. */
function limitIds(ids: readonly number[]): number[] {
  return [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
}

interface Derived {
  spans: (BookedSpan & { id: number })[];
  staffed: (StaffedSpan & { id: number })[];
}

/** The day's bookings as resource spans and staffed spans, worked out once per plan. */
const derivedCache = new WeakMap<DayPlan, Derived>();
function derived(plan: DayPlan): Derived {
  const hit = derivedCache.get(plan);
  if (hit) return hit;
  const value: Derived = {
    spans: plan.bookings.map((b) => ({
      id: b.id,
      startMin: b.startMin,
      endMin: b.endMin,
      demand: demandOf(plan, b.therapyIds),
      gapAfterMinutes: gapForTreatments(rowsOf(plan, b.therapyIds), plan.businessGapMinutes),
    })),
    staffed: plan.bookings.map((b) => ({
      id: b.id,
      startMin: b.startMin,
      endMin: b.endMin,
      staffing: staffingOf(b.therapyIds.map((id) => plan.treatments.get(id)?.staffing ?? "whole")),
      label: b.therapyIds
        .map((id) => plan.treatments.get(id)?.name)
        .filter((n): n is string => Boolean(n))
        .join(" and "),
    })),
  };
  derivedCache.set(plan, value);
  return value;
}
