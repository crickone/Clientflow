// Run: npm test -- src/lib/agents/tools.gaa.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/navigation") return { redirect: () => {} };
  return realLoad.call(this, request, ...rest);
};
const req = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = req("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { db } = req("../db") as typeof import("../db");
  const { runWithTenant } = req("../db/tenant") as typeof import("../db/tenant");
  const schema = req("../db/schema") as typeof import("../db/schema");
  const { executeTool, WRITE_TOOLS } = req("../assistant/tools") as typeof import("../assistant/tools");
  const { setFeatureFlags } = req("../settings") as typeof import("../settings");
  const { resolveChatAgent } = req("./chatAgent") as typeof import("./chatAgent");
  const { GAA_TOOL_SET } = req("./tools.gaa") as typeof import("./tools.gaa");

  // Security boundary: read vs write split for GAA tools
  assert.ok(!WRITE_TOOLS.has("list_squads"), "list_squads is read-only");
  assert.ok(!WRITE_TOOLS.has("list_gaa_events"), "list_gaa_events is read-only");
  assert.ok(!WRITE_TOOLS.has("get_squad_availability"), "get_squad_availability is read-only");
  assert.ok(WRITE_TOOLS.has("manage_squad"), "manage_squad is write-gated");
  assert.ok(WRITE_TOOLS.has("assign_to_squad"), "assign_to_squad is write-gated");
  assert.ok(WRITE_TOOLS.has("create_gaa_event"), "create_gaa_event is write-gated");
  assert.ok(WRITE_TOOLS.has("update_gaa_event"), "update_gaa_event is write-gated");
  assert.ok(WRITE_TOOLS.has("set_team_sheet"), "set_team_sheet is write-gated");

  await withScratchTenant(`gaa-tools-${Date.now()}`, async (tenantId) => {
    const ctx = { tenantId };

    // Gating check: GAA tools hidden when gaa module is OFF, visible when ON
    runWithTenant(tenantId, () => setFeatureFlags({ gaa: false }));
    const offAgent = resolveChatAgent(tenantId, "orchestrator");
    assert.ok(offAgent, "orchestrator resolves");
    assert.equal(
      offAgent.tools.filter((t) => GAA_TOOL_SET.has(t.name)).length,
      0,
      "GAA tools hidden when gaa module is off",
    );

    runWithTenant(tenantId, () => setFeatureFlags({ gaa: true }));
    const onAgent = resolveChatAgent(tenantId, "orchestrator");
    assert.ok(onAgent, "orchestrator resolves with gaa on");
    assert.equal(
      onAgent.tools.filter((t) => GAA_TOOL_SET.has(t.name)).length,
      GAA_TOOL_SET.size,
      "all GAA tools offered when gaa module is on",
    );
    assert.ok(
      onAgent.tools.some((t) => t.name === "create_social_post") &&
        onAgent.tools.some((t) => t.name === "create_workout_program"),
      "existing Adonis capabilities remain intact alongside GAA tools",
    );

    await runWithTenant(tenantId, async () => {
      const call = async (name: string, input: Record<string, unknown>) =>
        JSON.parse((await executeTool(name, input, ctx)).text);

      db.insert(schema.clients)
        .values([
          { firstName: "Paudie", lastName: "Maher", phone: "+353872000001" },
          { firstName: "Noel", lastName: "McGrath", phone: "+353872000002" },
        ])
        .run();

      // 1. Create squad & add players
      const sqRes = await call("manage_squad", {
        action: "create_squad",
        squadName: "Senior Hurling",
        code: "hurling",
        primaryColour: "#1d4ed8",
        secondaryColour: "#facc15",
      });
      assert.ok(sqRes.squadId > 0);

      await call("manage_squad", {
        action: "upsert_member",
        squadName: "Senior Hurling",
        clientName: "Paudie Maher",
        primaryPosition: "CB",
        positionGroup: "backs",
        defaultJersey: 6,
      });
      await call("manage_squad", {
        action: "upsert_member",
        squadName: "Senior Hurling",
        clientName: "Noel McGrath",
        primaryPosition: "CF",
        positionGroup: "forwards",
        defaultJersey: 11,
      });

      const listRes = await call("list_squads", { squadName: "Senior Hurling" });
      assert.equal(listRes.roster.length, 2);

      // 2. Create cardio/circuit workout program & bulk-assign to squad
      const progRes = await call("create_workout_program", {
        title: "Pre-Season Hurling Conditioning",
        days: [
          {
            week: 1,
            name: "Pitch MAS",
            exercises: [
              {
                name: "100m Pitch Shuttles",
                section: "workout",
                blockType: "cardio",
                cardioModality: "pitch_shuttles",
                distanceM: 1200,
                intervals: 6,
                workSec: 30,
                restSeconds: 30,
                targetRpe: 8,
              },
            ],
          },
        ],
      });
      assert.ok(progRes.programId > 0);

      const bulkRes = await call("assign_to_squad", {
        squadName: "Senior Hurling",
        kind: "workout_program",
        targetTitle: "Pre-Season Hurling Conditioning",
      });
      assert.equal(bulkRes.assignedCount, 2);

      // 3. Schedule match + publish 1-15 team sheet + check availability + record scoreline
      const evRes = await call("create_gaa_event", {
        squadName: "Senior Hurling",
        kind: "match",
        opponent: "Loughmore-Castleiney",
        competition: "County Senior Championship",
        homeAway: "neutral",
        date: "2026-12-28",
        startTime: "15:00",
        meetTime: "13:45",
        venueName: "Semple Stadium",
        venueEircode: "E41 V6K8",
      });
      assert.ok(evRes.eventId > 0);

      const sheetRes = await call("set_team_sheet", {
        eventId: evRes.eventId,
        status: "published",
        tacticalNotes: "High press on puckouts",
        slots: [
          { slotNumber: 6, playerName: "Paudie Maher", roleBadge: "captain" },
          { slotNumber: 11, playerName: "Noel McGrath" },
        ],
      });
      assert.ok(sheetRes.teamSheetId > 0);
      assert.ok(sheetRes.imageUrl.includes(`/api/gaa/team-sheets/${sheetRes.teamSheetId}/image`));

      const availRes = await call("get_squad_availability", { eventId: evRes.eventId });
      assert.equal(availRes.players.length, 2);

      const updRes = await call("update_gaa_event", {
        eventId: evRes.eventId,
        status: "completed",
        ourGoals: 2,
        ourPoints: 16,
        oppGoals: 1,
        oppPoints: 14,
      });
      assert.equal(updRes.eventId, evRes.eventId);

      const evList = await call("list_gaa_events", { squadName: "Senior Hurling" });
      assert.equal(evList.events[0].score, "2-16 v 1-14");
    });
  });

  console.log("agents/tools.gaa.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
