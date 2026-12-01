import "server-only";

import { readKey } from "@/lib/settings";
import { offer } from "./bookingRules";
import { dayPlans } from "./bookingRulesRepo";
import { hmToMin, minToHm } from "./clock";
import { spreadSlots, type FreeSlot } from "./freeSlots";

/**
 * "What times can I offer this lead?" — the diary side of the lead engine.
 *
 * The rules are the Booking rules' (./bookingRules): every day in the window
 * gets a day plan, loaded ONCE for the whole window (./bookingRulesRepo
 * `dayPlans`), and `offer` lists its free starts. That is the same `check`
 * the booking path runs, so a slot offered here is a slot `book_consultation`
 * accepts. The closing rule and the daily treatment limits are never
 * overridden here: only staff on the booking screen can book past them.
 * `book_consultation` still re-checks inside its transaction, which catches a
 * diary that moved between offering and booking.
 *
 * Time zone: every date here is a Europe/Dublin calendar date, never the
 * server's (Railway runs UTC, the clinic does not). See @/lib/billing/dates
 * for the same treatment in billing.
 */

const DUBLIN_YMD = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Dublin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const DUBLIN_HM = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Dublin",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export interface ConsultationConfig {
  /** How long a consultation runs. */
  durationMinutes: number;
  /** Candidate start times land on this grid, unless the first therapy has its own start pattern (./slotPattern). */
  granularityMinutes: number;
  /** Never offer a slot sooner than this from now — nobody books a 4pm at 3:55. */
  leadMinutes: number;
  /** How far ahead to look. */
  horizonDays: number;
  /** Therapies a consultation occupies. Empty means it uses no room or machine, which is wrong for a single-room clinic. */
  therapyIds: number[];
}

const DEFAULTS: ConsultationConfig = {
  durationMinutes: 20,
  granularityMinutes: 15,
  leadMinutes: 120,
  horizonDays: 14,
  therapyIds: [],
};

/** Per-tenant overrides, all optional, all read from the same settings table the rest of the app uses. */
export function consultationConfig(): ConsultationConfig {
  return {
    durationMinutes: Number(readKey("consultation_minutes", DEFAULTS.durationMinutes)),
    granularityMinutes: Number(readKey("consultation_granularity_minutes", DEFAULTS.granularityMinutes)),
    leadMinutes: Number(readKey("consultation_lead_minutes", DEFAULTS.leadMinutes)),
    horizonDays: Number(readKey("consultation_horizon_days", DEFAULTS.horizonDays)),
    therapyIds: readKey<number[]>("consultation_therapy_ids", DEFAULTS.therapyIds),
  };
}

/** Add `n` days to an ISO date without going near local-time Date parsing. */
function addDays(dateIso: string, n: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d) + n * 86_400_000;
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export interface AvailabilityWindow {
  /** Free slots, earliest first. */
  slots: FreeSlot[];
  /** What the caller asked for, so a message can say "20 minutes". */
  config: ConsultationConfig;
}

/**
 * Free slots across the configured horizon.
 *
 * `now` is injectable so a caller (and a test) can pin the clock; it defaults
 * to the real one.
 */
export function findFreeSlots(opts: { limit?: number; maxPerDay?: number; now?: Date } = {}): AvailabilityWindow {
  const config = consultationConfig();
  const now = opts.now ?? new Date();
  const limit = opts.limit ?? 24;

  const today = DUBLIN_YMD.format(now);
  const [nowH, nowM] = DUBLIN_HM.format(now).split(":").map(Number);
  const earliestMin = nowH * 60 + nowM + config.leadMinutes;

  // The lead time can push past midnight; roll the floor onto the right day
  // rather than offering nothing today and everything tomorrow at 00:00.
  let earliestDate = today;
  let earliestMinOnDay = earliestMin;
  while (earliestMinOnDay >= 24 * 60) {
    earliestMinOnDay -= 24 * 60;
    earliestDate = addDays(earliestDate, 1);
  }

  const lastDate = addDays(today, Math.max(1, config.horizonDays));
  const dates: string[] = [];
  for (let i = 0; ; i++) {
    const date = addDays(earliestDate, i);
    if (date > lastDate) break;
    dates.push(date);
  }

  const slots: FreeSlot[] = [];
  if (!(config.durationMinutes > 0) || limit <= 0) return { slots, config };
  for (const plan of dayPlans(dates)) {
    if (slots.length >= limit) break;
    const day = offer(plan, {
      therapyIds: config.therapyIds,
      durationMinutes: config.durationMinutes,
      stepMinutes: config.granularityMinutes,
      fromMin: plan.date === earliestDate ? earliestMinOnDay : undefined,
    });
    let onThisDay = 0;
    for (const t of day.times) {
      if (!t.free) continue;
      // At most `maxPerDay` a day, so three offers don't all land on Tuesday.
      if (slots.length >= limit || (opts.maxPerDay != null && onThisDay >= opts.maxPerDay)) break;
      slots.push({ date: plan.date, startTime: t.time, endTime: minToHm(hmToMin(t.time) + config.durationMinutes) });
      onThisDay++;
    }
  }
  return { slots, config };
}

/**
 * The two or three slots to actually put in a message, spread across days.
 * This is what `offer_slots` hands the model — never the raw diary.
 */
export function offerableSlots(count = 2, now?: Date): AvailabilityWindow {
  const { slots, config } = findFreeSlots({ limit: 24, maxPerDay: 3, now });
  return { slots: spreadSlots(slots, count), config };
}
