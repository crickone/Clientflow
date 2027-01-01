"use server";

import { revalidatePath } from "next/cache";
import { headers, type UnsafeUnwrappedHeaders } from "next/headers";
import { z } from "zod";

import { requireClient, switchClientSessionAccount } from "@/lib/clientAuth";
import { assignedWorkoutProgramDetail } from "@/lib/clientApp";
import { bookMemberClass, bookMemberClasses } from "@/lib/clientapp/memberBooking";
import { cancelClientBookingAsMember } from "@/lib/timetable";
import { setScanConsent } from "@/lib/inbody/scans";
import { acceptDocs, businessContact, saveWelcome } from "@/lib/agreements";
import { recordConsent } from "@/lib/marketingConsent";
import { requestCancel, withdrawRequest } from "@/lib/cancellations";
import { saveCheckin } from "@/lib/checkins";
import { setTick } from "@/lib/habits";
import { deleteCycleData, endPeriod, giveCycleConsent, removePeriod, setCycleDay, setCycleNote, startPeriod, updateCycleSettings } from "@/lib/cycle";
import { isDayField } from "@/lib/cycleModel";
import { setPrefs } from "@/lib/push";
import { fireTrigger } from "@/lib/automations";
import { bodyForGoal, clearGoal, setGoal, setManualBody } from "@/lib/goals";
import { isActivityKey, isGoalKey, parseManualBody } from "@/lib/goalsModel";
import { addBodyLog, deleteBodyLog } from "@/lib/bodyLogs";
import { parseBodyLogInput, type BodyLogEntry } from "@/lib/bodyLogsModel";
import {
  addSessionExercise,
  deleteSession,
  exerciseHistory,
  finishMemberWorkout,
  recentMemberExercises,
  removeSessionExercise,
  saveSessionSets,
  startCircuitSession,
  startFreeSession,
  startSession,
  type StartResult,
} from "@/lib/workoutLog";
import { setEventRsvp } from "@/lib/gaa/store";
import { listExercises } from "@/lib/exerciseLibrary";
import { searchExercises } from "@/lib/workoutGroupsModel";
import { setTrainingPlan } from "@/lib/trainingOverview";
import { setClientWorkoutStartPosition } from "@/lib/coaching/assignments";
import { dayLabel, PROGRAM_LIMITS } from "@/lib/workoutModel";
import { addMealItems, deleteMeal, getMeal, getMealName, logMeal, logPlannedMeal, removeMealItem, setMealServings, splitMealItem, updateMeal, updateMealItem } from "@/lib/meals";
import { cleanItemEdit, loggedAtFor } from "@/lib/mealsModel";
import { dateKey } from "@/lib/trainingProgress";
import { priceItems, splitItem } from "@/lib/ai/priceItem";
import { AiCapError } from "@/lib/ai/usage";
import type { LoggedSet, SessionExercise } from "@/lib/workoutLogModel";

export type BookResult = { ok: true } | { ok: false; error: string };

const idSchema = z.coerce.number().int().positive();

export async function bookClassAction(sessionId: number): Promise<BookResult> {
  const { clientId } = requireClient();
  const p = idSchema.safeParse(sessionId);
  if (!p.success) return { ok: false, error: "Invalid class." };
  const res = bookMemberClass(clientId, p.data);
  revalidatePath("/app/timetable");
  revalidatePath("/app");
  revalidatePath("/app/membership");
  return res.ok ? { ok: true } : res;
}

export type UsualWeekBookResult =
  | { ok: true; bookedIds: number[]; failed: Array<{ sessionId: number; error: string }> }
  | { ok: false; error: string };

/**
 * One-tap "Same as last week" batch booking: runs every selected session
 * through the canonical `bookMemberClasses` seam.
 */
export async function bookUsualWeekAction(sessionIds: number[]): Promise<UsualWeekBookResult> {
  const { clientId } = requireClient();
  const parsed = z.array(idSchema).min(1, "Select at least one class.").max(7).safeParse(sessionIds);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid classes." };

  const { bookedIds, failed } = bookMemberClasses(clientId, parsed.data);

  revalidatePath("/app/timetable");
  revalidatePath("/app");
  revalidatePath("/app/membership");
  return { ok: true, bookedIds, failed };
}

