// Run: npm test -- src/lib/exercisePlaylist.test.ts
//
// Spotify-style Exercise Library quick-workout & add-to-workout/program helpers,
// tested against a real scratch tenant DB.
import "./leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);
const h = requireLocal("./leadFlows/testing/harness") as typeof import("./leadFlows/testing/harness");
const { controlSqlite } = requireLocal("./db/control") as typeof import("./db/control");
const { runWithTenant } = requireLocal("./db/tenant") as typeof import("./db/tenant");
const { saveExercise } = requireLocal("./exerciseLibrary") as typeof import("./exerciseLibrary");
const { saveProgram, getProgram } = requireLocal("./workout") as typeof import("./workout");
const {
  listProgramTargets,
  listWorkoutTargets,
  quickCreateWorkout,
  toggleExerciseInProgramDay,
  toggleExerciseInWorkout,
} = requireLocal("./exercisePlaylist") as typeof import("./exercisePlaylist");

const SLUG = "exercise-playlist-test";
controlSqlite
  .prepare("DELETE FROM exercise_library WHERE tenant_id IN (SELECT id FROM tenants WHERE slug = ?)")
  .run(SLUG);
const s = h.makeScratchTenant(SLUG);

(async () => {
  let passed = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    passed++;
  };

  try {
    runWithTenant(s.tid, () => {
      const ex1 = saveExercise({
        name: "Incline Dumbbell Press",
        category: "Push",
        muscleGroups: ["Chest", "Triceps"],
        equipment: "Dumbbells",
        videoUrl: null,
        imageUrl: null,
        instructions: null,
      });
      const ex2 = saveExercise({
        name: "Cable Lateral Raise",
        category: "Push",
        muscleGroups: ["Shoulders"],
        equipment: "Cable",
        videoUrl: null,
        imageUrl: null,
        instructions: null,
      });

      // 1. Quick-create workout with deduplication & ordering.
      const created = quickCreateWorkout("Upper Push", [
        { exerciseId: ex1, section: "workout" },
        { exerciseId: ex1, section: "workout" },
      ]);
      ok(created.id > 0 && created.name === "Upper Push", "quickCreateWorkout creates workout");
      ok(created.exerciseCount === 1 && created.exerciseIds.length === 1 && created.exerciseIds[0] === ex1, "deduplicates exercise IDs");

      // 2. Toggle add & remove inside workout.
      const added = toggleExerciseInWorkout(created.id, ex2, "workout");
      ok(added !== null && added.added === true && added.exerciseCount === 2, "toggle adds second exercise");
      const targets = listWorkoutTargets();
      ok(targets.some((w) => w.id === created.id && w.exerciseIds.includes(ex1) && w.exerciseIds.includes(ex2)), "listWorkoutTargets reflects both exercises");

      const removed = toggleExerciseInWorkout(created.id, ex1);
      ok(removed !== null && removed.added === false && removed.exerciseCount === 1 && !removed.exerciseIds.includes(ex1), "toggle removes existing exercise");

      // 3. Toggle into an active detailed program day.
      const detailedId = saveProgram({
        title: "Hypertrophy Block",
        type: "detailed",
        status: "active",
        tags: [],
        summary: null,
        content: null,
        uploadFilename: null,
        uploadOriginalName: null,
        days: [{ week: 1, name: "Day 1 Push", instructions: null, exercises: [] }],
      });
      const progBefore = listProgramTargets().find((p) => p.id === detailedId);
      ok(Boolean(progBefore && progBefore.days.length === 1), "detailed program lists its day");
      const dayId = progBefore!.days[0].id;

      const progAdd = toggleExerciseInProgramDay(detailedId, dayId, ex1);
      ok(progAdd !== null && progAdd.added === true && progAdd.exerciseIds.includes(ex1), "adds exercise to program day");
      const progRemove = toggleExerciseInProgramDay(detailedId, dayId, ex1);
      ok(progRemove !== null && progRemove.added === false && !progRemove.exerciseIds.includes(ex1), "removes exercise from program day");

      // 4. Program with 0 days auto-creates Day 1 and promotes simple -> detailed.
      const emptyProgId = saveProgram({
        title: "Starter Plan",
        type: "simple",
        status: "active",
        tags: [],
        summary: null,
        content: "Notes",
        uploadFilename: null,
        uploadOriginalName: null,
        days: [],
      });
      const autoDay = toggleExerciseInProgramDay(emptyProgId, null, ex2);
      ok(autoDay !== null && autoDay.added === true && autoDay.dayName === "Day 1", "auto-creates Day 1 when program has no days");
      const upgraded = getProgram(emptyProgId);
      ok(upgraded?.type === "detailed" && upgraded.days.length === 1 && upgraded.days[0].exercises.length === 1, "simple program upgraded to detailed with exercise");
    });
    console.log(`exercisePlaylist.test.ts: all ${passed} assertions passed`);
  } finally {
    controlSqlite.prepare("DELETE FROM exercise_library WHERE tenant_id = ?").run(s.tid);
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
