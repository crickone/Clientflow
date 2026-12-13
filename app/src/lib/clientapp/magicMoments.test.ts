// Run: npm test -- src/lib/clientapp/magicMoments.test.ts
//
// Boundary tests for the six Magic Moments:
//   1. Usual-week 1-tap rebooking detection (pure + DB)
//   2. Monthly "Wrapped" recap month selection & aggregation (pure + DB)
//   3. Voice-to-workout JSON parser + library hydration (pure)
//   4. Missed-class replacement picker, 2h-8h window, signed 1-tap rebook (pure + DB)
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

// Ensure EMAIL_TOKEN_SECRET exists in test env for HMAC rebook token verification.
process.env.EMAIL_TOKEN_SECRET = process.env.EMAIL_TOKEN_SECRET || "test-magic-moments-secret-32-chars!!";

const { pickUsualWeekSlots } = requireLocal("./usualWeekModel") as typeof import("./usualWeekModel");
const { assembleMonthlyRecap, pickDefaultRecapMonth } = requireLocal("./monthlyRecapModel") as typeof import("./monthlyRecapModel");
const {
  buildRecoveryMessage,
  dublinLocalToUtcMs,
  findReplacementClass,
  isMissedRecoveryDue,
} = requireLocal("../classes/missedRecoveryModel") as typeof import("../classes/missedRecoveryModel");
const { parseGeneratedWorkoutJson } = requireLocal("../workoutVoice") as typeof import("../workoutVoice");
const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
const { db, schema } = requireLocal("../db") as typeof import("../db");
const { buildMonthlyRecap } = requireLocal("./monthlyRecap") as typeof import("./monthlyRecap");
const { executeOneTapRebook, inspectRebookToken, signRebookToken } = requireLocal("../classes/missedRecovery") as typeof import("../classes/missedRecovery");

let passed = 0;
const ok = (cond: boolean, name: string) => {
  assert.ok(cond, name);
  passed++;
};

// ── 1. Pure Usual-Week Rebooking ─────────────────────────────────────────────
{
  // Today is Sun 2026-12-13, 18:00.
  const today = "2026-12-13";
  const history = [
    { date: "2026-12-08", startTime: "07:00", name: "Strength", status: "attended" }, // Tue last week
    { date: "2026-12-10", startTime: "18:00", name: "Conditioning", status: "attended" }, // Thu last week
    { date: "2026-11-26", startTime: "18:00", name: "Conditioning", status: "attended" }, // Thu 2w prior
    { date: "2026-12-09", startTime: "09:00", name: "Mobility", status: "cancelled" }, // cancelled ignored
  ];
  const upcoming = [
    { id: 101, date: "2026-12-15", startTime: "07:00", endTime: "08:00", name: "Strength", instructor: "Coach", location: null, color: "#fff", capacity: 12, filled: 5, booked: false, status: "scheduled", requiresCredit: true },
    { id: 102, date: "2026-12-16", startTime: "09:00", endTime: "10:00", name: "Mobility", instructor: "Coach", location: null, color: "#fff", capacity: 12, filled: 3, booked: false, status: "scheduled", requiresCredit: true },
    { id: 103, date: "2026-12-17", startTime: "18:00", endTime: "19:00", name: "Conditioning", instructor: "Coach", location: null, color: "#fff", capacity: 12, filled: 12, booked: false, status: "scheduled", requiresCredit: true }, // full
    { id: 104, date: "2026-12-18", startTime: "07:00", endTime: "08:00", name: "Pilates", instructor: "Coach", location: null, color: "#fff", capacity: 12, filled: 2, booked: false, status: "scheduled", requiresCredit: true }, // never attended
  ];
  const picks = pickUsualWeekSlots({ history, upcoming, todayIso: today, nowHHMM: "18:00" });
  ok(picks.length === 1 && picks[0].sessionId === 101, "usual week picks open last-week Tue 07:00, skips cancelled Mobility & full Conditioning");
  ok(picks[0].lastWeekHit === true && picks[0].spotsLeft === 7, "usual week preserves lastWeekHit and spotsLeft");
}

