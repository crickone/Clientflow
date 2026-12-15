import "server-only";

import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  appointments,
  classSessions,
  clients,
  mealLogs,
  sessionBookings,
  workoutSessionExercises,
  workoutSessions,
  workoutSetLogs,
} from "@/lib/db/schema";
import { businessContact } from "@/lib/agreements";
import { clientHabitView } from "@/lib/habits";
import { dailyTarget } from "@/lib/meals";
import { dateKey, weekStreak } from "@/lib/trainingProgress";
import { estimatedMax } from "@/lib/workoutLogModel";
import {
  assembleMonthlyRecap,
  formatMonthLabel,
  formatShortMonth,
  isValidMonthKey,
  monthBounds,
  pickDefaultRecapMonth,
  weekdayPluralFromIso,
  type MonthlyRecap,
  type MonthlyRecapTeaser,
} from "./monthlyRecapModel";

export type { MonthlyRecap, MonthlyRecapTeaser };

/** Collect distinct YYYY-MM keys (newest first, up to 6) where this member had activity. */
function memberActiveMonths(clientId: number, currentMonthKey: string): string[] {
  const months = new Set<string>();

  const classDates = db
    .select({ date: classSessions.date })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(and(eq(sessionBookings.clientId, clientId), eq(sessionBookings.status, "attended")))
    .all();
  for (const r of classDates) if (r.date.length >= 7) months.add(r.date.slice(0, 7));

  const apptDates = db
    .select({ date: appointments.date })
    .from(appointments)
    .where(and(eq(appointments.clientId, clientId), eq(appointments.status, "completed")))
    .all();
  for (const r of apptDates) if (r.date.length >= 7) months.add(r.date.slice(0, 7));

  const workoutRows = db
    .select({ finishedAt: workoutSessions.finishedAt })
    .from(workoutSessions)
    .where(and(eq(workoutSessions.clientId, clientId), isNotNull(workoutSessions.finishedAt)))
    .all();
  for (const r of workoutRows) {
    if (r.finishedAt) months.add(dateKey(r.finishedAt).slice(0, 7));
  }

  const mealDates = db
    .select({ day: mealLogs.day })
    .from(mealLogs)
    .where(eq(mealLogs.clientId, clientId))
    .all();
  for (const r of mealDates) if (r.day.length >= 7) months.add(r.day.slice(0, 7));

  return [...months]
    .filter((m) => m <= currentMonthKey)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 6);
}

/**
 * Build the member's truthful End-of-Month "Wrapped" recap for `requestedMonth`
 * (or the smartest default month when omitted).
 */
