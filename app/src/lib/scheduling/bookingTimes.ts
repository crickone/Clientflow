/**
 * PURE copy and choices for the "Booking times" part of the treatment form
 * (components/settings/TherapyEditor). No DB, no `server-only`.
 *
 * The stored values are the slotPattern ones (therapies.slot_interval_minutes,
 * slot_offset_minutes, buffer_minutes) as the form's strings, blank = not set.
 * This module only turns them into a preset choice and the plain lines the
 * form shows under the fields. The rules live in ./slotPattern.
 */

import { BOOKING_STEP_MINUTES } from "@/lib/booking/slotModel";
import { hmToMin } from "./freeSlots";
import { firstGridStart, gridOf, lastStartBeforeClosing, parseSlotPattern, type SlotGrid } from "./slotPattern";

export type StartPreset = "any" | "hour" | "every30" | "every20" | "custom";

/** The fixed choices, in the order the select lists them. Custom is last. */
export const START_PRESETS: { key: Exclude<StartPreset, "custom">; label: string; interval: number | null; offset: number | null }[] = [
  { key: "any", label: `Any free time (every ${BOOKING_STEP_MINUTES} minutes)`, interval: null, offset: null },
  { key: "hour", label: "On the hour", interval: 60, offset: 0 },
  { key: "every30", label: "Every 30 minutes", interval: 30, offset: 0 },
  { key: "every20", label: "Every 20 minutes", interval: 20, offset: 0 },
];

export const START_OPTIONS: { key: StartPreset; label: string }[] = [
  ...START_PRESETS.map(({ key, label }) => ({ key, label })),
  { key: "custom", label: "Custom" },
];

const blank = (s: string) => s.trim() === "";

/** Which choice the saved (or typed) values match. Anything else is Custom. */
export function presetOf(interval: string, offset: string): StartPreset {
  if (blank(interval)) return blank(offset) ? "any" : "custom";
  const i = Number(interval.trim());
  const o = blank(offset) ? 0 : Number(offset.trim());
  const hit = START_PRESETS.find((p) => p.interval === i && p.offset === o);
  return hit ? hit.key : "custom";
}

/** The form values a preset stores. Null for Custom (it keeps what is typed). */
export function presetValues(key: StartPreset): { slotIntervalMinutes: string; slotOffsetMinutes: string } | null {
  const p = START_PRESETS.find((x) => x.key === key);
  if (!p) return null;
  return {
    slotIntervalMinutes: p.interval == null ? "" : String(p.interval),
    slotOffsetMinutes: p.offset == null ? "" : String(p.offset),
  };
}

/** The Custom fields' problem, if any. Every is required there (blank fails as out of range). */
export function customStartError(interval: string, offset: string): string | null {
  const parsed = parseSlotPattern({ interval: blank(interval) ? "0" : interval, offset, gap: "" });
  return parsed.ok ? null : parsed.error;
}