// ── 2. Pure Monthly Recap Model ──────────────────────────────────────────────
{
  ok(pickDefaultRecapMonth("2026-12-03", ["2026-12", "2026-11"]) === "2026-11", "days 1-7 default to completed previous month");
  ok(pickDefaultRecapMonth("2026-12-13", ["2026-12", "2026-11"]) === "2026-12", "mid-month defaults to active current month");
  ok(pickDefaultRecapMonth("2026-12-13", ["2026-11"]) === "2026-11", "falls back to most recent active month");

  const recap = assembleMonthlyRecap({
    monthKey: "2026-11",
    currentMonthKey: "2026-12",
    businessName: "Inspire",
    memberFirstName: "Mia",
    classesAttended: 10,
    appointmentsCompleted: 0,
    workoutsCompleted: 6,
    activeDays: 14,
    totalVolumeKg: 24500,
    setsLogged: 96,
    prsCount: 3,
    topLift: { name: "Back Squat", weightKg: 85, reps: 5 },
    bestStreakWeeks: 4,
    favouriteClass: "Strength",
    peakDayLabel: "Tuesdays · 07:00",
    proteinTargetDays: 18,
    mealsLoggedDays: 22,
    habitConsistencyPct: 86,
    availableMonths: [{ key: "2026-11", label: "November 2026" }],
  });
  ok(recap.totalSessions === 16 && recap.tiles.length === 4, "monthly recap computes totalSessions and caps tiles at 4");
  ok(recap.headline.includes("3 personal bests"), "PR-rich month highlights personal bests");
  ok(recap.highlights.length === 2 && recap.highlights[0].includes("Back Squat"), "highlights include top lift and favourite class");
}

// ── 3. Voice-to-Workout JSON Parser ──────────────────────────────────────────
{
  const lib = [
    { id: 11, name: "Romanian Deadlift", category: "Hinge", muscleGroups: ["Hamstrings", "Glutes"], equipment: "Dumbbells", videoUrl: "https://youtu.be/dQw4w9WgXcQ", imageUrl: null, instructions: null },
    { id: 12, name: "Glute Bridge", category: "Lower", muscleGroups: ["Glutes"], equipment: "Bodyweight", videoUrl: null, imageUrl: null, instructions: null },
  ];
  const raw = "```json\n" + JSON.stringify({
    name: "Knee-Friendly Lower Body",
    tags: ["Lower", "Beginner"],
    instructions: "Keep knees stacked over ankles.",
    exercises: [
      { exerciseId: 12, section: "warmup", name: "Glute Bridge", sets: 2, reps: "15", restSeconds: 30, notes: "Pause at top" },
      { exerciseId: 11, section: "workout", name: "Romanian Deadlift", sets: 3, reps: "10", restSeconds: 75, notes: "Soft knees" },
    ],
  }) + "\n```";
  const parsed = parseGeneratedWorkoutJson(raw, lib);
  ok(parsed !== null && parsed.draft.name === "Knee-Friendly Lower Body", "voice parser extracts fenced JSON");
  ok(parsed!.matchedLibraryCount === 2 && parsed!.matchedVideoCount === 1, "voice parser hydrates real library IDs and video counts");
  ok(parsed!.draft.exercises[1].muscleGroups.includes("Hamstrings"), "voice parser preserves library muscleGroups");
}

