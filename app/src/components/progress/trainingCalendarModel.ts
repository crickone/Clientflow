import { addDays, mondayOf } from "@/lib/trainingProgress";

export type CalendarDayKind = "none" | "workout" | "class" | "both";

export interface CalendarDay {
  date: string;
  /** 1 = Monday ... 7 = Sunday. */
  weekday: number;
  isToday: boolean;
  isFuture: boolean;
  workouts: string[];
  classes: string[];
  kind: CalendarDayKind;
  total: number;
}

export interface CalendarWeekColumn {
  weekStart: string;
  /** Short month label shown above the first week column where that month begins. */
  monthLabel: string | null;
  days: CalendarDay[];
  activeDays: number;
}

export interface CalendarStats {
  activeDays: number;
  totalSessions: number;
  totalWorkouts: number;
  totalClasses: number;
  activeWeeks: number;
  totalWeeks: number;
  thisWeekDays: number;
}

export interface TrainingCalendarData {
  todayKey: string;
  startDate: string;
  columns: CalendarWeekColumn[];
  stats: CalendarStats;
}

function monthShort(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-IE", {
    month: "short",
    timeZone: "UTC",
  });
}

/**
 * Pure builder for the 12-week Mon to Sun training calendar grid.
 * Maps every logged workout and attended class onto its exact Irish calendar day
 * with zero visual scaling distortion.
 */
export function buildTrainingCalendar(input: {
  todayKey: string;
  weeks?: number;
  workouts: { date: string; title: string }[];
  classes: { date: string; name: string }[];
}): TrainingCalendarData {
  const weeks = Math.max(1, input.weeks ?? 12);
  const thisMonday = mondayOf(input.todayKey);
  const startDate = addDays(thisMonday, -7 * (weeks - 1));

  const workoutsByDate = new Map<string, string[]>();
  for (const w of input.workouts) {
    if (w.date < startDate || w.date > input.todayKey) continue;
    const arr = workoutsByDate.get(w.date) ?? [];
    arr.push(w.title || "Workout");
    workoutsByDate.set(w.date, arr);
  }

  const classesByDate = new Map<string, string[]>();
  for (const c of input.classes) {
    if (c.date < startDate || c.date > input.todayKey) continue;
    const arr = classesByDate.get(c.date) ?? [];
    arr.push(c.name || "Class");
    classesByDate.set(c.date, arr);
  }

  const columns: CalendarWeekColumn[] = [];
  let prevMonth = "";
  let activeDays = 0;
  let totalWorkouts = 0;
  let totalClasses = 0;
  let activeWeeks = 0;

  for (let w = 0; w < weeks; w++) {
    const weekStart = addDays(startDate, w * 7);
    // Label the month on the column containing the 1st of a month, or on column 0.
    const days: CalendarDay[] = [];
    let weekActiveDays = 0;
    let monthForCol: string | null = null;

    for (let d = 0; d < 7; d++) {
      const date = addDays(weekStart, d);
      const isFuture = date > input.todayKey;
      const isToday = date === input.todayKey;
      const dayWorkouts = isFuture ? [] : (workoutsByDate.get(date) ?? []);
      const dayClasses = isFuture ? [] : (classesByDate.get(date) ?? []);
      const hasW = dayWorkouts.length > 0;
      const hasC = dayClasses.length > 0;
      const kind: CalendarDayKind =
        hasW && hasC ? "both" : hasW ? "workout" : hasC ? "class" : "none";

      if (kind !== "none") {
        weekActiveDays++;
        activeDays++;
      }
      totalWorkouts += dayWorkouts.length;
      totalClasses += dayClasses.length;

      const mo = date.slice(0, 7);
      if (w === 0 && d === 0) {
        prevMonth = mo;
        monthForCol = monthShort(date);
      } else if (mo !== prevMonth && date.endsWith("-01")) {
        prevMonth = mo;
        monthForCol = monthShort(date);
      }

      days.push({
        date,
        weekday: d + 1,
        isToday,
        isFuture,
        workouts: dayWorkouts,
        classes: dayClasses,
        kind,
        total: dayWorkouts.length + dayClasses.length,
      });
    }

    if (weekActiveDays > 0) activeWeeks++;
    columns.push({
      weekStart,
      monthLabel: monthForCol,
      days,
      activeDays: weekActiveDays,
    });
  }

  return {
    todayKey: input.todayKey,
    startDate,
    columns,
    stats: {
      activeDays,
      totalSessions: totalWorkouts + totalClasses,
      totalWorkouts,
      totalClasses,
      activeWeeks,
      totalWeeks: weeks,
      thisWeekDays: columns[columns.length - 1]?.activeDays ?? 0,
    },
  };
}
