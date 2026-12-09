import type { BlockOut } from "@/lib/db/schema";
import type { OpeningHour } from "@/lib/settings";
import { hmToMin, minToHm } from "./clock";
import { shortTherapyLabel } from "./calendarLayout";

/**
 * Pure helpers for appointment block-outs: scope parsing (whole clinic vs
 * specific treatments/room lanes), booking-rule applicability, calendar click
 * snapping, and day interval expansion.
 */

export function parseBlockTherapyIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: number[] = [];
    for (const v of parsed) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
    }
    return out;
  } catch {
    return [];
  }
}

export function serializeBlockTherapyIds(ids: readonly number[] | null | undefined): string | null {
  if (!ids || ids.length === 0) return null;
  const clean = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  return clean.length > 0 ? JSON.stringify(clean) : null;
}

/**
 * True when a block-out applies to a booking containing `requestedTherapyIds`.
 * Empty/null `blockTherapyIds` means whole clinic (applies to every booking).
 */
export function blockAppliesToTherapies(
  blockTherapyIds: readonly number[] | null | undefined,
  requestedTherapyIds: readonly number[],
): boolean {
  if (!blockTherapyIds || blockTherapyIds.length === 0) return true;
  if (requestedTherapyIds.length === 0) return false;
  return requestedTherapyIds.some((id) => blockTherapyIds.includes(id));
}

/**
 * True when a block-out should render in a given Day calendar lane.
 * Whole-clinic blocks render in every lane; scoped blocks render only in matching lanes.
 */
export function blockAppliesToLane(
  blockTherapyIds: readonly number[] | null | undefined,
  laneTherapyIds: readonly number[],
): boolean {
  if (!blockTherapyIds || blockTherapyIds.length === 0) return true;
  return laneTherapyIds.some((id) => blockTherapyIds.includes(id));
}

export function formatBlockScopeLabel(
  blockTherapyIds: readonly number[],
  therapiesById: ReadonlyMap<number, { name: string }>,
  lanes?: readonly { label: string; therapyIds: readonly number[] }[],
): string {
  if (blockTherapyIds.length === 0) return "Whole clinic";
  if (lanes) {
    const exactLane = lanes.find(
      (l) =>
        l.therapyIds.length === blockTherapyIds.length &&
        l.therapyIds.every((id) => blockTherapyIds.includes(id)),
    );
    if (exactLane) return exactLane.label;
  }
  const names = blockTherapyIds
    .map((id) => therapiesById.get(id)?.name)
    .filter((n): n is string => Boolean(n))
    .map(shortTherapyLabel);
  if (names.length === 0) return `${blockTherapyIds.length} selected`;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, ${names[1]}`;
  return `${names[0]} +${names.length - 1}`;
}

export function blockMatchesDate(b: BlockOut, dateIso: string, dow: number): boolean {
  if (b.type === "recurring") {
    const days = b.daysOfWeek
      ? b.daysOfWeek
          .split(",")
          .map((s) => parseInt(s.trim(), 10))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      : b.dayOfWeek != null
        ? [b.dayOfWeek]
        : [];
    return days.includes(dow);
  }
  const start = b.date ?? "";
  const end = b.endDate ?? start;
  return start <= dateIso && dateIso <= end;
}

export interface CalendarBlockSlice {
  s: number;
  e: number;
  block: BlockOut;
  therapyIds: number[];
  isWholeClinic: boolean;
}

export interface DayCalendarOverlay {
  closed: boolean;
  openMin: number;
  closeMin: number;
  outsideHours: { s: number; e: number }[];
  blocks: CalendarBlockSlice[];
}

function isoOfDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function buildDayCalendarOverlay(
  d: Date,
  openingHours: OpeningHour[],
  blockOuts: BlockOut[],
  startMin: number,
  endMin: number,
): DayCalendarOverlay {
  const dow = d.getDay();
  const dateIso = isoOfDate(d);
  const oh = openingHours.find((o) => o.dow === dow);
  if (!oh || oh.closed) {
    return { closed: true, openMin: startMin, closeMin: endMin, outsideHours: [], blocks: [] };
  }
  const openMin = oh.open ? hmToMin(oh.open) : startMin;
  const closeMin = oh.close ? hmToMin(oh.close) : endMin;
  const outsideHours: { s: number; e: number }[] = [];
  if (openMin > startMin) outsideHours.push({ s: startMin, e: openMin });
  if (closeMin < endMin) outsideHours.push({ s: closeMin, e: endMin });

  const blocks: CalendarBlockSlice[] = [];
  for (const b of blockOuts) {
    if (!blockMatchesDate(b, dateIso, dow)) continue;
    const s = Math.max(hmToMin(b.startTime), startMin);
    const e = Math.min(hmToMin(b.endTime), endMin);
    if (s >= e) continue;
    const therapyIds = parseBlockTherapyIds(b.therapyIds);
    blocks.push({ s, e, block: b, therapyIds, isWholeClinic: therapyIds.length === 0 });
  }
  return { closed: false, openMin, closeMin, outsideHours, blocks };
}

/** Snap a raw clicked minute to the nearest `step`-minute slot inside [minBound, maxBound - step]. */
export function snapClickMinutes(
  rawMinutes: number,
  step = 15,
  minBound = 0,
  maxBound = 24 * 60,
): number {
  const floored = Math.floor(rawMinutes / step) * step;
  const hi = Math.max(minBound, maxBound - step);
  return Math.min(hi, Math.max(minBound, floored));
}

export function computeQuickBlockTimes(
  clickedMin: number,
  durationMin: number,
  windowOpenMin: number,
  windowCloseMin: number,
): { startTime: string; endTime: string } {
  const start = snapClickMinutes(clickedMin, 15, windowOpenMin, windowCloseMin);
  const endCap = Math.min(23 * 60 + 59, Math.max(windowCloseMin, start + 15));
  const end = Math.min(endCap, start + Math.max(15, durationMin));
  return { startTime: minToHm(start), endTime: minToHm(end) };
}
