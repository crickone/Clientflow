/**
 * What the Timetable shows for a URL. Pure (no db), so the page and its tests
 * share it.
 *
 *   ?view=week          the week grid, on every screen
 *   ?view=day           one day: the time grid on wide screens, the class
 *                       rows (components/classes/ClassRow) on phones
 *   no view             "auto": the week grid on wide screens, one day's
 *                       class rows on phones (decided in CSS, so there is no
 *                       flash of the wrong view)
 *
 * The loaded week always holds the day shown, so a day view never asks for a
 * day outside the sessions on the page.
 */
export type TimetableMode = "week" | "day" | "auto";

export interface TimetableUrlParams {
  week?: string;
  view?: string;
  day?: string;
  session?: string;
}

export interface TimetableUrlState {
  mode: TimetableMode;
  /** Monday of the week whose sessions are loaded. */
  weekStart: string;
  /** The day the day view (or the phone list in auto) shows; inside the loaded week. */
  dayIso: string;
  /** From ?session=<id>: open that class's booking list on arrival. */
  initialSessionId: number | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function validIso(s: string | undefined): string | null {
  if (!s || !ISO.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday on/before the given date. */
export function mondayOf(iso: string): string {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0=Sun
  return addDays(iso, -((dow + 6) % 7));
}

function inWeek(iso: string, weekStart: string): boolean {
  return iso >= weekStart && iso <= addDays(weekStart, 6);
}

export function resolveTimetableUrl(params: TimetableUrlParams, today: string): TimetableUrlState {
  const day = validIso(params.day);
  const week = validIso(params.week);
  const sessionParam = Number.parseInt(params.session ?? "", 10);
  const initialSessionId = Number.isInteger(sessionParam) && sessionParam > 0 ? sessionParam : null;

  if (params.view === "day") {
    // The day decides the week (a ?week= that disagrees is ignored).
    const dayIso = day ?? today;
    return { mode: "day", weekStart: mondayOf(dayIso), dayIso, initialSessionId };
  }

  const mode: TimetableMode = params.view === "week" ? "week" : "auto";
  const weekStart = mondayOf(week ?? day ?? today);
  const dayIso = day && inWeek(day, weekStart) ? day : inWeek(today, weekStart) ? today : weekStart;
  return { mode, weekStart, dayIso, initialSessionId };
}
