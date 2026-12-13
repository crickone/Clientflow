// Pure monthly "Wrapped" recap calculations & copy selection.
// Shared between server aggregator (monthlyRecap.ts) and client card UI.

export interface RecapStatTile {
  label: string;
  value: string;
  sub?: string;
}

export interface MonthlyRecap {
  monthKey: string; // "YYYY-MM"
  monthLabel: string; // "December 2026"
  shortMonth: string; // "DEC 2026"
  isCurrentMonth: boolean;
  businessName: string;
  memberFirstName: string;
  totalSessions: number;
  classesAttended: number;
  appointmentsCompleted: number;
  workoutsCompleted: number;
  activeDays: number;
  totalVolumeKg: number;
  setsLogged: number;
  prsCount: number;
  topLift: { name: string; weightKg: number; reps: number } | null;
  bestStreakWeeks: number;
  favouriteClass: string | null;
  peakDayLabel: string | null;
  proteinTargetDays: number;
  mealsLoggedDays: number;
  habitConsistencyPct: number | null;
  headline: string;
  subline: string;
  heroNumber: string;
  heroCaption: string;
  tiles: RecapStatTile[];
  highlights: string[];
  availableMonths: Array<{ key: string; label: string }>;
}

export interface MonthlyRecapTeaser {
  monthKey: string;
  monthLabel: string;
  shortMonth: string;
  totalSessions: number;
  activeDays: number;
  headline: string;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MONTH_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const WEEKDAY_PLURAL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export function isValidMonthKey(v: string | undefined | null): v is string {
  return Boolean(v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v));
}