export async function cancelClassAction(sessionId: number): Promise<BookResult> {
  const { clientId } = requireClient();
  const p = idSchema.safeParse(sessionId);
  if (!p.success) return { ok: false, error: "Invalid class." };
  const res = cancelClientBookingAsMember(p.data, clientId);
  if (!res.ok) return res;
  revalidatePath("/app/timetable");
  revalidatePath("/app");
  revalidatePath("/app/membership");
  return { ok: true };
}

/**
 * The member's own choice to see their InBody scans in the app, and to stop.
 * Their tenant comes from their client session; nothing here takes an id.
 */
export async function setBodyScanConsentAction(consent: boolean): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  setScanConsent(clientId, consent === true);
  revalidatePath("/app/body");
  revalidatePath("/app");
  return { ok: true };
}

// ---- Welcome: documents to agree to, then the Welcome Q&A ------------------

function requestMeta() {
  const h = (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
  headers() as unknown as UnsafeUnwrappedHeaders);
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip");
  return { ip: ip || null, userAgent: h.get("user-agent") };
}

export async function acceptAgreementsAction(
  ticked: { key: string; version: string }[],
  /** The optional news-and-offers ticks shown under the documents. Only a tick is recorded; an empty box changes nothing. */
  optIns: { email?: boolean; sms?: boolean } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId, tenantId, client } = requireClient();
  const list = z.array(z.object({ key: z.string().max(40), version: z.string().max(20) })).max(30).safeParse(ticked);
  if (!list.success) return { ok: false, error: "Tick each document to continue." };
  const meta = requestMeta();
  const r = acceptDocs(clientId, list.data, meta);
  if (r.ok) {
    const name = businessContact().name;
    for (const ch of ["email", "sms"] as const) if (optIns[ch] === true) recordConsent(tenantId, { ...client, id: clientId }, name, ch, true, "welcome", meta);
  }
  revalidatePath("/app/welcome");
  return r;
}

/** News and offers by email or text: on or off, from the member's profile. */
export async function setConsentAction(channel: string, granted: boolean): Promise<{ ok: true; note?: string } | { ok: false; error: string }> {
  const { clientId, tenantId, client } = requireClient();
  if (channel !== "email" && channel !== "sms") return { ok: false, error: "Unknown choice." };
  const r = recordConsent(tenantId, { ...client, id: clientId }, businessContact().name, channel, granted === true, "profile", requestMeta());
  revalidatePath("/app/profile");
  return r;
}

// ---- Cancelling a membership ----------------------------------------------

export async function requestCancelAction(reason: string): Promise<{ ok: true; emailed: boolean } | { ok: false; error: string }> {
  const { clientId, client } = requireClient();
  const r = await requestCancel({ client: { ...client, id: clientId }, businessName: businessContact().name, reason: typeof reason === "string" ? reason : "" });
  revalidatePath("/app/membership");
  revalidatePath("/app/profile");
  return r.ok ? { ok: true, emailed: r.emailed } : r;
}

export async function withdrawCancelAction(): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  withdrawRequest(clientId);
  revalidatePath("/app/membership");
  return { ok: true };
}

// ---- Notification preferences ---------------------------------------------

export async function setPushPrefsAction(prefs: { classes: boolean; checkins: boolean; habits: boolean }): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  setPrefs(clientId, { classes: prefs.classes === true, checkins: prefs.checkins === true, habits: prefs.habits === true });
  revalidatePath("/app/profile");
  return { ok: true };
}

// ---- Daily habits ---------------------------------------------------------

export async function setHabitAction(questionId: number, day: string, done: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const q = idSchema.safeParse(questionId);
  if (!q.success || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: "That habit isn't on your list." };
  if (!setTick(clientId, q.data, day, done === true)) return { ok: false, error: "That habit isn't on your list any more." };
  revalidatePath("/app");
  revalidatePath("/app/habits");
  return { ok: true };
}

// ---- Weekly check-in ------------------------------------------------------

export async function submitCheckinAction(raw: Record<string, string>): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId, tenantId } = requireClient();
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (/^q_\d+$/.test(k) && typeof v === "string") clean[k] = v;
  const r = saveCheckin(tenantId, clientId, clean);
  if (r.ok) {
    await fireTrigger("client_check_in", clientId);
    revalidatePath("/app");
    revalidatePath("/app/checkin");
  }
  return r;
}

