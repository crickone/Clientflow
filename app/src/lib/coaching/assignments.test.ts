// Run: npm test -- src/lib/coaching/assignments.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};
const req = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = req("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { db } = req("../db") as typeof import("../db");
  const { runWithTenant } = req("../db/tenant") as typeof import("../db/tenant");
  const schema = req("../db/schema") as typeof import("../db/schema");
  const { saveProgram } = req("../workout") as typeof import("../workout");
  const { savePlan } = req("../nutrition") as typeof import("../nutrition");
  const { getClientProgramStart } = req("../clientApp") as typeof import("../clientApp");
  const {
    assignClientNutritionPlan,
    assignClientWorkoutProgram,
    setClientWorkoutStartPosition,
    unassignClientNutritionPlan,
    unassignClientWorkoutProgram,
  } = req("./assignments") as typeof import("./assignments");
  const { nextProgramDay } = req("./assignmentsModel") as typeof import("./assignmentsModel");

  await withScratchTenant(`coaching-assign-${Date.now()}`, async (tenantId) => {
    await runWithTenant(tenantId, async () => {
      const triggers: Array<{ key: string; clientId: number }> = [];
      const notify = async (key: "nutrition_plan_added" | "workout_plan_added", clientId: number) => {
        triggers.push({ key, clientId });
      };

      const client = db
        .insert(schema.clients)
        .values({ firstName: "Mia", lastName: "O'Dwyer", phone: "+353870000111" })
        .returning()
        .get();

      const planId = savePlan({
        title: "Performance Fuel",
        type: "full",
        macroMode: null,
        status: "active",
        tags: [],
        notes: null,
        uploadFilename: null,
        uploadOriginalName: null,
        days: [],
      });

      // 1. Nutrition assignment is idempotent and fires trigger ONCE
      const n1 = await assignClientNutritionPlan(client.id, planId, { notify });
      assert.equal(n1.alreadyAssigned, false);
      const n2 = await assignClientNutritionPlan(client.id, planId, { notify });
      assert.equal(n2.alreadyAssigned, true);
      assert.equal(triggers.filter((t) => t.key === "nutrition_plan_added").length, 1, "nutrition trigger fires once");
      assert.equal(unassignClientNutritionPlan(client.id, planId).removed, true);
      assert.equal(unassignClientNutritionPlan(client.id, planId).removed, false);

      // 2. Multi-week workout assignment + explicit start position + reset back to Week 1 Day 1
      const progId = saveProgram({
        title: "Off-Season 2 Weeks",
        type: "detailed",
        status: "active",
        tags: [],
        summary: null,
        content: null,
        uploadFilename: null,
        uploadOriginalName: null,
        days: [
          { week: 1, name: "Upper A", instructions: null, exercises: [] },
          { week: 1, name: "Lower A", instructions: null, exercises: [] },
          { week: 2, name: "Upper B", instructions: null, exercises: [] },
          { week: 2, name: "Lower B", instructions: null, exercises: [] },
        ],
      });

      const w1 = await assignClientWorkoutProgram(client.id, progId, { startWeek: 2, startDayInWeek: 2, notify, nowMs: 1000 });
      assert.equal(w1.ok, true);
      if (w1.ok) {
        assert.equal(w1.alreadyAssigned, false);
        assert.equal(w1.startDayPosition, 3);
        assert.equal(w1.startLabel, "Week 2 · Lower B");
      }
      // Re-assign without start spec -> no duplicate trigger
      const w2 = await assignClientWorkoutProgram(client.id, progId, { notify });
      assert.equal(w2.ok, true);
      if (w2.ok) assert.equal(w2.alreadyAssigned, true);
      assert.equal(triggers.filter((t) => t.key === "workout_plan_added").length, 1, "workout trigger fires once");

      // Explicit reset back to Week 1 Day 1 (position 0) stamps startUpdatedAt so old logs don't pull client forward
      const reset = setClientWorkoutStartPosition(client.id, progId, { startWeek: 1, startDayInWeek: 1, nowMs: 5000 });
      assert.equal(reset.ok, true);
      if (reset.ok) {
        assert.equal(reset.startDayPosition, 0);
        assert.equal(reset.startLabel, "Week 1 · Upper A");
      }
      const startRow = getClientProgramStart(client.id, progId)!;
      assert.equal(startRow.startDayPosition, 0);
      assert.equal(startRow.startUpdatedAt, 5000, "resetting to position 0 stamps startUpdatedAt");

      // Next-day progression ignores sessions finished BEFORE startUpdatedAt (5000) and advances after
      const nextBeforeNewLog = nextProgramDay({
        programId: progId,
        dayCount: 4,
        startDayPosition: startRow.startDayPosition,
        startUpdatedAt: startRow.startUpdatedAt,
        sessions: [{ programId: progId, dayPosition: 2, finishedAt: 4000 }],
      });
      assert.equal(nextBeforeNewLog, 0, "prior session before reset does not pull client forward");

      const nextAfterNewLog = nextProgramDay({
        programId: progId,
        dayCount: 4,
        startDayPosition: startRow.startDayPosition,
        startUpdatedAt: startRow.startUpdatedAt,
        sessions: [{ programId: progId, dayPosition: 0, finishedAt: 6000 }],
      });
      assert.equal(nextAfterNewLog, 1, "session after reset advances to Day 2");

      assert.equal(unassignClientWorkoutProgram(client.id, progId).removed, true);
    });
  });

  console.log("coaching/assignments.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
