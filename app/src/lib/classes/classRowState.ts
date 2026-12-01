/**
 * Where each of a day's classes stands against the clock, for the class rows
 * on the Dashboard (and the Timetable's phone day list):
 *   - "past": it has finished (its end time has gone by);
 *   - "next": the first class still to start;
 *   - "upcoming": everything else, including a class running right now.
 * Times are "HH:mm" strings on the same day, compared as text. Pure.
 */
export type ClassRowState = "past" | "next" | "upcoming";

export interface TimedClass {
  id: number;
  /** Start, "HH:mm". */
  time: string;
  /** End, "HH:mm". Missing means the class is never treated as finished. */
  endTime?: string | null;
}

export function classRowStates(classes: readonly TimedClass[], nowHHMM: string): Map<number, ClassRowState> {
  const out = new Map<number, ClassRowState>();
  let next: TimedClass | null = null;
  for (const c of classes) {
    if (c.time > nowHHMM && (!next || c.time < next.time)) next = c;
  }
  for (const c of classes) {
    if (next && c.id === next.id) out.set(c.id, "next");
    else if (c.endTime && c.endTime <= nowHHMM) out.set(c.id, "past");
    else out.set(c.id, "upcoming");
  }
  return out;
}

/**
 * States for any one day's classes (the Timetable's phone day list): a day
 * gone by is all finished, a later day all plain, today goes by the clock.
 * A cancelled class is dimmed and never "next". With no clock yet (the first
 * render, before the browser knows the time) today has no "next" and nothing
 * finished.
 */
export function dayClassRowStates(
  classes: readonly (TimedClass & { cancelled?: boolean })[],
  dayIso: string,
  todayIso: string,
  nowHHMM: string | null,
): Map<number, ClassRowState> {
  const out = new Map<number, ClassRowState>();
  const live = classes.filter((c) => !c.cancelled);
  const byClock =
    dayIso === todayIso && nowHHMM != null ? classRowStates(live, nowHHMM) : new Map<number, ClassRowState>();
  for (const c of classes) {
    if (c.cancelled || dayIso < todayIso) out.set(c.id, "past");
    else out.set(c.id, byClock.get(c.id) ?? "upcoming");
  }
  return out;
}

/** "HH:mm" in Irish time, for comparing with class times. */
export function dublinHHMM(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Dublin" }).format(at);
}

/** The Timetable link that opens one class's booking list. */
export function classSessionHref(dateIso: string, sessionId: number): string {
  return `/timetable?view=day&day=${dateIso}&session=${sessionId}`;
}