export async function submitWelcomeAction(raw: Record<string, string>): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId, tenantId } = requireClient();
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (/^q_\d+$/.test(k) && typeof v === "string") clean[k] = v;
  const r = await saveWelcome(tenantId, clientId, clean);
  revalidatePath("/app/welcome");
  return r;
}

// ---- Goal from the InBody scan ---------------------------------------------

export async function setGoalAction(goal: string, activity: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  if (!isGoalKey(goal) || !isActivityKey(activity)) return { ok: false, error: "Pick a goal and how often you train." };
  if (!bodyForGoal(clientId)) return { ok: false, error: "Enter your numbers or get an InBody scan first." };
  setGoal(clientId, goal, activity);
  for (const p of ["/app/goal", "/app/nutrition", "/app/body", "/app"]) revalidatePath(p);
  return { ok: true };
}

export async function setBodyAction(input: { weightKg: string; heightCm: string; age: string; sex: string; pbf: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const p = parseManualBody(input);
  if (!p.ok) return p;
  setManualBody(clientId, p.body);
  for (const p of ["/app/goal", "/app/nutrition", "/app/body", "/app"]) revalidatePath(p);
  return { ok: true };
}

export async function clearGoalAction(): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  clearGoal(clientId);
  for (const p of ["/app/goal", "/app/nutrition", "/app/body", "/app"]) revalidatePath(p);
  return { ok: true };
}

// ---- Workout log -----------------------------------------------------------
// The member logs their own lifts. Every action takes the member from their
// client session and passes it down; lib/workoutLog checks each session id
// against it, so an id from another member's log does nothing.

const setSchema = z.object({
  weightKg: z.number().min(0).max(1000).nullable(),
  reps: z.number().int().min(1).max(999).nullable(),
  done: z.boolean(),
  rpe: z.number().min(1).max(10).nullable().optional(),
  distanceM: z.number().int().min(0).max(500000).nullable().optional(),
  durationSec: z.number().int().min(0).max(86400).nullable().optional(),
  roundsCompleted: z.number().min(0).max(999).nullable().optional(),
  paceText: z.string().trim().max(32).nullable().optional(),
});
// A program day can hold PROGRAM_LIMITS.maxExercisesPerDay exercises, so a log of it can too.
const exercisesSchema = z.array(z.object({ id: z.number().int().positive(), sets: z.array(setSchema).max(20) })).max(PROGRAM_LIMITS.maxExercisesPerDay);

export async function startCircuitAction(circuitId: number): Promise<StartResult> {
  const { clientId } = requireClient();
  const c = idSchema.safeParse(circuitId);
  if (!c.success) return { ok: false, error: "Circuit not found." };
  const r = startCircuitSession(clientId, c.data);
  revalidatePath("/app/workouts");
  return r;
}

export async function startWorkoutAction(programId: number, dayPosition: number): Promise<StartResult> {
  const { clientId } = requireClient();
  const p = idSchema.safeParse(programId);
  const d = z.number().int().min(0).max(PROGRAM_LIMITS.maxDays - 1).safeParse(dayPosition);
  if (!p.success || !d.success) return { ok: false, error: "That day isn't in your program." };
  const program = assignedWorkoutProgramDetail(clientId, p.data);
  if (!program) return { ok: false, error: "That program isn't assigned to you." };
  const r = startSession(clientId, program, d.data);
  revalidatePath("/app/workouts");
  return r;
}

export type CoachPlanSkipResult =
  | { ok: true; skippedTitle: string; nextTitle: string; previousDayPosition: number; nextDayPosition: number }
  | { ok: false; error: string };

/**
 * 1-tap skip on a coach-assigned workout plan: advances the member's active
 * day pointer to the next day in the rotation and returns the previous
 * position so an instant Undo toast can restore it cleanly.
 */
