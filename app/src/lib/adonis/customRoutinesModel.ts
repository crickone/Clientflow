/**
 * Pure data model, schedule evaluation, validation, and starter templates for
 * owner-defined Custom Plain-English Routines in Adonis.
 *
 * Zero DB, zero server-only, zero network — unit-tested directly.
 */

import { localDateAndTime } from "./morningBriefModel";

export type CustomRoutineCadence = "daily" | "weekdays" | "weekly" | "monthly";

export type WeekdayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export const WEEKDAY_OPTIONS: ReadonlyArray<{ key: WeekdayKey; label: string; shortLabel: string }> = [
  { key: "mon", label: "Monday", shortLabel: "Mon" },
  { key: "tue", label: "Tuesday", shortLabel: "Tue" },
  { key: "wed", label: "Wednesday", shortLabel: "Wed" },
  { key: "thu", label: "Thursday", shortLabel: "Thu" },
  { key: "fri", label: "Friday", shortLabel: "Fri" },
  { key: "sat", label: "Saturday", shortLabel: "Sat" },
  { key: "sun", label: "Sunday", shortLabel: "Sun" },
];

export interface CustomRoutine {
  id: string;
  name: string;
  prompt: string;
  cadence: CustomRoutineCadence;
  /** 24-hour local studio time, "HH:MM" (default "08:00"). */
  timeHm: string;
  /** Used when cadence === "weekly". */
  dayOfWeek: WeekdayKey;
  /** Used when cadence === "monthly" (1..28). */
  dayOfMonth: number;
  enabled: boolean;
  /** Alert studio admins in the notification bell + mobile push when a run finishes. */
  notifyAdmin: boolean;
  /** Also send a short summary to the owner's configured WhatsApp brief number. */
  deliverWhatsApp: boolean;
  /** Admin user who owns the generated Adonis chat thread so they can approve cards. */
  ownerUserId: number | null;
  createdAt: string;
  updatedAt: string;
  /** Local dedupe key ("YYYY-MM-DD" or "YYYY-MM") stamped on claim so each slot runs once. */
  lastRunLocalKey: string | null;
  lastRunAt: number | null;
  lastRunStatus: "ok" | "error" | null;
  lastRunSummary: string | null;
  lastConversationId: string | null;
  lastPendingCount: number;
  lastError: string | null;
}

export interface CustomRoutineInput {
  name: string;
  prompt: string;
  cadence?: CustomRoutineCadence;
  timeHm?: string;
  dayOfWeek?: WeekdayKey;
  dayOfMonth?: number;
  enabled?: boolean;
  notifyAdmin?: boolean;
  deliverWhatsApp?: boolean;
}

export interface CustomRoutineTemplate {
  key: string;
  name: string;
  cadence: CustomRoutineCadence;
  timeHm: string;
  dayOfWeek: WeekdayKey;
  dayOfMonth: number;
  prompt: string;
}

export const MAX_CUSTOM_ROUTINES = 12;
export const MAX_ROUTINE_NAME_CHARS = 80;
export const MAX_ROUTINE_PROMPT_CHARS = 1200;

export const CUSTOM_ROUTINE_TEMPLATES: readonly CustomRoutineTemplate[] = [
  {
    key: "monday_revenue_brief",
    name: "Monday revenue and pipeline brief",
    cadence: "weekly",
    timeHm: "08:00",
    dayOfWeek: "mon",
    dayOfMonth: 1,
    prompt:
      "Review last week's revenue, paid packages, new leads, and this week's open slots. Give me a crisp summary with a KPI strip and the top 3 priorities for this week.",
  },
  {
    key: "friday_weekend_fill",
    name: "Friday weekend gap check",
    cadence: "weekly",
    timeHm: "13:00",
    dayOfWeek: "fri",
    dayOfMonth: 1,
    prompt:
      "Check Saturday and Sunday appointments or classes for empty slots and recent no-shows. Suggest up to 3 warm follow-up messages for regulars to fill the gaps, ready for my approval.",
  },
  {
    key: "midmonth_ads_audit",
    name: "Mid-month ad spend and ROAS audit",
    cadence: "monthly",
    timeHm: "09:00",
    dayOfWeek: "mon",
    dayOfMonth: 15,
    prompt:
      "Check Meta ad account performance and active campaign results for this month. Show spend, leads, cost per lead, and ROAS in a table, flag underperforming ad sets, and recommend next steps.",
  },
  {
    key: "daily_evening_sweep",
    name: "End-of-day inbox and reviews sweep",
    cadence: "weekdays",
    timeHm: "17:30",
    dayOfWeek: "mon",
    dayOfMonth: 1,
    prompt:
      "Check unanswered Google reviews and leads waiting for a reply today. Summarize anything urgent and prepare draft replies for my approval.",
  },
];