/** "9:05", "17:55". */
export function clock(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = ((min % 60) + 60) % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

/** The settings.opening_hours shape (lib/settings OpeningHour). */
export interface DayHours {
  dow: number;
  closed: boolean;
  open?: string;
  close?: string;
}

export interface OpenDay {
  openMin: number;
  closeMin: number;
}

function openDays(hours: DayHours[]): OpenDay[] {
  return hours
    .filter((d) => !d.closed && d.open && d.close)
    .map((d) => ({ openMin: hmToMin(d.open!), closeMin: hmToMin(d.close!) }))
    .filter((d) => Number.isFinite(d.openMin) && Number.isFinite(d.closeMin) && d.closeMin > d.openMin);
}

/** The open/close pair most open days share. A tie goes to the earlier opening. */
export function typicalDay(hours: DayHours[]): OpenDay | null {
  const days = openDays(hours);
  if (days.length === 0) return null;
  const counts = new Map<string, { day: OpenDay; n: number }>();
  for (const d of days) {
    const key = `${d.openMin}-${d.closeMin}`;
    const hit = counts.get(key);
    if (hit) hit.n += 1;
    else counts.set(key, { day: d, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.day.openMin - b.day.openMin || b.day.closeMin - a.day.closeMin)[0].day;
}

/** The open day that closes latest. A tie goes to the earlier opening. */
export function latestClosingDay(hours: DayHours[]): OpenDay | null {
  const days = openDays(hours);
  if (days.length === 0) return null;
  return [...days].sort((a, b) => b.closeMin - a.closeMin || a.openMin - b.openMin)[0];
}

/** The grid the typed values give, or null for Any free time (or values still being typed). */
function typedGrid(interval: string, offset: string): SlotGrid | null {
  if (blank(interval)) return null;
  const parsed = parseSlotPattern({ interval, offset, gap: "" });
  return parsed.ok ? gridOf(parsed.value) : null;
}

/** The grid the booking screen uses: the treatment's own, else every 15 minutes on the quarter hour. */
function effectiveGrid(interval: string, offset: string): SlotGrid {
  return typedGrid(interval, offset) ?? { intervalMinutes: BOOKING_STEP_MINUTES, offsetMinutes: 0 };
}

const FALLBACK_OPEN = 9 * 60;

/** The first start the pattern gives on that day (9:00 when no day is open). */
export function firstStartOn(interval: string, offset: string, day: OpenDay | null): number {
  return firstGridStart(day?.openMin ?? FALLBACK_OPEN, effectiveGrid(interval, offset));
}

const PREVIEW_COUNT = 4;

/**
 * The live line under Start times: "Bookable at 9:10, 9:30, 9:50, 10:10 …".
 * Starts run from the day's opening and stop at the last start (closing rule).
 */
export function startsPreview(p: {
  interval: string;
  offset: string;
  durationMinutes: number;
  gapMinutes: number;
  day: OpenDay | null;
}): string {
  const grid = typedGrid(p.interval, p.offset);
  if (!grid) return `Bookable at any free ${BOOKING_STEP_MINUTES}-minute start`;
  const open = p.day?.openMin ?? FALLBACK_OPEN;
  const last =
    p.day && p.durationMinutes > 0 ? lastStartBeforeClosing(p.day.closeMin, p.durationMinutes, p.gapMinutes) : Number.POSITIVE_INFINITY;
  const starts: number[] = [];
  for (let s = firstGridStart(open, grid); s <= last && starts.length <= PREVIEW_COUNT; s += grid.intervalMinutes) starts.push(s);
  if (starts.length === 0) {
    return p.day ? `No start fits between ${clock(p.day.openMin)} and ${clock(p.day.closeMin)}.` : "No start fits.";
  }
  const shown = starts.slice(0, PREVIEW_COUNT).map(clock).join(", ");
  return `Bookable at ${shown}${starts.length > PREVIEW_COUNT ? " …" : ""}`;
}

const minutes = (n: number) => `${n} minute${n === 1 ? "" : "s"}`;

/** The live line under "Gap after each session", worked out with this treatment's numbers. */
export function gapHint(p: {
  gap: string;
  durationMinutes: number;
  businessGapMinutes: number;
  exampleStartMin: number;
}): string {
  if (blank(p.gap)) {
    return p.businessGapMinutes > 0
      ? `Blank uses your standard gap of ${minutes(p.businessGapMinutes)}.`
      : "Blank uses your standard gap of 0 minutes. Sessions can run back to back.";
  }
  const gap = Number(p.gap.trim());
  if (!Number.isInteger(gap) || gap < 0) return "";
  if (gap === 0) return "Sessions can run back to back.";
  if (!(Number.isInteger(p.durationMinutes) && p.durationMinutes > 0)) return `Held for ${minutes(gap)} after each session.`;
  const start = p.exampleStartMin;
  return `A ${p.durationMinutes}-minute session at ${clock(start)} frees up at ${clock(start + p.durationMinutes + gap)}.`;
}

/** "Last start on a 9:00-19:00 day: 17:55", on the latest-closing open day. Null with no open day or no length. */
export function lastStartLine(p: {
  interval: string;
  offset: string;
  durationMinutes: number;
  gapMinutes: number;
  day: OpenDay | null;
}): string | null {
  if (!p.day || !(Number.isInteger(p.durationMinutes) && p.durationMinutes > 0)) return null;
  const { openMin, closeMin } = p.day;
  const span = `${clock(openMin)}-${clock(closeMin)}`;
  const grid = effectiveGrid(p.interval, p.offset);
  const latest = lastStartBeforeClosing(closeMin, p.durationMinutes, p.gapMinutes);
  const { intervalMinutes: i, offsetMinutes: o } = grid;
  const last = Math.floor((latest - o) / i) * i + o;
  if (last < firstGridStart(openMin, grid)) return `No start fits on a ${span} day.`;
  return `Last start on a ${span} day: ${clock(last)}`;
}