export async function skipCoachPlanSessionAction(programId: number, currentDayPosition: number): Promise<CoachPlanSkipResult> {
  const { clientId } = requireClient();
  const p = idSchema.safeParse(programId);
  const d = z.number().int().min(0).max(PROGRAM_LIMITS.maxDays - 1).safeParse(currentDayPosition);
  if (!p.success || !d.success) return { ok: false, error: "That day isn't in your program." };
  const program = assignedWorkoutProgramDetail(clientId, p.data);
  if (!program) return { ok: false, error: "That program isn't assigned to you." };
  const total = program.days.length;
  if (total <= 1) return { ok: false, error: "This plan only has one workout day." };
  const cur = d.data % total;
  const next = (cur + 1) % total;
  const moved = setClientWorkoutStartPosition(clientId, p.data, { dayPosition: next });
  if (!moved.ok) return moved;
  revalidatePath("/app");
  revalidatePath("/app/workouts");
  return {
    ok: true,
    skippedTitle: dayLabel(program.days, cur),
    nextTitle: dayLabel(program.days, next),
    previousDayPosition: cur,
    nextDayPosition: next,
  };
}

/**
 * Jump directly to a specific day on a coach-assigned workout plan (used for
 * instant Undo after skipping and for 1-tap Swap Day inside This Week).
 */
export async function setCoachPlanDayAction(
  programId: number,
  dayPosition: number,
): Promise<{ ok: true; dayName: string } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const p = idSchema.safeParse(programId);
  const d = z.number().int().min(0).max(PROGRAM_LIMITS.maxDays - 1).safeParse(dayPosition);
  if (!p.success || !d.success) return { ok: false, error: "That day isn't in your program." };
  const program = assignedWorkoutProgramDetail(clientId, p.data);
  if (!program || d.data >= program.days.length) return { ok: false, error: "That day isn't in your program." };
  const moved = setClientWorkoutStartPosition(clientId, p.data, { dayPosition: d.data });
  if (!moved.ok) return moved;
  revalidatePath("/app");
  revalidatePath("/app/workouts");
  return { ok: true, dayName: dayLabel(program.days, d.data) };
}

export async function saveWorkoutAction(sessionId: number, exercises: unknown): Promise<{ ok: boolean }> {
  const { clientId } = requireClient();
  const id = idSchema.safeParse(sessionId);
  const ex = exercisesSchema.safeParse(exercises);
  if (!id.success || !ex.success) return { ok: false };
  return { ok: saveSessionSets(clientId, id.data, ex.data) };
}

export type FinishResult =
  | { ok: true; bests: { name: string; weightKg: number; reps: number }[]; program: { reasons: string[]; finished: boolean } | null }
  | { ok: false; error: string };

export async function finishWorkoutAction(
  sessionId: number,
  exercises: unknown,
  meta?: { sessionRpe?: number | null; soreness?: number | null },
): Promise<FinishResult> {
  const { clientId, tenantId } = requireClient();
  const id = idSchema.safeParse(sessionId);
  const ex = exercisesSchema.safeParse(exercises);
  if (!id.success || !ex.success) return { ok: false, error: "Couldn't save this workout." };
  const res = finishMemberWorkout(tenantId, clientId, id.data, ex.data, meta);
  revalidatePath("/app/workouts");
  revalidatePath("/app/progress");
  revalidatePath("/app");
  if (res.enrolmentId) revalidatePath("/app/programs/mine");
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, bests: res.bests, program: res.program };
}

/** Player 1-tap RSVP on a GAA match or pitch training session. */
export async function setGaaEventRsvpAction(
  eventId: number,
  status: "in" | "doubtful" | "out",
  reason?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const id = idSchema.safeParse(eventId);
  if (!id.success || (status !== "in" && status !== "doubtful" && status !== "out")) {
    return { ok: false, error: "Invalid availability update." };
  }
  setEventRsvp({ eventId: id.data, clientId, status, reason });
  revalidatePath("/app");
  revalidatePath("/app/fixtures");
  revalidatePath(`/app/fixtures/${id.data}`);
  return { ok: true };
}

export async function discardWorkoutAction(sessionId: number): Promise<{ ok: boolean }> {
  const { clientId } = requireClient();
  const id = idSchema.safeParse(sessionId);
  if (!id.success) return { ok: false };
  const ok = deleteSession(clientId, id.data);
  revalidatePath("/app/workouts");
  revalidatePath("/app");
  return { ok };
}

export async function startOwnWorkoutAction(): Promise<StartResult> {
  const { clientId } = requireClient();
  const r = startFreeSession(clientId);
  revalidatePath("/app/workouts");
  return r;
}

export interface ExerciseHit {
  exerciseId: number | null;
  name: string;
  detail: string | null;
}