const VALID_CADENCES = new Set<CustomRoutineCadence>(["daily", "weekdays", "weekly", "monthly"]);
const VALID_WEEKDAYS = new Set<WeekdayKey>(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
const TIME_HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeTimeHm(raw: unknown, fallback = "08:00"): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  return TIME_HM_RE.test(trimmed) ? trimmed : fallback;
}

export function normalizeCadence(raw: unknown): CustomRoutineCadence {
  return typeof raw === "string" && VALID_CADENCES.has(raw as CustomRoutineCadence)
    ? (raw as CustomRoutineCadence)
    : "weekly";
}

export function normalizeWeekday(raw: unknown): WeekdayKey {
  return typeof raw === "string" && VALID_WEEKDAYS.has(raw as WeekdayKey)
    ? (raw as WeekdayKey)
    : "mon";
}

export function normalizeDayOfMonth(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(28, n));
}

export function validateCustomRoutineInput(
  input: Partial<CustomRoutineInput>,
): { ok: true; value: Required<CustomRoutineInput> } | { ok: false; error: string } {
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
  const prompt = typeof input.prompt === "string" ? input.prompt.replace(/\r\n?/g, "\n").trim() : "";
  if (name.length < 3) return { ok: false, error: "Give this routine a short name (at least 3 characters)." };
  if (name.length > MAX_ROUTINE_NAME_CHARS) {
    return { ok: false, error: `Keep the routine name under ${MAX_ROUTINE_NAME_CHARS} characters.` };
  }
  if (prompt.length < 10) {
    return { ok: false, error: "Describe what Adonis should check or draft (at least 10 characters)." };
  }
  if (prompt.length > MAX_ROUTINE_PROMPT_CHARS) {
    return { ok: false, error: `Keep routine instructions under ${MAX_ROUTINE_PROMPT_CHARS} characters.` };
  }
  return {
    ok: true,
    value: {
      name,
      prompt,
      cadence: normalizeCadence(input.cadence),
      timeHm: normalizeTimeHm(input.timeHm),
      dayOfWeek: normalizeWeekday(input.dayOfWeek),
      dayOfMonth: normalizeDayOfMonth(input.dayOfMonth),
      enabled: input.enabled !== false,
      notifyAdmin: input.notifyAdmin !== false,
      deliverWhatsApp: input.deliverWhatsApp === true,
    },
  };
}

export function parseStoredCustomRoutines(raw: unknown): CustomRoutine[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomRoutine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.trim() : "";
    const name = typeof r.name === "string" ? r.name.trim() : "";
    const prompt = typeof r.prompt === "string" ? r.prompt.trim() : "";
    if (!id || !name || !prompt) continue;
    out.push({
      id,
      name: name.slice(0, MAX_ROUTINE_NAME_CHARS),
      prompt: prompt.slice(0, MAX_ROUTINE_PROMPT_CHARS),
      cadence: normalizeCadence(r.cadence),
      timeHm: normalizeTimeHm(r.timeHm),
      dayOfWeek: normalizeWeekday(r.dayOfWeek),
      dayOfMonth: normalizeDayOfMonth(r.dayOfMonth),
      enabled: r.enabled !== false,
      notifyAdmin: r.notifyAdmin !== false,
      deliverWhatsApp: r.deliverWhatsApp === true,
      ownerUserId: typeof r.ownerUserId === "number" && Number.isInteger(r.ownerUserId) ? r.ownerUserId : null,
      createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
      updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
      lastRunLocalKey: typeof r.lastRunLocalKey === "string" ? r.lastRunLocalKey : null,
      lastRunAt: typeof r.lastRunAt === "number" && Number.isFinite(r.lastRunAt) ? r.lastRunAt : null,
      lastRunStatus: r.lastRunStatus === "ok" || r.lastRunStatus === "error" ? r.lastRunStatus : null,
      lastRunSummary: typeof r.lastRunSummary === "string" ? r.lastRunSummary : null,
      lastConversationId: typeof r.lastConversationId === "string" ? r.lastConversationId : null,
      lastPendingCount: typeof r.lastPendingCount === "number" && Number.isFinite(r.lastPendingCount) ? r.lastPendingCount : 0,
      lastError: typeof r.lastError === "string" ? r.lastError : null,
    });
    if (out.length >= MAX_CUSTOM_ROUTINES) break;
  }
  return out;
}

