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
  const { setFeatureFlags, setVenueType } = req("../settings") as typeof import("../settings");
  const { getBusinessContext } = req("../ai/businessContext") as typeof import("../ai/businessContext");
  const { resolveChatAgent } = req("./chatAgent") as typeof import("./chatAgent");
  const { detectRelevantPacks, partitionToolsForTurn } = req("./toolPacks") as typeof import("./toolPacks");
  const { GAA_TOOL_SET } = req("./tools.gaa") as typeof import("./tools.gaa");

  // Security boundary: read vs write split for all GAA & circuit tools
  for (const r of ["list_squads", "list_gaa_events", "get_squad_availability", "get_team_sheet", "list_circuits"]) {
    assert.ok(!WRITE_TOOLS.has(r), `${r} is read-only`);
  }
  for (const w of [
    "manage_squad",
    "assign_to_squad",
    "unassign_from_squad",
    "create_gaa_event",
    "update_gaa_event",
    "delete_gaa_event",
    "set_gaa_rsvp",
    "set_gaa_attendance",
    "set_team_sheet",
    "manage_circuit",
  ]) {
    assert.ok(WRITE_TOOLS.has(w), `${w} is write-gated`);
  }

  await withScratchTenant(`gaa-tools-${Date.now()}`, async (tenantId) => {
    const ctx = { tenantId };

    // Gating check: GAA tools hidden when gaa module is OFF, visible & Core Turn-1 when ON
    runWithTenant(tenantId, () => setFeatureFlags({ gaa: false }));
    const offAgent = resolveChatAgent(tenantId, "orchestrator");
    assert.ok(offAgent, "orchestrator resolves");
    assert.equal(
      offAgent.tools.filter((t) => GAA_TOOL_SET.has(t.name)).length,
      0,
      "GAA tools hidden when gaa module is off",
    );

    runWithTenant(tenantId, () => {
      setVenueType("gaa_club");
      setFeatureFlags({ gaa: true });
    });
    const onAgent = resolveChatAgent(tenantId, "orchestrator");
    assert.ok(onAgent, "orchestrator resolves with gaa on");
    assert.equal(
      onAgent.tools.filter((t) => GAA_TOOL_SET.has(t.name)).length,
      GAA_TOOL_SET.size,
      "all GAA tools offered when gaa module is on",
    );
    assert.ok(
      onAgent.tools.some((t) => t.name === "create_social_post") &&
        onAgent.tools.some((t) => t.name === "create_workout_program") &&
        onAgent.tools.some((t) => t.name === "manage_circuit"),
      "existing Adonis capabilities + circuit tools remain intact alongside GAA tools",
    );

    // GAA tools must NEVER be deferred behind enable_tool_pack on a GAA club
    const casualRelevant = detectRelevantPacks([{ role: "user", content: "Swap 6 and 11 for Sunday" }]);
    const turn1 = partitionToolsForTurn(onAgent.tools, casualRelevant);
    for (const gaaToolName of GAA_TOOL_SET) {
      assert.ok(
        turn1.activeTools.some((t) => t.name === gaaToolName),
        `${gaaToolName} is active immediately on Turn 1 for a GAA club`,
      );
    }

    await runWithTenant(tenantId, async () => {
      const call = async (name: string, input: Record<string, unknown>) =>
        JSON.parse((await executeTool(name, input, ctx)).text);

      db.insert(schema.clients)
        .values([
          { firstName: "Paudie", lastName: "Maher", phone: "+353872000001" },
          { firstName: "Noel", lastName: "McGrath", phone: "+353872000002" },
          { firstName: "Seamus", lastName: "Callanan", phone: "+353872000003" },
        ])
        .run();

      // 1. Full squad lifecycle: create, rename, archive/restore, bulk upsert, secondaryPosition, preferredSide, remove, delete
      const sqRes = await call("manage_squad", {
        action: "create_squad",
        squadName: "Senior Hurlers",
        code: "hurling",
        primaryColour: "#1d4ed8",
        secondaryColour: "#facc15",
      });
      assert.ok(sqRes.squadId > 0);

      await call("manage_squad", {
        action: "update_squad",
        squadId: sqRes.squadId,
        newName: "Senior Hurling",
        isArchived: true,
      });
      const activeAfterArch = await call("list_squads", {});
      assert.equal(activeAfterArch.squads.length, 0, "archived squad hidden by default");
      const allWithArch = await call("list_squads", { includeArchived: true });
      assert.equal(allWithArch.squads.length, 1);
      assert.equal(allWithArch.squads[0].name, "Senior Hurling", "squad renamed cleanly");

      await call("manage_squad", {
        action: "update_squad",
        squadId: sqRes.squadId,
        isArchived: false,
      });

      const bulkUpsert = await call("manage_squad", {
        action: "bulk_upsert_members",
        squadName: "Senior Hurling",
        members: [
          {
            clientName: "Paudie Maher",
            primaryPosition: "CB",
            secondaryPosition: "LHB",
            positionGroup: "backs",
            defaultJersey: 6,
            preferredSide: "left",
          },
          {
            clientName: "Noel McGrath",
            primaryPosition: "CF",
            positionGroup: "forwards",
            defaultJersey: 11,
            preferredSide: "both",
          },
          {
            clientName: "Seamus Callanan",
            primaryPosition: "FF",
            positionGroup: "forwards",
            defaultJersey: 14,
          },
        ],
      });
      assert.equal(bulkUpsert.updated.length, 3);

      const listRes = await call("list_squads", { squadName: "Senior Hurling" });
      assert.equal(listRes.roster.length, 3);
      assert.equal(listRes.roster.find((r: { name: string }) => r.name === "Paudie Maher").secondaryPosition, "LHB");
      assert.equal(listRes.roster.find((r: { name: string }) => r.name === "Paudie Maher").preferredSide, "left");

      // Temp squad deletion check
      const tempSq = await call("manage_squad", { action: "create_squad", squadName: "Temp Junior C", code: "hurling" });
      const delSq = await call("manage_squad", { action: "delete_squad", squadId: tempSq.squadId });
      assert.equal(delSq.squadId, tempSq.squadId);

      // 2. Standalone circuits CRUD + bulk squad assign/unassign
      const circRes = await call("manage_circuit", {
        action: "create",
        circuitName: "GAA Match Finisher",
        tags: "GAA, Conditioning",
        rounds: 4,
        restBetweenSeconds: 45,
        instructions: "High tempo pitch finisher",
        exercises: [
          { name: "Pitch Shuttles", sets: 1, reps: "40s", restSeconds: 20 },
          { name: "Burpees", sets: 1, reps: "15", restSeconds: 20 },
        ],
      });
      assert.ok(circRes.circuitId > 0);

      await call("manage_circuit", {
        action: "update",
        circuitId: circRes.circuitId,
        rounds: 5,
      });
      const circDetail = await call("list_circuits", { circuitId: circRes.circuitId });
      assert.equal(circDetail.circuit.rounds, 5);
      assert.equal(circDetail.circuit.exercises.length, 2);

      const bulkAssignCirc = await call("assign_to_squad", {
        squadName: "Senior Hurling",
        kind: "circuit",
        targetTitle: "GAA Match Finisher",
      });
      assert.equal(bulkAssignCirc.assignedCount, 3);

      const bulkUnassignCirc = await call("unassign_from_squad", {
        squadName: "Senior Hurling",
        kind: "circuit",
        targetTitle: "GAA Match Finisher",
        positionGroup: "backs",
      });
      assert.equal(bulkUnassignCirc.removedCount, 1, "only backs unassigned");

      // 3. Fixtures CRUD + RSVPs + Attendance + Minutes + Business Context snapshot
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
        venueAddress: "Thurles, Co. Tipperary",
        venueEircode: "E41 V6K8",
      });
      assert.ok(evRes.eventId > 0);

      // Business context automatically reflects GAA squads & upcoming fixtures
      const ctxText = getBusinessContext();
      assert.ok(ctxText.includes("Senior Hurling"), "business context includes active GAA squad");
      assert.ok(ctxText.includes("Loughmore-Castleiney"), "business context includes upcoming fixture");

      // Update any field on the fixture (competition, venueAddress, homeAway)
      await call("update_gaa_event", {
        eventId: evRes.eventId,
        competition: "Munster Senior Championship",
        homeAway: "home",
        venueAddress: "Bohernanave, Thurles",
      });
      const evList = await call("list_gaa_events", { squadName: "Senior Hurling" });
      assert.equal(evList.events[0].competition, "Munster Senior Championship");
      assert.equal(evList.events[0].homeAway, "home");

      // Batch coach RSVP + attendance + minutes
      const rsvpRes = await call("set_gaa_rsvp", {
        eventId: evRes.eventId,
        updates: [
          { playerName: "Paudie Maher", status: "in" },
          { playerName: "Noel McGrath", status: "in" },
          { playerName: "Seamus Callanan", status: "doubtful", reason: "Tight calf" },
        ],
      });
      assert.equal(rsvpRes.applied.length, 3);

      const attRes = await call("set_gaa_attendance", {
        eventId: evRes.eventId,
        markAllInAttended: true,
        updates: [{ playerName: "Paudie Maher", attended: true, minutesPlayed: 60 }],
      });
      assert.ok(attRes.applied.length >= 2);

      const availRes = await call("get_squad_availability", { eventId: evRes.eventId });
      const paudieRow = availRes.players.find((p: { name: string }) => p.name === "Paudie Maher");
      assert.equal(paudieRow.rsvp, "in");
      assert.equal(paudieRow.attended, true);
      assert.equal(paudieRow.minutesPlayed, 60);

      // 4. Team sheet full build, read, surgical swap, patch, unpublish without wiping, copyPrevious
      const sheetRes = await call("set_team_sheet", {
        eventId: evRes.eventId,
        status: "published",
        tacticalNotes: "High press on puckouts",
        slots: [
          { slotNumber: 6, playerName: "Paudie Maher", roleBadge: "captain" },
          { slotNumber: 11, playerName: "Noel McGrath" },
          { slotNumber: 16, playerName: "Seamus Callanan" },
        ],
      });
      assert.equal(sheetRes.status, "published");
      assert.equal(sheetRes.slotCount, 3);

      // Surgical swap: swap #11 and #16 (pitch-to-bench swap!) without specifying status or other slots
      await call("set_team_sheet", {
        eventId: evRes.eventId,
        swaps: [{ slotA: 11, slotB: 16 }],
      });
      const afterSwap = await call("get_team_sheet", { eventId: evRes.eventId });
      assert.equal(afterSwap.status, "published", "swap preserves published status");
      assert.equal(afterSwap.starters.find((s: { slotNumber: number }) => s.slotNumber === 6).playerName, "Paudie Maher");
      assert.equal(afterSwap.starters.find((s: { slotNumber: number }) => s.slotNumber === 11).playerName, "Seamus Callanan");
      assert.equal(afterSwap.subs.find((s: { slotNumber: number }) => s.slotNumber === 16).playerName, "Noel McGrath");

      // Unpublish without wiping any slots
      await call("set_team_sheet", { eventId: evRes.eventId, status: "draft" });
      const afterUnpub = await call("get_team_sheet", { eventId: evRes.eventId });
      assert.equal(afterUnpub.status, "draft");
      assert.equal(afterUnpub.starters.length + afterUnpub.subs.length, 3, "unpublish preserves all slots");

      // Match 2: copyPrevious + clearSlots + delete event check
      const ev2 = await call("create_gaa_event", {
        squadName: "Senior Hurling",
        kind: "match",
        opponent: "Kiladangan",
        date: "2027-01-03",
        startTime: "14:00",
      });
      await call("set_team_sheet", {
        eventId: ev2.eventId,
        copyPrevious: true,
        clearSlots: [16],
        status: "published",
      });
      const ev2Sheet = await call("get_team_sheet", { eventId: ev2.eventId });
      assert.equal(ev2Sheet.starters.length, 2, "copied starters preserved");
      assert.equal(ev2Sheet.subs.length, 0, "cleared sub slot removed");

      const allSheets = await call("get_team_sheet", { squadName: "Senior Hurling" });
      assert.equal(allSheets.teamSheets.length, 2);

      // Delete match 2 cleanly
      const delEv = await call("delete_gaa_event", { eventId: ev2.eventId });
      assert.equal(delEv.eventId, ev2.eventId);

      // Record final scoreline on match 1
      await call("update_gaa_event", {
        eventId: evRes.eventId,
        status: "completed",
        ourGoals: 2,
        ourPoints: 16,
        oppGoals: 1,
        oppPoints: 14,
      });
      const finalList = await call("list_gaa_events", { squadName: "Senior Hurling", status: "completed" });
      assert.equal(finalList.events.length, 1);
      assert.equal(finalList.events[0].score, "2-16 v 1-14");
    });
  });

  console.log("agents/tools.gaa.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