/**
 * Exercises for the member's add-exercise search: the gym's library by name,
 * or with no search, the ones they've logged lately.
 */
export async function searchExercisesAction(query: string): Promise<ExerciseHit[]> {
  const { clientId } = requireClient();
  const q = String(query ?? "").trim().toLowerCase().slice(0, 60);
  if (!q) return recentMemberExercises(clientId, 25);
  return searchExercises(listExercises(), q, 25).map((e) => ({ exerciseId: e.id, name: e.name, detail: e.muscleGroups.slice(0, 3).join(", ") || e.category }));
}

export async function addWorkoutExerciseAction(
  sessionId: number,
  exercise: { exerciseId: number | null; name: string },
): Promise<{ ok: true; exercise: SessionExercise; previous: LoggedSet[]; previousAt: number | null } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const id = idSchema.safeParse(sessionId);
  const ex = z.object({ exerciseId: z.number().int().positive().nullable(), name: z.string().trim().min(1).max(120) }).safeParse(exercise);
  if (!id.success || !ex.success) return { ok: false, error: "Couldn't add that exercise." };
  // A library id must be a real exercise in this gym's library; the name comes from the library, not the request.
  let name = ex.data.name;
  if (ex.data.exerciseId !== null) {
    const lib = listExercises().find((e) => e.id === ex.data.exerciseId);
    if (!lib) return { ok: false, error: "That exercise isn't in the library." };
    name = lib.name;
  }
  const added = addSessionExercise(clientId, id.data, { exerciseId: ex.data.exerciseId, name });
  if (!added) return { ok: false, error: "Couldn't add that exercise." };
  const { previous, previousAt } = exerciseHistory(clientId, [added.exerciseKey], id.data);
  return { ok: true, exercise: added, previous: previous[added.exerciseKey] ?? [], previousAt: previousAt[added.exerciseKey] ?? null };
}

export async function removeWorkoutExerciseAction(sessionId: number, sessionExerciseId: number): Promise<{ ok: boolean }> {
  const { clientId } = requireClient();
  const a = idSchema.safeParse(sessionId);
  const b = idSchema.safeParse(sessionExerciseId);
  if (!a.success || !b.success) return { ok: false };
  return { ok: removeSessionExercise(clientId, a.data, b.data) };
}