export function monthBounds(monthKey: string): { start: string; end: string } {
  const [y, m] = monthKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${monthKey}-01`,
    end: `${monthKey}-${String(lastDay).padStart(2, "0")}`,
  };
}

export function prevMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return `${MONTH_NAMES[(m ?? 1) - 1] ?? ""} ${y}`;
}

export function formatShortMonth(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return `${MONTH_SHORT[(m ?? 1) - 1] ?? ""} ${y}`;
}

export function weekdayPluralFromIso(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return WEEKDAY_PLURAL[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? "";
}

/**
 * Pick the default month to show in Wrapped:
 *  - During the first 7 days of a new month, if last month had activity, lead
 *    with the freshly completed month!
 *  - Otherwise lead with the current month if active, else the most recent active month.
 */
export function pickDefaultRecapMonth(todayIso: string, activeMonthsDesc: readonly string[]): string {
  const currentMonth = todayIso.slice(0, 7);
  const dayOfMonth = Number(todayIso.slice(8, 10));
  const previous = prevMonthKey(currentMonth);
  const activeSet = new Set(activeMonthsDesc);

  if (dayOfMonth <= 7 && activeSet.has(previous)) {
    return previous;
  }
  if (activeSet.has(currentMonth)) {
    return currentMonth;
  }
  return activeMonthsDesc[0] ?? currentMonth;
}

export function formatVolumeLabel(kg: number): string {
  const rounded = Math.round(kg);
  if (rounded >= 10_000) {
    const tonnes = Math.round((rounded / 1000) * 10) / 10;
    return `${tonnes.toLocaleString("en-IE")} t`;
  }
  return `${rounded.toLocaleString("en-IE")} kg`;
}

export interface RecapMetricsInput {
  monthKey: string;
  currentMonthKey: string;
  businessName: string;
  memberFirstName: string;
  classesAttended: number;
  appointmentsCompleted: number;
  workoutsCompleted: number;
  activeDays: number;
  totalVolumeKg: number;
  setsLogged: number;
  prsCount: number;
  topLift: { name: string; weightKg: number; reps: number } | null;
  bestStreakWeeks: number;
  favouriteClass: string | null;
  peakDayLabel: string | null;
  proteinTargetDays: number;
  mealsLoggedDays: number;
  habitConsistencyPct: number | null;
  availableMonths: Array<{ key: string; label: string }>;
}

/** Pure assembly of the editorial headline, hero stat, top 4 tiles, and highlights. */
export function assembleMonthlyRecap(input: RecapMetricsInput): MonthlyRecap {
  const totalSessions = input.classesAttended + input.appointmentsCompleted + input.workoutsCompleted;
  const isCurrentMonth = input.monthKey === input.currentMonthKey;
  const monthLabel = formatMonthLabel(input.monthKey);
  const shortMonth = formatShortMonth(input.monthKey);

  // Pick hero metric & truthful editorial headline.
  let heroNumber = String(totalSessions);
  let heroCaption = totalSessions === 1 ? "SESSION LOGGED" : "SESSIONS LOGGED";
  let headline =
    totalSessions > 0
      ? `${totalSessions} ${totalSessions === 1 ? "session" : "sessions"} in the bank`
      : `Your ${monthLabel} is wide open`;
  let subline =
    input.activeDays > 0
      ? `Showed up across ${input.activeDays} active ${input.activeDays === 1 ? "day" : "days"}${isCurrentMonth ? " so far" : ""}.`
      : "Book a class or log a workout to start building your monthly card.";

  if (totalSessions === 0 && input.mealsLoggedDays > 0) {
    heroNumber = String(input.mealsLoggedDays);
    heroCaption = input.mealsLoggedDays === 1 ? "DAY TRACKED" : "DAYS TRACKED";
    headline = `${input.mealsLoggedDays} ${input.mealsLoggedDays === 1 ? "day" : "days"} of nutrition tracked`;
    subline =
      input.proteinTargetDays > 0
        ? `Hit your protein target on ${input.proteinTargetDays} ${input.proteinTargetDays === 1 ? "day" : "days"}.`
        : "Consistent tracking builds momentum.";
  } else if (input.prsCount >= 3) {
    headline = `${input.prsCount} personal bests in ${monthLabel.split(" ")[0]}`;
    subline =
      input.totalVolumeKg > 0
        ? `${formatVolumeLabel(input.totalVolumeKg)} moved across ${totalSessions} ${totalSessions === 1 ? "session" : "sessions"}.`
        : subline;
  } else if (input.totalVolumeKg >= 15_000 && input.workoutsCompleted >= 4) {
    heroNumber = formatVolumeLabel(input.totalVolumeKg);
    heroCaption = "TOTAL VOLUME MOVED";
    headline = `${formatVolumeLabel(input.totalVolumeKg)} lifted`;
    subline = `Across ${input.workoutsCompleted} workouts and ${input.setsLogged} sets.`;
  } else if (input.classesAttended >= 8 && input.workoutsCompleted === 0) {
    heroNumber = String(input.classesAttended);
    heroCaption = "CLASSES ATTENDED";
    headline = `${input.classesAttended} classes completed`;
    subline = input.favouriteClass
      ? `Most frequent class: ${input.favouriteClass}.`
      : subline;
  }

  // Up to 4 high-signal non-zero stat tiles for the 2x2 story grid.
  const tiles: RecapStatTile[] = [];
  if (input.classesAttended > 0) {
    tiles.push({ label: "Classes", value: String(input.classesAttended) });
  }
  if (input.workoutsCompleted > 0) {
    tiles.push({ label: "Workouts", value: String(input.workoutsCompleted) });
  }
  if (input.appointmentsCompleted > 0) {
    tiles.push({ label: "Sessions", value: String(input.appointmentsCompleted) });
  }
  if (input.totalVolumeKg > 0) {
    tiles.push({ label: "Volume", value: formatVolumeLabel(input.totalVolumeKg) });
  }
  if (input.prsCount > 0) {
    tiles.push({ label: "New PRs", value: String(input.prsCount) });
  }
  if (input.bestStreakWeeks > 0) {
    tiles.push({ label: "Streak", value: `${input.bestStreakWeeks}w` });
  }
  if (input.proteinTargetDays > 0) {
    tiles.push({ label: "Protein hits", value: `${input.proteinTargetDays}d` });
  }
  if (input.habitConsistencyPct !== null && input.habitConsistencyPct > 0) {
    tiles.push({ label: "Habits", value: `${input.habitConsistencyPct}%` });
  }
  if (tiles.length < 4 && input.activeDays > 0 && !tiles.some((t) => t.label === "Active days")) {
    tiles.push({ label: "Active days", value: String(input.activeDays) });
  }

  // Clean bottom highlights (up to 2).
  const highlights: string[] = [];
  if (input.topLift) {
    const w = Number.isInteger(input.topLift.weightKg)
      ? String(input.topLift.weightKg)
      : input.topLift.weightKg.toFixed(1);
    highlights.push(`Top lift: ${input.topLift.name} · ${w} kg × ${input.topLift.reps}`);
  }
  if (input.favouriteClass) {
    highlights.push(`Favourite class: ${input.favouriteClass}`);
  }
  if (input.peakDayLabel && highlights.length < 2) {
    highlights.push(`Most consistent: ${input.peakDayLabel}`);
  }

  return {
    monthKey: input.monthKey,
    monthLabel,
    shortMonth,
    isCurrentMonth,
    businessName: input.businessName.trim() || "Adonis",
    memberFirstName: input.memberFirstName.trim(),
    totalSessions,
    classesAttended: input.classesAttended,
    appointmentsCompleted: input.appointmentsCompleted,
    workoutsCompleted: input.workoutsCompleted,
    activeDays: input.activeDays,
    totalVolumeKg: Math.round(input.totalVolumeKg),
    setsLogged: input.setsLogged,
    prsCount: input.prsCount,
    topLift: input.topLift,
    bestStreakWeeks: input.bestStreakWeeks,
    favouriteClass: input.favouriteClass,
    peakDayLabel: input.peakDayLabel,
    proteinTargetDays: input.proteinTargetDays,
    mealsLoggedDays: input.mealsLoggedDays,
    habitConsistencyPct: input.habitConsistencyPct,
    headline,
    subline,
    heroNumber,
    heroCaption,
    tiles: tiles.slice(0, 4),
    highlights: highlights.slice(0, 2),
    availableMonths: input.availableMonths,
  };
}
