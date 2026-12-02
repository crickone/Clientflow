/**
 * The leads board's date range: which leads came in on which Irish days.
 * A range is a pair of Europe/Dublin calendar days ("YYYY-MM-DD"), both ends
 * inclusive; "all" means no range. A lead belongs to the Dublin day of its
 * createdAt, so a lead at 23:30 UTC in summer is on the next Irish day.
 *
 * Pure: no DB, no server imports, safe in the client bundle.
 */
import { dublinDay } from "@/lib/cashModel";

export const LEAD_RANGE_PRESETS = ["all", "today", "7d", "30d", "month", "lastMonth"] as const;
export type LeadRangePreset = (typeof LEAD_RANGE_PRESETS)[number];

export const LEAD_RANGE_LABELS: Record<LeadRangePreset, string> = {
  all: "All time",
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  month: "This month",
  lastMonth: "Last month",
};

export type LeadRange = { key: LeadRangePreset } | { key: "custom"; from: string; to: string };

/** Inclusive Dublin days. */
export interface LeadDayBounds {
  from: string;
  to: string;
}

export const ALL_TIME: LeadRange = { key: "all" };

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `iso` moved by `n` calendar days. */
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isRealDay(s: unknown): s is string {
  return typeof s === "string" && ISO_RE.test(s) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
}

/** The Dublin days a range covers on the day of `now`, or null for all time. */
export function leadRangeBounds(range: LeadRange, now: number): LeadDayBounds | null {
  const today = dublinDay(now);
  switch (range.key) {
    case "all":
      return null;
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "month":
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case "lastMonth": {
      const lastDay = addDays(`${today.slice(0, 7)}-01`, -1);
      return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
    }
    case "custom":
      return range.from <= range.to ? { from: range.from, to: range.to } : { from: range.to, to: range.from };
  }
}

/** True when a lead created at `createdAtMs` came in on one of the range's Dublin days. */
export function inLeadRange(createdAtMs: number, bounds: LeadDayBounds | null): boolean {
  if (!bounds) return true;
  const day = dublinDay(createdAtMs);
  return day >= bounds.from && day <= bounds.to;
}

/** "3 Nov", with the year only when it differs from `thisYear`. */
function shortDay(iso: string, thisYear: string): string {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${y === thisYear ? "" : ` ${y}`}`;
}

/** What the control shows: the preset's name, or "3 Nov to 9 Nov" for a custom range. */
export function leadRangeLabel(range: LeadRange, now: number): string {
  if (range.key !== "custom") return LEAD_RANGE_LABELS[range.key];
  const b = leadRangeBounds(range, now)!;
  const year = dublinDay(now).slice(0, 4);
  return b.from === b.to ? shortDay(b.from, year) : `${shortDay(b.from, year)} to ${shortDay(b.to, year)}`;
}

/** localStorage form: the preset key, or "custom:<from>:<to>". */
export function serializeLeadRange(range: LeadRange): string {
  return range.key === "custom" ? `custom:${range.from}:${range.to}` : range.key;
}

/** Reads a stored range back; anything unknown or malformed is all time. */
export function parseLeadRange(raw: string | null | undefined): LeadRange {
  if (!raw) return ALL_TIME;
  if ((LEAD_RANGE_PRESETS as readonly string[]).includes(raw)) return { key: raw as LeadRangePreset };
  const [kind, from, to] = raw.split(":");
  if (kind === "custom" && isRealDay(from) && isRealDay(to)) return from <= to ? { key: "custom", from, to } : { key: "custom", from: to, to: from };
  return ALL_TIME;
}