// ── 4. Missed-Class Recovery Pure Logic ──────────────────────────────────────
{
  const startMs = dublinLocalToUtcMs("2026-12-13", "07:00");
  ok(!isMissedRecoveryDue({ sessionDate: "2026-12-13", sessionStartTime: "07:00", nowMs: startMs + 60 * 60_000 }), "not due at 1h");
  ok(isMissedRecoveryDue({ sessionDate: "2026-12-13", sessionStartTime: "07:00", nowMs: startMs + 130 * 60_000 }), "due at 2h10m");
  ok(!isMissedRecoveryDue({ sessionDate: "2026-12-13", sessionStartTime: "07:00", nowMs: startMs + 10 * 3_600_000 }), "expired past 8h window");

  const rep = findReplacementClass({
    missed: { sessionId: 1, name: "Strength", date: "2026-12-13", startTime: "07:00" },
    upcoming: [
      { id: 2, name: "Mobility", date: "2026-12-13", startTime: "12:00", endTime: "13:00", instructor: null, location: null, capacity: 10, filled: 4, alreadyBooked: false, status: "scheduled" },
      { id: 3, name: "Strength", date: "2026-12-13", startTime: "18:00", endTime: "19:00", instructor: "DJ", location: null, capacity: 10, filled: 4, alreadyBooked: false, status: "scheduled" },
      { id: 4, name: "Strength", date: "2026-12-14", startTime: "07:00", endTime: "08:00", instructor: "DJ", location: null, capacity: 10, filled: 2, alreadyBooked: false, status: "scheduled" },
    ],
    todayIso: "2026-12-13",
    nowHHMM: "09:15",
  });
  ok(rep !== null && rep.sessionId === 3 && rep.sameDay === true, "prefers same-class replacement later today over other classes or tomorrow");
  const msg = buildRecoveryMessage({
    firstName: "Mia",
    missedName: "Strength",
    missedTime: "07:00",
    replacement: rep!,
    businessName: "Inspire",
    rebookUrl: "https://example.ie/app/rebook?token=abc",
  });
  ok(msg.text.includes("18:00") && msg.ctaLabel === "Book 18:00 today", "recovery copy references replacement slot cleanly");
}

// ── 5. Scratch-Tenant DB Integration (Recap + 1-Tap Rebook Token) ────────────
const s = h.makeScratchTenant("magic-moments-test");
(async () => {
  try {
    runWithTenant(s.tid, () => {
      const client = db
        .insert(schema.clients)
        .values({ firstName: "Alex", lastName: "Test", phone: "0851234567", email: "alex@local.test" })
        .returning({ id: schema.clients.id })
        .get();
      // Active unlimited membership so 1-tap rebook passes canonical eligibility.
      db.insert(schema.clientMemberships)
        .values({ clientId: client.id, membershipName: "Unlimited", priceCents: 9900, startDate: "2026-01-01", status: "active" })
        .run();

      const pastClass = db
        .insert(schema.classSessions)
        .values({ date: "2026-12-05", startTime: "07:00", endTime: "08:00", name: "Strength", capacity: 12, status: "scheduled" })
        .returning({ id: schema.classSessions.id })
        .get();
      db.insert(schema.sessionBookings)
        .values({ sessionId: pastClass.id, clientId: client.id, status: "attended" })
        .run();

      const futureClass = db
        .insert(schema.classSessions)
        .values({ date: "2026-12-20", startTime: "18:00", endTime: "19:00", name: "Strength", capacity: 12, status: "scheduled" })
        .returning({ id: schema.classSessions.id })
        .get();

      const recap = buildMonthlyRecap(client.id, "2026-12", Date.UTC(2026, 11, 13, 12, 0));
      ok(recap.classesAttended === 1 && recap.favouriteClass === "Strength", "DB buildMonthlyRecap counts attended classes & favourite class");

      const tok = signRebookToken({ tid: s.tid, cid: client.id, sid: futureClass.id, bid: 1 });
      ok(typeof tok === "string" && tok.includes("."), "signRebookToken produces signed HMAC token");
      const preview = inspectRebookToken(tok!);
      ok(preview.status === "ready" && preview.sessionName === "Strength", "inspectRebookToken previews open class");
      const booked = executeOneTapRebook(tok!);
      ok(booked.ok && !booked.alreadyBooked && booked.sessionName === "Strength", "executeOneTapRebook books member into replacement class");
      const previewAfter = inspectRebookToken(tok!);
      ok(previewAfter.status === "already_booked", "inspectRebookToken reports already_booked after 1-tap booking");
    });
    console.log(`magicMoments.test.ts: all ${passed} assertions passed`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
