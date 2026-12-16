// Run: npm test -- src/lib/agents/tools.coachingPrograms.test.ts
//
// Proves Adonis can build a massive 24-week (72-session) workout program into
// ONE unified program incrementally (create_workout_program + add_workout_program_days),
// inspect it with list_workout_programs & get_workout_program, update specific weeks
// in place, and assign/unassign cleanly.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { clients } = requireLocal("../db/schema") as typeof import("../db/schema");
  const { executeTool, WRITE_TOOLS } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { getProgram } = requireLocal("../workout") as typeof import("../workout");
  const { trainingOverview } = requireLocal("../trainingOverview") as typeof import("../trainingOverview");

  const slug = "agents-coaching-programs-test";
  const dbFile = `tenants/${slug}/${slug}.db`;
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Coaching Programs Test", dbFile) as { id: number };
  const tid = t.id;

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  function makeWeeks(fromWeek: number, toWeek: number, loadTag: string) {
    const days = [];
    for (let w = fromWeek; w <= toWeek; w++) {
      for (let d = 1; d <= 3; d++) {
        days.push({
          week: w,
          name: `Day ${d} – GAA S&C`,
          exercises: [
            { name: "Back Squat", section: "workout", sets: 4, reps: "5", load: `${loadTag} W${w}`, restSeconds: 180 },
            { name: "Romanian Deadlift", section: "workout", sets: 3, reps: "8", restSeconds: 120 },
          ],
        });
      }
    }
    return days;
  }

  try {
    const db = getTenantDbById(tid);
    const ctx = { tenantId: tid };
    db.insert(clients).values({ firstName: "Mia", lastName: "Ryan", phone: "0871112222" }).run();

    // Gate check: reads stay read, writes stay write
    assert.ok(!WRITE_TOOLS.has("list_workout_programs"), "list_workout_programs is a read tool");
    assert.ok(!WRITE_TOOLS.has("get_workout_program"), "get_workout_program is a read tool");
    assert.ok(WRITE_TOOLS.has("add_workout_program_days"), "add_workout_program_days is write-gated");
    assert.ok(WRITE_TOOLS.has("set_client_program_position"), "set_client_program_position is write-gated");
    assert.ok(WRITE_TOOLS.has("update_workout_program"), "update_workout_program is write-gated");
    assert.ok(WRITE_TOOLS.has("unassign_workout_program"), "unassign_workout_program is write-gated");
    assert.ok(WRITE_TOOLS.has("unassign_nutrition_plan"), "unassign_nutrition_plan is write-gated");

    // 1. Build a 24-week (72-day) macrocycle in 3 x 8-week chunks into ONE unified program
    const created = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool(
            "create_workout_program",
            { title: "Mia 24-Week GAA Macrocycle", summary: "Off-season to peak", days: makeWeeks(1, 8, "Base") },
            ctx,
          ),
        )
      ).text,
    ) as { programId: number };
    assert.ok(created.programId > 0, "Block 1 created");

    const b2 = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool(
            "add_workout_program_days",
            { programId: created.programId, days: makeWeeks(9, 16, "Strength") },
            ctx,
          ),
        )
      ).text,
    ) as { totalDays: number };
    assert.equal(b2.totalDays, 48, "Block 2 appended -> 48 days");

    const b3 = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool(
            "add_workout_program_days",
            { programId: created.programId, days: makeWeeks(17, 24, "Power") },
            ctx,
          ),
        )
      ).text,
    ) as { totalDays: number };
    assert.equal(b3.totalDays, 72, "Block 3 appended -> 72 days (full 24 weeks in ONE program)");

    // 2. Replace Week 12 in place without losing the other 23 weeks
    const rep = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool(
            "add_workout_program_days",
            {
              programId: created.programId,
              replaceMatchingWeeks: true,
              days: [
                { week: 12, name: "Deload Day 1", exercises: [{ name: "Goblet Squat", sets: 2, reps: "8" }] },
                { week: 12, name: "Deload Day 2", exercises: [{ name: "Trap Bar Deadlift", sets: 2, reps: "5" }] },
                { week: 12, name: "Deload Day 3", exercises: [{ name: "Split Squat", sets: 2, reps: "8" }] },
              ],
            },
            ctx,
          ),
        )
      ).text,
    ) as { totalDays: number };
    assert.equal(rep.totalDays, 72, "Replacing Week 12 kept all 72 days");

    const fullProg = runWithTenant(tid, () => getProgram(created.programId))!;
    assert.equal(fullProg.days.length, 72);
    const w12 = fullProg.days.filter((d) => d.week === 12);
    assert.equal(w12[0].name, "Deload Day 1");

    // 3. get_workout_program returns outline by default for 72-day program, full exercises for week slice
    const outline = JSON.parse(
      (await runWithTenant(tid, () => executeTool("get_workout_program", { programId: created.programId }, ctx))).text,
    ) as { days: Array<{ week: number; exerciseCount?: number; exercises?: unknown[] }>; note?: string };
    assert.equal(outline.days.length, 72);
    assert.ok(outline.note && outline.days[0].exerciseCount === 2 && !outline.days[0].exercises, "outline omits exercises for >16-day programs");

    const slice = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool("get_workout_program", { programId: created.programId, fromWeek: 12, toWeek: 12 }, ctx),
        )
      ).text,
    ) as { days: Array<{ week: number; name: string; exercises: Array<{ name: string }> }> };
    assert.equal(slice.days.length, 3);
    assert.equal(slice.days[0].exercises[0].name, "Goblet Squat");

    // 4. Assign starting at Week 5, Day 1 -> verify client app Next up starts at Week 5 · Day 1
    await runWithTenant(tid, () =>
      executeTool(
        "assign_workout_program",
        { clientName: "Mia Ryan", programTitle: "Mia 24-Week GAA Macrocycle", startWeek: 5 },
        ctx,
      ),
    );
    const mia = db.select({ id: clients.id }).from(clients).all()[0]!;
    const ov1 = runWithTenant(tid, () => trainingOverview(mia.id));
    assert.equal(ov1.next?.dayPosition, 12, "Week 5 Day 1 is 0-based index 12 (4 weeks * 3 days)");
    assert.ok(ov1.next?.dayName.startsWith("Week 5"), `expected Week 5, got ${ov1.next?.dayName}`);

    // 5. Jump Mia to Week 12, Day 2 via set_client_program_position
    const jumped = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool("set_client_program_position", { clientName: "Mia Ryan", startWeek: 12, startDayInWeek: 2 }, ctx),
        )
      ).text,
    ) as { startDayPosition: number; startLabel: string };
    assert.equal(jumped.startDayPosition, 34, "Week 12 Day 2 is 0-based index 34 (11 * 3 + 1)");
    assert.ok(jumped.startLabel.includes("Week 12"), `startLabel=${jumped.startLabel}`);
    const ov2 = runWithTenant(tid, () => trainingOverview(mia.id));
    assert.equal(ov2.next?.dayPosition, 34, "trainingOverview reflects updated start position immediately");

    const listedAssigned = JSON.parse(
      (await runWithTenant(tid, () => executeTool("list_workout_programs", { clientName: "Mia" }, ctx))).text,
    ) as { assignedPrograms: Array<{ id: number; weeks: number; days: number; startDayPosition: number }> };
    assert.equal(listedAssigned.assignedPrograms.length, 1);
    assert.equal(listedAssigned.assignedPrograms[0].weeks, 24);
    assert.equal(listedAssigned.assignedPrograms[0].days, 72);
    assert.equal(listedAssigned.assignedPrograms[0].startDayPosition, 34);

    // 6. Rename & archive/restore via update_workout_program, then unassign + delete
    await runWithTenant(tid, () =>
      executeTool("update_workout_program", { programId: created.programId, newTitle: "Mia 24-Week GAA v2" }, ctx),
    );
    assert.equal(runWithTenant(tid, () => getProgram(created.programId))?.title, "Mia 24-Week GAA v2");

    const unassigned = JSON.parse(
      (
        await runWithTenant(tid, () =>
          executeTool("unassign_workout_program", { clientName: "Mia Ryan", programId: created.programId }, ctx),
        )
      ).text,
    ) as { result: string };
    assert.ok(unassigned.result.includes("Removed"));

    const listedAfter = JSON.parse(
      (await runWithTenant(tid, () => executeTool("list_workout_programs", { clientName: "Mia" }, ctx))).text,
    ) as { assignedPrograms: unknown[] };
    assert.equal(listedAfter.assignedPrograms.length, 0);

    await runWithTenant(tid, () =>
      executeTool("update_workout_program", { programId: created.programId, action: "delete" }, ctx),
    );
    assert.equal(runWithTenant(tid, () => getProgram(created.programId)), null, "delete action removes program");

    console.log("tools.coachingPrograms.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})();