export function buildMonthlyRecap(
  clientId: number,
  requestedMonth?: string | null,
  nowMs: number = Date.now(),
  precomputedActiveMonths?: string[],
): MonthlyRecap {
  const today = dateKey(nowMs);
  const currentMonthKey = today.slice(0, 7);
  const activeMonths = precomputedActiveMonths ?? memberActiveMonths(clientId, currentMonthKey);
  const monthKey = isValidMonthKey(requestedMonth)
    ? requestedMonth
    : pickDefaultRecapMonth(today, activeMonths);
  const { start, end } = monthBounds(monthKey);

  const client = db
    .select({ firstName: clients.firstName })
    .from(clients)
    .where(eq(clients.id, clientId))
    .get();
  const businessName = businessContact().name;

  const activeDaySet = new Set<string>();
  const streakTimestamps: number[] = [];

  // 1. Classes attended in month.
  const attendedClasses = db
    .select({
      date: classSessions.date,
      startTime: classSessions.startTime,
      name: classSessions.name,
    })
    .from(sessionBookings)
    .innerJoin(classSessions, eq(classSessions.id, sessionBookings.sessionId))
    .where(
      and(
        eq(sessionBookings.clientId, clientId),
        eq(sessionBookings.status, "attended"),
        gte(classSessions.date, start),
        lte(classSessions.date, end),
      ),
    )
    .all();

  const classCounts = new Map<string, number>();
  const slotCounts = new Map<string, number>();
  for (const c of attendedClasses) {
    activeDaySet.add(c.date);
    streakTimestamps.push(Date.parse(`${c.date}T12:00:00Z`));
    classCounts.set(c.name, (classCounts.get(c.name) ?? 0) + 1);
    const slotLabel = `${weekdayPluralFromIso(c.date)} · ${c.startTime.slice(0, 5)}`;
    slotCounts.set(slotLabel, (slotCounts.get(slotLabel) ?? 0) + 1);
  }
  const favouriteClass =
    [...classCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  const topSlot = [...slotCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const peakDayLabel = topSlot && topSlot[1] >= 2 ? topSlot[0] : null;

  // 2. Completed 1-on-1 appointments in month.
  const completedAppts = db
    .select({ date: appointments.date })
    .from(appointments)
    .where(
      and(
        eq(appointments.clientId, clientId),
        eq(appointments.status, "completed"),
        gte(appointments.date, start),
        lte(appointments.date, end),
      ),
    )
    .all();
  for (const a of completedAppts) {
    activeDaySet.add(a.date);
    streakTimestamps.push(Date.parse(`${a.date}T12:00:00Z`));
  }

  // 3. Completed workouts + volume + PRs.
  const allFinished = db
    .select({ id: workoutSessions.id, finishedAt: workoutSessions.finishedAt })
    .from(workoutSessions)
    .where(and(eq(workoutSessions.clientId, clientId), isNotNull(workoutSessions.finishedAt)))
    .all();

  const monthSessionIds: number[] = [];
  const priorSessionIds: number[] = [];
  for (const s of allFinished) {
    if (!s.finishedAt) continue;
    const d = dateKey(s.finishedAt);
    if (d >= start && d <= end) {
      monthSessionIds.push(s.id);
      activeDaySet.add(d);
      streakTimestamps.push(s.finishedAt);
    } else if (d < start) {
      priorSessionIds.push(s.id);
    }
  }

  let totalVolumeKg = 0;
  let setsLogged = 0;
  let topLift: { name: string; weightKg: number; reps: number } | null = null;
  let topLiftScore = 0;
  const monthBestByEx = new Map<string, number>();

  if (monthSessionIds.length > 0) {
    const exRows = db
      .select({
        id: workoutSessionExercises.id,
        exerciseKey: workoutSessionExercises.exerciseKey,
        name: workoutSessionExercises.name,
      })
      .from(workoutSessionExercises)
      .where(inArray(workoutSessionExercises.sessionId, monthSessionIds))
      .all();
    const exIds = exRows.map((e) => e.id);
    const exById = new Map(exRows.map((e) => [e.id, e]));
    const setRows = exIds.length
      ? db
          .select({
            sessionExerciseId: workoutSetLogs.sessionExerciseId,
            weightKg: workoutSetLogs.weightKg,
            reps: workoutSetLogs.reps,
            done: workoutSetLogs.done,
          })
          .from(workoutSetLogs)
          .where(inArray(workoutSetLogs.sessionExerciseId, exIds))
          .all()
      : [];

    for (const set of setRows) {
      if (!set.done) continue;
      setsLogged += 1;
      const w = set.weightKg ?? 0;
      const r = set.reps ?? 0;
      if (w > 0 && r > 0) {
        totalVolumeKg += w * r;
        const est = estimatedMax(w, r);
        const ex = exById.get(set.sessionExerciseId);
        if (ex && est > 0) {
          const prevBest = monthBestByEx.get(ex.exerciseKey) ?? 0;
          if (est > prevBest) monthBestByEx.set(ex.exerciseKey, est);
          if (est > topLiftScore) {
            topLiftScore = est;
            topLift = { name: ex.name, weightKg: w, reps: r };
          }
        }
      }
    }
  }

  // PR count: lifts whose best e1RM in this month beat all prior completed sessions.
  let prsCount = 0;
  if (monthBestByEx.size > 0 && priorSessionIds.length > 0) {
    const priorExRows = db
      .select({
        id: workoutSessionExercises.id,
        exerciseKey: workoutSessionExercises.exerciseKey,
      })
      .from(workoutSessionExercises)
      .where(inArray(workoutSessionExercises.sessionId, priorSessionIds))
      .all();
    const relevantEx = priorExRows.filter((e) => monthBestByEx.has(e.exerciseKey));
    const priorExById = new Map(relevantEx.map((e) => [e.id, e.exerciseKey]));
    const priorSets = relevantEx.length
      ? db
          .select({
            sessionExerciseId: workoutSetLogs.sessionExerciseId,
            weightKg: workoutSetLogs.weightKg,
            reps: workoutSetLogs.reps,
            done: workoutSetLogs.done,
          })
          .from(workoutSetLogs)
          .where(inArray(workoutSetLogs.sessionExerciseId, relevantEx.map((e) => e.id)))
          .all()
      : [];
    const priorBestByEx = new Map<string, number>();
    for (const set of priorSets) {
      if (!set.done) continue;
      const w = set.weightKg ?? 0;
      const r = set.reps ?? 0;
      if (w <= 0 || r <= 0) continue;
      const key = priorExById.get(set.sessionExerciseId);
      if (!key) continue;
      const est = estimatedMax(w, r);
      if (est > (priorBestByEx.get(key) ?? 0)) priorBestByEx.set(key, est);
    }
    for (const [key, mBest] of monthBestByEx) {
      const prev = priorBestByEx.get(key);
      if (prev !== undefined && mBest > prev + 0.25) prsCount += 1;
    }
  }

  // 4. Meals & protein hits in month.
  const meals = db
    .select({ day: mealLogs.day, protein: mealLogs.protein })
    .from(mealLogs)
    .where(and(eq(mealLogs.clientId, clientId), gte(mealLogs.day, start), lte(mealLogs.day, end)))
    .all();
  const proteinByDay = new Map<string, number>();
  for (const m of meals) {
    proteinByDay.set(m.day, (proteinByDay.get(m.day) ?? 0) + (m.protein ?? 0));
  }
  const mealsLoggedDays = proteinByDay.size;
  const target = dailyTarget(clientId);
  let proteinTargetDays = 0;
  if (target && target.protein > 0) {
    const threshold = target.protein * 0.9;
    for (const p of proteinByDay.values()) {
      if (p >= threshold) proteinTargetDays += 1;
    }
  }

  // 5. Habits rate (when habits are configured and ticked).
  let habitConsistencyPct: number | null = null;
  try {
    const hv = clientHabitView(clientId);
    if (hv && hv.everTicked && hv.habits.length > 0) {
      const monthDays = hv.days.filter((d) => d.day >= start && d.day <= end && d.day <= today);
      if (monthDays.length > 0) {
        const possible = monthDays.length * hv.habits.length;
        const done = monthDays.reduce((sum, d) => sum + d.done, 0);
        if (done > 0 && possible > 0) {
          habitConsistencyPct = Math.round((done / possible) * 100);
        }
      }
    }
  } catch {
    habitConsistencyPct = null;
  }

  // 6. Weekly streak (anchored to end of the selected month or now if current month).
  const streakAnchorMs =
    monthKey === currentMonthKey ? nowMs : Date.parse(`${end}T23:59:59Z`);
  const bestStreakWeeks = weekStreak(streakTimestamps, streakAnchorMs);

  const monthChoices = activeMonths.includes(monthKey)
    ? activeMonths
    : [monthKey, ...activeMonths].sort((a, b) => b.localeCompare(a)).slice(0, 6);

  return assembleMonthlyRecap({
    monthKey,
    currentMonthKey,
    businessName,
    memberFirstName: client?.firstName ?? "",
    classesAttended: attendedClasses.length,
    appointmentsCompleted: completedAppts.length,
    workoutsCompleted: monthSessionIds.length,
    activeDays: activeDaySet.size,
    totalVolumeKg,
    setsLogged,
    prsCount,
    topLift,
    bestStreakWeeks,
    favouriteClass,
    peakDayLabel,
    proteinTargetDays,
    mealsLoggedDays,
    habitConsistencyPct,
    availableMonths: monthChoices.map((k) => ({ key: k, label: formatMonthLabel(k) })),
  });
}

/** Compact Home teaser: returns null until the member has at least 1 active day in the default recap month. */
export function monthlyRecapTeaser(
  clientId: number,
  nowMs: number = Date.now(),
): MonthlyRecapTeaser | null {
  const today = dateKey(nowMs);
  const currentMonthKey = today.slice(0, 7);
  const activeMonths = memberActiveMonths(clientId, currentMonthKey);
  if (activeMonths.length === 0) return null;

  const targetMonth = pickDefaultRecapMonth(today, activeMonths);
  const recap = buildMonthlyRecap(clientId, targetMonth, nowMs, activeMonths);
  if (recap.totalSessions === 0 && recap.mealsLoggedDays === 0) return null;

  return {
    monthKey: recap.monthKey,
    monthLabel: recap.monthLabel,
    shortMonth: formatShortMonth(recap.monthKey),
    totalSessions: recap.totalSessions,
    activeDays: recap.activeDays,
    headline: recap.headline,
  };
}