export async function saveTrainingDaysAction(programId: number, weekdays: number[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const p = idSchema.safeParse(programId);
  const d = z.array(z.number().int().min(1).max(7)).max(7).safeParse(weekdays);
  if (!p.success || !d.success) return { ok: false, error: "Couldn't save your training days." };
  if (!assignedWorkoutProgramDetail(clientId, p.data)) return { ok: false, error: "That program isn't assigned to you." };
  setTrainingPlan(clientId, p.data, d.data);
  revalidatePath("/app/workouts");
  revalidatePath("/app");
  return { ok: true };
}

// ── meals ──────────────────────────────────────────────────────────────────────

const mealFields = z.object({
  // Meals are numbered M1, M2, M3 in the app; the name is what it was, and optional.
  name: z.string().trim().max(80).transform((v) => v || "Meal"),
  calories: z.coerce.number().min(0).max(10000),
  protein: z.coerce.number().min(0).max(1000).default(0),
  carbs: z.coerce.number().min(0).max(1000).default(0),
  fat: z.coerce.number().min(0).max(1000).default(0),
});
type MealResult = { ok: true } | { ok: false; error: string };

/** A meal typed in by hand (no photo). */
export async function addMealAction(input: unknown, day?: string): Promise<MealResult> {
  const { clientId } = requireClient();
  const p = mealFields.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the numbers." };
  const now = Date.now();
  logMeal(clientId, { manual: p.data, loggedAt: loggedAtFor(day, now, dateKey(now)) });
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

const plannedMealItemSchema = z.object({
  name: z.string().trim().min(1).max(60),
  portion: z.string().trim().max(60).nullable(),
  grams: z.coerce.number().int().min(1).max(5000).nullable(),
  calories: z.coerce.number().min(0).max(10000),
  protein: z.coerce.number().min(0).max(1000),
  carbs: z.coerce.number().min(0).max(1000),
  fat: z.coerce.number().min(0).max(1000),
});

const plannedMealSchema = mealFields.extend({
  items: z.array(plannedMealItemSchema).max(30).default([]),
  planTitle: z.string().trim().max(80).optional(),
});

/** One-tap log of a meal from the client's assigned nutrition plan into today's food diary. */
export async function logPlannedMealAction(input: unknown, day?: string): Promise<MealResult> {
  const { clientId } = requireClient();
  const p = plannedMealSchema.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Couldn't log that meal." };
  const now = Date.now();
  logPlannedMeal(clientId, { ...p.data, loggedAt: loggedAtFor(day, now, dateKey(now)) });
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

/** Correct a logged meal's name or numbers (the AI's read is an estimate). */
export async function updateMealAction(id: number, input: unknown): Promise<MealResult> {
  const { clientId } = requireClient();
  const i = idSchema.safeParse(id);
  const p = mealFields.safeParse(input);
  if (!i.success) return { ok: false, error: "Meal not found." };
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the numbers." };
  if (!updateMeal(clientId, i.data, p.data)) return { ok: false, error: "Meal not found." };
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

export async function setMealServingsAction(id: number, servings: number): Promise<MealResult> {
  const { clientId } = requireClient();
  const i = idSchema.safeParse(id);
  const s = z.coerce.number().min(0.25).max(20).safeParse(servings);
  if (!i.success || !s.success) return { ok: false, error: "Pick between a quarter and 20 servings." };
  if (!setMealServings(clientId, i.data, s.data)) return { ok: false, error: "Only a label meal has servings." };
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

export async function deleteMealAction(id: number): Promise<MealResult> {
  const { clientId } = requireClient();
  const i = idSchema.safeParse(id);
  if (!i.success || !deleteMeal(clientId, i.data)) return { ok: false, error: "Meal not found." };
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

/** Something the photo reader missed: priced from the client's words and added to the meal. */
export async function addMealItemAction(id: number, text: string): Promise<MealResult> {
  const { clientId, tenantId } = requireClient();
  const i = idSchema.safeParse(id);
  const t = z.string().trim().min(2, "Say what it was.").max(200).safeParse(text);
  if (!i.success) return { ok: false, error: "Meal not found." };
  if (!t.success) return { ok: false, error: t.error.issues[0]?.message ?? "Say what it was." };
  const meal = getMealName(clientId, i.data);
  if (meal === null) return { ok: false, error: "Meal not found." };
  let items;
  try {
    items = await priceItems({ tenantId, text: t.data, mealName: meal });
  } catch (err) {
    if (err instanceof AiCapError) return { ok: false, error: "Adding by description is paused on this account for now." };
    return { ok: false, error: "Couldn't work that out. Try again in a moment." };
  }
  if (items.length === 0) return { ok: false, error: "That doesn't read as food. Try naming the food and roughly how much." };
  if (!addMealItems(clientId, i.data, items)) return { ok: false, error: "Meal not found." };
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

export async function removeMealItemAction(id: number, index: number): Promise<MealResult> {
  const { clientId } = requireClient();
  const i = idSchema.safeParse(id);
  const n = z.coerce.number().int().min(0).safeParse(index);
  if (!i.success || !n.success || !removeMealItem(clientId, i.data, n.data)) return { ok: false, error: "That item isn't on the meal." };
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

/** Break one line of a meal into its raw ingredients, each with its own amount. */
export async function splitMealItemAction(id: number, index: number): Promise<MealResult> {
  const { clientId, tenantId } = requireClient();
  const i = idSchema.safeParse(id);
  const n = z.coerce.number().int().min(0).safeParse(index);
  if (!i.success || !n.success) return { ok: false, error: "That item isn't on the meal." };
  const meal = getMeal(clientId, i.data);
  const item = meal?.items[n.data];
  if (!meal || !item) return { ok: false, error: "That item isn't on the meal." };
  let parts;
  try {
    parts = await splitItem({ tenantId, item, mealName: meal.name });
  } catch (err) {
    if (err instanceof AiCapError) return { ok: false, error: "Splitting is paused on this account for now." };
    return { ok: false, error: "Couldn't split that. Try again in a moment." };
  }
  if (parts.length < 2) return { ok: false, error: "That's already a single food." };
  splitMealItem(clientId, i.data, n.data, parts);
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}

/** Save an item from the breakdown: its name, weight and numbers as the member set them. */
export async function updateMealItemAction(
  id: number,
  index: number,
  patch: { name: string; grams: number | null; calories: number; protein: number; carbs: number; fat: number },
): Promise<MealResult> {
  const { clientId } = requireClient();
  const i = idSchema.safeParse(id);
  const n = z.coerce.number().int().min(0).safeParse(index);
  if (!i.success || !n.success) return { ok: false, error: "That item isn't on the meal." };
  const meal = getMeal(clientId, i.data);
  const prev = meal?.items[n.data];
  if (!prev) return { ok: false, error: "That item isn't on the meal." };
  const next = cleanItemEdit(prev, patch);
  if (!next) return { ok: false, error: "Give it a name, and numbers of 0 or more (the weight at least 1 g)." };
  updateMealItem(clientId, i.data, n.data, next);
  revalidatePath("/app/nutrition");
  revalidatePath("/app");
  return { ok: true };
}


// ---- Cycle tracking ---------------------------------------------------------
// Health data: every action checks the member's own consent row (lib/cycle),
// and nothing here is reachable by staff or Adonis.

function cyclePaths() {
  revalidatePath("/app/cycle");
  revalidatePath("/app");
  revalidatePath("/app/profile");
}

export async function setCycleConsentAction(): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  giveCycleConsent(clientId);
  cyclePaths();
  return { ok: true };
}

export async function setCycleSettingsAction(patch: { shareWithCoach?: boolean; mode?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const clean: { shareWithCoach?: boolean; mode?: "cycle" | "none" } = {};
  if (typeof patch.shareWithCoach === "boolean") clean.shareWithCoach = patch.shareWithCoach;
  if (patch.mode === "cycle" || patch.mode === "none") clean.mode = patch.mode;
  if (!updateCycleSettings(clientId, clean)) return { ok: false, error: "Cycle tracking is off." };
  cyclePaths();
  return { ok: true };
}

export async function deleteCycleDataAction(): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  deleteCycleData(clientId);
  cyclePaths();
  return { ok: true };
}

export async function logPeriodAction(kind: "start" | "end", day: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const r = kind === "end" ? endPeriod(clientId, day) : startPeriod(clientId, day);
  if (r.ok) cyclePaths();
  return r;
}

export async function removePeriodAction(id: number): Promise<{ ok: true }> {
  const { clientId } = requireClient();
  if (Number.isInteger(id) && id > 0) removePeriod(clientId, id);
  cyclePaths();
  return { ok: true };
}

export async function setCycleDayAction(day: string, field: string, value: number | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  if (!isDayField(field)) return { ok: false, error: "Unknown question." };
  const r = setCycleDay(clientId, day, field, value === null ? null : Number(value));
  if (r.ok) cyclePaths();
  return r;
}

export async function setCycleNoteAction(day: string, note: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const r = setCycleNote(clientId, day, typeof note === "string" ? note : "");
  if (r.ok) cyclePaths();
  return r;
}

// ---- Manual weigh-ins & tape measurements -----------------------------------

export async function addBodyLogAction(
  raw: Record<string, unknown>,
): Promise<{ ok: true; entry: BodyLogEntry } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const parsed = parseBodyLogInput(raw ?? {});
  if (!parsed.ok) return parsed;
  const entry = addBodyLog(clientId, parsed.value);
  revalidatePath("/app/progress");
  revalidatePath("/app/body");
  revalidatePath("/app");
  return { ok: true, entry };
}

export async function deleteBodyLogAction(id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = requireClient();
  const parsed = idSchema.safeParse(id);
  if (!parsed.success || !deleteBodyLog(clientId, parsed.data)) {
    return { ok: false, error: "Entry not found." };
  }
  revalidatePath("/app/progress");
  revalidatePath("/app/body");
  revalidatePath("/app");
  return { ok: true };
}

// ---- Multi-business switcher (e.g. Gym ↔ GAA Club) -------------------------

export async function switchClientBusinessAction(
  targetTenantId: number,
): Promise<{ ok: true; businessName: string; redirectUrl: string } | { ok: false; error: string }> {
  const parsed = idSchema.safeParse(targetTenantId);
  if (!parsed.success) return { ok: false, error: "Invalid business." };
  const res = await switchClientSessionAccount(parsed.data);
  if (res.ok) {
    revalidatePath("/app", "layout");
  }
  return res;
}
