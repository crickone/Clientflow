import { addDays } from "@/lib/trainingProgress";

export interface MissedSessionInfo {
  bookingId: number;
  clientId: number;
  sessionId: number;
  name: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
}

export interface ReplacementCandidate {
  id: number;
  name: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string;
  instructor: string | null;
  location: string | null;
  capacity: number;
  filled: number;
  alreadyBooked: boolean;
  status: string;
}

export interface ReplacementPick {
  sessionId: number;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  instructor: string | null;
  spotsLeft: number;
  sameDay: boolean;
}

function normTime(hhmm: string): string {
  return hhmm.trim().slice(0, 5);
}

function normName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Convert a Dublin calendar date + HH:mm to approximate epoch ms (good to
 * within 1h DST transitions; used strictly for the 2h–8h recovery window).
 */
export function dublinLocalToUtcMs(dateIso: string, hhmm: string): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  const [hh, mm] = normTime(hhmm).split(":").map(Number);
  // Resolve exact Europe/Dublin offset on that date by formatting a UTC probe.
  const utcGuess = Date.UTC(y, (m || 1) - 1, d || 1, hh || 0, mm || 0);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Dublin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(utcGuess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const zonedAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") === 24 ? 0 : get("hour"), get("minute"));
  const offsetMs = zonedAsUtc - utcGuess;
  return utcGuess - offsetMs;
}

/**
 * True when a missed class started at least `delayMinutes` ago (default 120m = 2h)
 * and no longer than `maxWindowHours` ago (default 8h), so historical no-shows
 * are never sent stale recovery prompts.
 */
export function isMissedRecoveryDue(opts: {
  sessionDate: string;
  sessionStartTime: string;
  nowMs: number;
  delayMinutes?: number;
  maxWindowHours?: number;
}): boolean {
  const { sessionDate, sessionStartTime, nowMs, delayMinutes = 120, maxWindowHours = 8 } = opts;
  const startMs = dublinLocalToUtcMs(sessionDate, sessionStartTime);
  const elapsedMs = nowMs - startMs;
  return elapsedMs >= delayMinutes * 60_000 && elapsedMs <= maxWindowHours * 3_600_000;
}

/**
 * Pick the single best open replacement class later today or tomorrow:
 *   1. Same class name later today
 *   2. Any open class later today
 *   3. Same class name tomorrow
 *   4. Any open class tomorrow
 */
export function findReplacementClass(opts: {
  missed: Pick<MissedSessionInfo, "sessionId" | "name" | "date" | "startTime">;
  upcoming: readonly ReplacementCandidate[];
  todayIso: string;
  nowHHMM: string;
}): ReplacementPick | null {
  const { missed, upcoming, todayIso, nowHHMM } = opts;
  const tomorrow = addDays(todayIso, 1);
  const nowT = normTime(nowHHMM);
  const missedName = normName(missed.name);

  let best: { pick: ReplacementPick; rank: number } | null = null;

  for (const c of upcoming) {
    if (c.id === missed.sessionId) continue;
    if (c.status !== "scheduled" || c.alreadyBooked) continue;
    if (c.filled >= c.capacity) continue;
    if (c.date !== todayIso && c.date !== tomorrow) continue;
    const t = normTime(c.startTime);
    if (c.date === todayIso && t <= nowT) continue;

    const sameDay = c.date === todayIso;
    const sameName = normName(c.name) === missedName;
    const rank = (sameDay ? 0 : 2) + (sameName ? 0 : 1);

    const candidate: ReplacementPick = {
      sessionId: c.id,
      name: c.name,
      date: c.date,
      startTime: t,
      endTime: normTime(c.endTime),
      instructor: c.instructor,
      spotsLeft: Math.max(0, c.capacity - c.filled),
      sameDay,
    };

    if (
      !best ||
      rank < best.rank ||
      (rank === best.rank &&
        (candidate.date < best.pick.date ||
          (candidate.date === best.pick.date && candidate.startTime < best.pick.startTime)))
    ) {
      best = { pick: candidate, rank };
    }
  }

  return best?.pick ?? null;
}

/** Plain, human, friendly 1-tap rebook prompt copy (no hype, no emojis). */
export function buildRecoveryMessage(opts: {
  firstName: string;
  missedName: string;
  missedTime: string;
  replacement: ReplacementPick;
  businessName: string;
  rebookUrl: string;
}): { subject: string; text: string; ctaLabel: string } {
  const name = opts.firstName.trim();
  const hi = name ? `Hi ${name}, ` : "Hi, ";
  const missedT = normTime(opts.missedTime);
  const when = opts.replacement.sameDay ? `today's ${opts.replacement.startTime}` : `tomorrow's ${opts.replacement.startTime}`;
  const targetLabel =
    normName(opts.replacement.name) === normName(opts.missedName)
      ? `${when} ${opts.replacement.name}`
      : `${when} ${opts.replacement.name}`;

  const subject = opts.replacement.sameDay
    ? `Want the ${opts.replacement.startTime} spot instead?`
    : `Grab tomorrow's ${opts.replacement.startTime} ${opts.replacement.name} spot`;

  const text = `${hi}sorry we missed you at ${missedT} ${opts.missedName}. Want to jump into ${targetLabel} instead? Tap once to grab the spot: ${opts.rebookUrl}`;
  const ctaLabel = opts.replacement.sameDay
    ? `Book ${opts.replacement.startTime} today`
    : `Book ${opts.replacement.startTime} tomorrow`;

  return { subject, text, ctaLabel };
}