const WEEKDAY_FROM_EN: Record<string, WeekdayKey> = {
  mon: "mon",
  tue: "tue",
  wed: "wed",
  thu: "thu",
  fri: "fri",
  sat: "sat",
  sun: "sun",
};

/** Extract local weekday ("mon".."sun") and day-of-month (1..31) in the studio timezone. */
export function localCalendarParts(
  nowMs: number,
  timeZone = "Europe/Dublin",
): { dateIso: string; hm: string; monthIso: string; weekday: WeekdayKey; dayOfMonth: number } {
  const { dateIso, hm } = localDateAndTime(nowMs, timeZone);
  const d = new Date(nowMs);
  const shortWd = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone })
    .format(d)
    .slice(0, 3)
    .toLowerCase();
  const weekday = WEEKDAY_FROM_EN[shortWd] ?? "mon";
  const dayOfMonth = Number(dateIso.slice(8, 10)) || 1;
  return {
    dateIso,
    hm,
    monthIso: dateIso.slice(0, 7),
    weekday,
    dayOfMonth,
  };
}

/** Dedupe key for the current schedule slot ("YYYY-MM-DD" or "YYYY-MM" for monthly). */
export function customRoutineSlotKey(
  cadence: CustomRoutineCadence,
  nowMs: number,
  timeZone = "Europe/Dublin",
): string {
  const parts = localCalendarParts(nowMs, timeZone);
  return cadence === "monthly" ? parts.monthIso : parts.dateIso;
}

/**
 * Decide whether a custom routine is due on this tick.
 *
 * Fires at or after its scheduled `timeHm` (within the matching day) and at
 * most once per slot via `lastRunLocalKey`.
 */
export function isCustomRoutineDue(
  routine: CustomRoutine,
  nowMs: number,
  timeZone = "Europe/Dublin",
): { due: boolean; slotKey: string } {
  const parts = localCalendarParts(nowMs, timeZone);
  const slotKey = routine.cadence === "monthly" ? parts.monthIso : parts.dateIso;

  if (!routine.enabled) return { due: false, slotKey };
  if (routine.lastRunLocalKey === slotKey) return { due: false, slotKey };
  if (parts.hm < routine.timeHm) return { due: false, slotKey };

  if (routine.cadence === "weekdays") {
    if (parts.weekday === "sat" || parts.weekday === "sun") return { due: false, slotKey };
  } else if (routine.cadence === "weekly") {
    if (parts.weekday !== routine.dayOfWeek) return { due: false, slotKey };
  } else if (routine.cadence === "monthly") {
    if (parts.dayOfMonth !== routine.dayOfMonth) return { due: false, slotKey };
  }

  return { due: true, slotKey };
}

export function formatCustomRoutineSchedule(routine: Pick<CustomRoutine, "cadence" | "timeHm" | "dayOfWeek" | "dayOfMonth">): string {
  if (routine.cadence === "daily") return `Daily · ${routine.timeHm} Irish time`;
  if (routine.cadence === "weekdays") return `Weekdays (Mon-Fri) · ${routine.timeHm} Irish time`;
  if (routine.cadence === "weekly") {
    const wd = WEEKDAY_OPTIONS.find((w) => w.key === routine.dayOfWeek)?.label ?? "Monday";
    return `Every ${wd} · ${routine.timeHm} Irish time`;
  }
  return `Monthly on day ${routine.dayOfMonth} · ${routine.timeHm} Irish time`;
}
