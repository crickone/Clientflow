// Run: npm test -- src/lib/gaa/gaa.test.ts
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
  const { saveProgram, getProgram } = req("../workout") as typeof import("../workout");
  const { saveCircuit } = req("../circuits") as typeof import("../circuits");
  const { startSession, startCircuitSession, getSession, saveSessionSets, finishSession, listSessions } = req("../workoutLog") as typeof import("../workoutLog");
  const { conditioningSummary } = req("../workoutLogModel") as typeof import("../workoutLogModel");
  const { formatConditioningTarget } = req("../workoutModel") as typeof import("../workoutModel");
  const { assignClientCircuit } = req("../coaching/assignments") as typeof import("../coaching/assignments");
  const { assignedWorkoutPrograms } = req("../clientApp") as typeof import("../clientApp");
  const { assignedClientCircuits } = req("../coaching/assignments") as typeof import("../coaching/assignments");
  const {
    formationLines,
    formatGaaScore,
    gaaMatchOutcome,
    startingSlotNumbers,
    venueMapsHref,
  } = req("./model") as typeof import("./model");
  const {
    assignToSquad,
    copyPreviousTeamSheetSlots,
    createGaaEvent,
    createSquad,
    getClientPublishedTeamSheet,
    getClientPublishedTeamSheetById,
    getOrCreateTeamSheetForEvent,
    listClientGaaEvents,
    listClientPublishedTeamSheets,
    listEventAvailability,
    listSquads,
    saveTeamSheet,
    setEventRsvp,
    updateGaaEvent,
    upsertSquadMember,
  } = req("./store") as typeof import("./store");

  // Pure model checks
  assert.equal(startingSlotNumbers(15).length, 15, "15-a-side has 15 starting slots");
  assert.equal(formationLines(15).map((l) => l.slots.length).join("-"), "1-3-3-2-3-3", "classic GAA 1-3-3-2-3-3 layout");
  assert.equal(startingSlotNumbers(13).length, 13, "13-a-side has 13 starting slots");
  assert.equal(startingSlotNumbers(11).length, 11, "11-a-side has 11 starting slots");
  assert.equal(startingSlotNumbers(9).length, 9, "9-a-side has 9 starting slots");
  assert.equal(formatGaaScore(2, 14, true), "2-14 (20)");
  assert.equal(formatGaaScore(1, 5), "1-05");
  assert.equal(gaaMatchOutcome({ ourGoals: 2, ourPoints: 14, oppGoals: 1, oppPoints: 16 }), "win");
  assert.equal(gaaMatchOutcome({ ourGoals: 1, ourPoints: 12, oppGoals: 2, oppPoints: 9 }), "draw");
  assert.ok(venueMapsHref({ venueEircode: "E41 V6K8" })?.includes("E41%20V6K8"));

  await withScratchTenant(`gaa-core-${Date.now()}`, async (tenantId) => {
    await runWithTenant(tenantId, async () => {
      const p1 = db.insert(schema.clients).values({ firstName: "Seamus", lastName: "Callanan", phone: "+353871000001" }).returning().get();
      const p2 = db.insert(schema.clients).values({ firstName: "Ronan", lastName: "Maher", phone: "+353871000002" }).returning().get();
      const p3 = db.insert(schema.clients).values({ firstName: "Jason", lastName: "Forde", phone: "+353871000003" }).returning().get();

      const senior = createSquad({ name: "Senior Hurling", code: "hurling", ageGroup: "Senior", primaryColour: "#1d4ed8", secondaryColour: "#facc15" });
      upsertSquadMember({ squadId: senior.id, clientId: p1.id, primaryPosition: "FF", positionGroup: "forwards", defaultJersey: 14, availabilityStatus: "fit" });
      upsertSquadMember({ squadId: senior.id, clientId: p2.id, primaryPosition: "CB", positionGroup: "backs", defaultJersey: 6, availabilityStatus: "fit" });
      upsertSquadMember({ squadId: senior.id, clientId: p3.id, primaryPosition: "CF", positionGroup: "forwards", defaultJersey: 11, availabilityStatus: "injured", availabilityNote: "Hamstring tweak" });

      const summaries = listSquads();
      assert.equal(summaries.length, 1);
      assert.equal(summaries[0].memberCount, 3);
      assert.equal(summaries[0].fitCount, 2);
      assert.equal(summaries[0].injuredCount, 1);

      // Bulk squad assignment by positionGroup + standalone circuit assignment
      const progId = saveProgram({
        title: "Pre-Season Conditioning",
        type: "detailed",
        status: "active",
        tags: ["gaa"],
        summary: null,
        content: null,
        uploadFilename: null,
        uploadOriginalName: null,
        days: [{ week: 1, name: "Pitch Conditioning", instructions: null, exercises: [] }],
      });
      const circuitId = saveCircuit({
        name: "GAA Match Finisher",
        tags: ["conditioning"],
        rounds: 4,
        restBetweenSeconds: 60,
        instructions: "High tempo",
        exercises: [],
      });

      const triggers: string[] = [];
      const notify = async (k: string) => { triggers.push(k); };

      const forwardsAssign = await assignToSquad({ squadId: senior.id, kind: "workout_program", targetId: progId, positionGroup: "forwards", notify });
      assert.equal(forwardsAssign.totalTargeted, 2);
      assert.equal(forwardsAssign.assignedCount, 2);
      assert.equal(assignedWorkoutPrograms(p1.id).length, 1);
      assert.equal(assignedWorkoutPrograms(p2.id).length, 0, "backs excluded when filtered to forwards");

      const circuitAssign = await assignToSquad({ squadId: senior.id, kind: "circuit", targetId: circuitId, notify });
      assert.equal(circuitAssign.assignedCount, 3);
      assert.equal(assignedClientCircuits(p2.id).length, 1);
      assert.equal(triggers.length, 5, "triggers fired once per new assignment");

      // Fixture + RSVP + Team Sheet draft/publish + copy from previous
      const match1 = createGaaEvent({
        squadId: senior.id,
        kind: "match",
        opponent: "Thurles Sarsfields",
        competition: "County Senior League",
        homeAway: "away",
        date: "2026-12-27",
        startTime: "14:00",
        meetTime: "12:45",
        venueName: "Semple Stadium",
        venueEircode: "E41 V6K8",
      });

      setEventRsvp({ eventId: match1.id, clientId: p1.id, status: "in" });
      setEventRsvp({ eventId: match1.id, clientId: p3.id, status: "out", reason: "Hamstring" });

      const avail = listEventAvailability(match1.id);
      assert.equal(avail.find((a) => a.clientId === p1.id)?.rsvpStatus, "in");
      assert.equal(avail.find((a) => a.clientId === p2.id)?.rsvpStatus, null);
      assert.equal(avail.find((a) => a.clientId === p3.id)?.rsvpStatus, "out");

      const sheet1 = getOrCreateTeamSheetForEvent(match1.id)!;
      assert.equal(sheet1.status, "draft");
      assert.equal(getClientPublishedTeamSheet(p1.id, match1.id), null, "draft team sheet hidden from players");

      const saved = saveTeamSheet(sheet1.id, {
        status: "published",
        tacticalNotes: "High press on puckouts",
        slots: [
          { slotNumber: 6, clientId: p2.id, roleBadge: "captain" },
          { slotNumber: 14, clientId: p1.id },
          { slotNumber: 16, clientId: p3.id },
        ],
      })!;
      assert.equal(saved.status, "published");
      assert.equal(saved.slots.length, 3);
      assert.equal(saved.slots[0].roleBadge, "captain");
      assert.equal(getClientPublishedTeamSheet(p1.id, match1.id)?.slots.length, 3, "published team sheet visible to squad players");

      const playerEvents = listClientGaaEvents(p1.id);
      assert.equal(playerEvents.length, 1);
      assert.equal(playerEvents[0].myRsvp, "in");
      assert.equal(playerEvents[0].isMySquad, true);
      assert.equal(playerEvents[0].publishedTeamSheetId, sheet1.id);
      assert.equal(playerEvents[0].mySelectedSlot, 14);

      // Club member not yet assigned to any squad still sees active club fixtures & published team sheets (never drafts)
      const pClubOnly = db.insert(schema.clients).values({ firstName: "Club", lastName: "Member", phone: "+353871000099" }).returning().get();
      const clubMemberEvents = listClientGaaEvents(pClubOnly.id);
      assert.equal(clubMemberEvents.length, 1, "unassigned club member sees active club fixtures");
      assert.equal(clubMemberEvents[0].isMySquad, false);
      assert.equal(clubMemberEvents[0].publishedTeamSheetId, sheet1.id);
      assert.equal(getClientPublishedTeamSheet(pClubOnly.id, match1.id)?.slots.length, 3, "unassigned club member can view published team sheet");
      assert.equal(getClientPublishedTeamSheetById(pClubOnly.id, sheet1.id)?.slots.length, 3, "unassigned club member can fetch published sheet image by id");
      const clubMemberSheets = listClientPublishedTeamSheets(pClubOnly.id);
      assert.equal(clubMemberSheets.length, 1);
      assert.equal(clubMemberSheets[0].starterCount, 2);
      assert.equal(clubMemberSheets[0].subCount, 1);

      // Match 2 copies slots from Match 1 (draft remains hidden from all players)
      const match2 = createGaaEvent({
        squadId: senior.id,
        kind: "match",
        opponent: "Kiladangan",
        date: "2027-01-03",
        startTime: "14:00",
      });
      const sheet2 = getOrCreateTeamSheetForEvent(match2.id)!;
      const copied = copyPreviousTeamSheetSlots(sheet2.id)!;
      assert.equal(copied.slots.length, 3, "copies previous match lineup");
      assert.equal(getClientPublishedTeamSheet(pClubOnly.id, match2.id), null, "draft sheet stays hidden from unassigned club member too");
      assert.equal(getClientPublishedTeamSheetById(pClubOnly.id, sheet2.id), null, "draft sheet image stays hidden from players");

      // Post-match scoreline — completed fixture remains visible to players alongside its published team sheet
      assert.equal(
        updateGaaEvent(match1.id, { status: "completed", ourGoals: 2, ourPoints: 18, oppGoals: 1, oppPoints: 15 }),
        true,
      );
      const afterComplete = listClientGaaEvents(p1.id);
      assert.equal(afterComplete.length, 2, "completed match remains visible in player fixtures & results");
      assert.equal(afterComplete.find((e) => e.id === match1.id)?.ourGoals, 2);

      // Phase 2: Cardio & Circuit blocks in a workout program + standalone circuit logging + session RPE
      const condProgId = saveProgram({
        title: "Hurling Pre-Season Pitch & Gym",
        type: "detailed",
        status: "active",
        tags: ["gaa", "conditioning"],
        summary: null,
        content: null,
        uploadFilename: null,
        uploadOriginalName: null,
        days: [
          {
            week: 1,
            name: "Speed & MAS",
            instructions: "Pitch session",
            exercises: [
              {
                exerciseId: null,
                section: "workout",
                name: "Pitch MAS Shuttles",
                blockType: "cardio",
                cardioModality: "pitch_shuttles",
                distanceM: 1200,
                durationSec: 240,
                intervals: 6,
                workSec: 30,
                restSeconds: 30,
                targetPace: "15s/100m",
                targetRpe: 8,
                sets: 6,
                reps: "1",
                notes: "Keep turn tight",
                muscleGroups: [],
              },
              {
                exerciseId: null,
                section: "cooldown",
                name: "Match-Pace Circuit",
                blockType: "circuit",
                circuitMode: "emom",
                intervals: 4,
                workSec: 40,
                restSeconds: 20,
                targetRpe: 9,
                sets: 4,
                reps: "1 round",
                notes: null,
                muscleGroups: [],
              },
            ],
          },
        ],
      });
      const loadedProg = getProgram(condProgId)!;
      assert.equal(loadedProg.days[0].exercises[0].blockType, "cardio");
      assert.equal(loadedProg.days[0].exercises[0].distanceM, 1200);
      assert.ok(formatConditioningTarget(loadedProg.days[0].exercises[0]).includes("shuttles"));
      assert.equal(loadedProg.days[0].exercises[1].blockType, "circuit");
      assert.equal(loadedProg.days[0].exercises[1].circuitMode, "emom");

      const condStart = startSession(p1.id, loadedProg, 0);
      if (!condStart.ok) throw new Error(condStart.error);
      const condSession = getSession(p1.id, condStart.sessionId)!;
      assert.equal(condSession.exercises[0].blockType, "cardio");
      assert.equal(condSession.exercises[0].cardioMeta?.intervals, 6);
      saveSessionSets(p1.id, condSession.id, [
        {
          id: condSession.exercises[0].id,
          sets: [{ weightKg: null, reps: null, done: true, distanceM: 1200, durationSec: 240, rpe: 8 }],
        },
        {
          id: condSession.exercises[1].id,
          sets: [{ weightKg: null, reps: null, done: true, roundsCompleted: 4, durationSec: 240, rpe: 9 }],
        },
      ]);
      finishSession(p1.id, condSession.id, { sessionRpe: 8.5, soreness: 3 });

      const circWithEx = saveCircuit({
        name: "10-Min Core & Burpee Finisher",
        tags: ["gaa"],
        rounds: 3,
        restBetweenSeconds: 45,
        instructions: "All out",
        exercises: [
          { exerciseId: null, section: "workout", name: "Burpees", sets: 3, reps: "15", restSeconds: 20, notes: null, muscleGroups: [] },
        ],
      });
      await assignClientCircuit(p1.id, circWithEx);
      const circStart = startCircuitSession(p1.id, circWithEx);
      if (!circStart.ok) throw new Error(circStart.error);
      const circSession = getSession(p1.id, circStart.sessionId)!;
      assert.equal(circSession.exercises.length, 1);
      assert.equal(circSession.exercises[0].blockType, "circuit");
      saveSessionSets(p1.id, circSession.id, [
        {
          id: circSession.exercises[0].id,
          sets: [{ weightKg: null, reps: null, done: true, roundsCompleted: 3, durationSec: 360, rpe: 8 }],
        },
      ]);
      finishSession(p1.id, circSession.id, { sessionRpe: 8 });

      const hist = listSessions(p1.id, 10);
      const summary = conditioningSummary(hist);
      assert.equal(summary.totalDistanceKm30, 1.2);
      assert.equal(summary.totalMinutes30, 14);
      assert.equal(summary.sessions30, 2);
      assert.equal(summary.avgRpe30, 8.3);
    });
  });

  console.log("gaa/gaa.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
