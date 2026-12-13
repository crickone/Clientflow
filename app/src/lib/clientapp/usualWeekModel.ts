import { addDays, isoWeekday } from "@/lib/trainingProgress";

export interface HistoryBooking {
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  name: string;
  status: string;
}

export interface UpcomingCandidate {
  id: number;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string;
  name: string;
  instructor: string | null;
  location: string | null;
  color: string;
  capacity: number;
  filled: number;
  booked: boolean;
  status: string;
  requiresCredit: boolean;
}

export interface UsualSlot {
  sessionId: number;
  name: string;
  date: string; // YYYY-MM-DD
  weekday: number; // 1 = Mon .. 7 = Sun
  startTime: string; // HH:mm
  endTime: string;
  instructor: string | null;
  location: string | null;
  color: string;
  spotsLeft: number;
  recentHits: number;
  lastWeekHit: boolean;
  requiresCredit: boolean;
}

function normTime(hhmm: string): string {
  return hhmm.trim().slice(0, 5);
}

function normName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Pure detector for "Same as last week" / "Your usual week" rebooking:
 * inspects the member's last 28 days of non-cancelled bookings, learns their
 * recurring weekday + time (+ class name) slots, and matches open, unbooked,
 * future sessions over the next 7 days.
 */
export function pickUsualWeekSlots(opts: {
  history: readonly HistoryBooking[];
  upcoming: readonly UpcomingCandidate[];
  todayIso: string;
  nowHHMM: string;
  maxSlots?: number;
}): UsualSlot[] {
  const { history, upcoming, todayIso, nowHHMM, maxSlots = 4 } = opts;
  const windowStart = addDays(todayIso, -28);
  const lastWeekStart = addDays(todayIso, -7);
  const horizonEnd = addDays(todayIso, 7);

  const exactStats = new Map<string, { hits: number; lastWeek: boolean }>();
  const timeStats = new Map<string, { hits: number; lastWeek: boolean }>();

  for (const h of history) {
    if (h.status === "cancelled" || h.status === "no_show") continue;
    if (h.date < windowStart || h.date > todayIso) continue;
    const wd = isoWeekday(h.date);
    const t = normTime(h.startTime);
    const n = normName(h.name);
    const isLastWeek = h.date >= lastWeekStart;

    const ek = `${wd}|${t}|${n}`;
    const eCur = exactStats.get(ek) ?? { hits: 0, lastWeek: false };
    eCur.hits += 1;
    if (isLastWeek) eCur.lastWeek = true;
    exactStats.set(ek, eCur);

    const tk = `${wd}|${t}`;
    const tCur = timeStats.get(tk) ?? { hits: 0, lastWeek: false };
    tCur.hits += 1;
    if (isLastWeek) tCur.lastWeek = true;
    timeStats.set(tk, tCur);
  }

  if (exactStats.size === 0) return [];

  // Score each eligible upcoming session; dedupe if two classes sit at the same date+time.
  const bestBySlot = new Map<string, { slot: UsualSlot; score: number }>();

  for (const c of upcoming) {
    if (c.status !== "scheduled" || c.booked) continue;
    if (c.filled >= c.capacity) continue;
    if (c.date < todayIso || c.date > horizonEnd) continue;
    const t = normTime(c.startTime);
    if (c.date === todayIso && t <= normTime(nowHHMM)) continue;

    const wd = isoWeekday(c.date);
    const exact = exactStats.get(`${wd}|${t}|${normName(c.name)}`);
    const byTime = timeStats.get(`${wd}|${t}`);

    // Qualifies if matched last week (1-tap "same as last week") OR attended/booked 2+ times in 4 weeks.
    const match = exact ?? (byTime && (byTime.lastWeek || byTime.hits >= 2) ? byTime : null);
    if (!match) continue;
    if (!match.lastWeek && match.hits < 2) continue;

    const score = (exact ? 100 : 50) + (match.lastWeek ? 25 : 0) + match.hits * 10;
    const slotKey = `${c.date}|${t}`;
    const existing = bestBySlot.get(slotKey);
    if (existing && existing.score >= score) continue;

    bestBySlot.set(slotKey, {
      score,
      slot: {
        sessionId: c.id,
        name: c.name,
        date: c.date,
        weekday: wd,
        startTime: t,
        endTime: normTime(c.endTime),
        instructor: c.instructor,
        location: c.location,
        color: c.color,
        spotsLeft: Math.max(0, c.capacity - c.filled),
        recentHits: match.hits,
        lastWeekHit: match.lastWeek,
        requiresCredit: c.requiresCredit,
      },
    });
  }

  return [...bestBySlot.values()]
    .map((v) => v.slot)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
    .slice(0, maxSlots);
}
