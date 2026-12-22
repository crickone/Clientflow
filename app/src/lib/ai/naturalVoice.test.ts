// Run: npm test -- src/lib/ai/naturalVoice.test.ts
import assert from "node:assert/strict";
import {
  humanizeLegacyOptimalHealthProfile,
  NATURAL_WRITING_RULES,
} from "./naturalVoice";

// 1. Rules explicitly enforce contractions, digits, and ban AI tells
assert.ok(NATURAL_WRITING_RULES.includes("don't"));
assert.ok(NATURAL_WRITING_RULES.includes("30 mins"));
assert.ok(NATURAL_WRITING_RULES.includes("binary contrasts"));
assert.ok(NATURAL_WRITING_RULES.includes("rarely representative"));

// 2. Humanizes legacy Optimal Health profile while keeping every real fact intact
{
  const legacy = {
    businessName: "Optimal Health",
    phone: "083 867 2844",
    location: "Unit 12m, Ard Gaoithe Business Park, Clonmel, Co. Tipperary",
    brief:
      "Optimal Health & Recovery is a recovery clinic inside Inspire at Ard Gaoithe Business Park, Clonmel. You do not need to be an athlete, and you do not need to know which therapy you want before you arrive — tell us what you are hoping to get out of it and we will point you at the right one.\n\nEvery session is guided. Someone shows you in and sets you up; you are never left to work out the equipment yourself. We stay available for the whole session, and if we do not think a therapy suits what you are after, we will say so. There is no recovery from the recovery — you go back to your day.",
    voiceNotes:
      "Calm, plain and grounded — the room is quiet and the writing should be too. Irish English.",
    marketingBrain:
      "You are the marketing engine for Optimal Health & Recovery at Inspire, a recovery clinic in Clonmel, Co. Tipperary.\n" +
      "HIFEM chair: a focused electromagnetic field makes the pelvic-floor muscles contract strongly and repeatedly while you sit fully clothed. It is a muscle-training session, not a passive one.\n" +
      "The honest version: who a therapy is NOT for, and the fact that we will tell you.\n" +
      "CALL TO ACTION: call 083 867 2844. The ask is a block, not a single session. We recommend starting with at least five, because recovery works by repetition and one session is rarely representative. Do not offer a single or trial session in a call to action. Never sell the block on a promised result; sell it on the fact that this is how the therapy is meant to be used. Do not quote a block price unless it is in the connected service list.",
  };

  const first = humanizeLegacyOptimalHealthProfile(legacy);
  assert.equal(first.changed, true);
  assert.ok(first.next.brief.includes("You don't need to be an athlete"));
  assert.ok(first.next.brief.includes("no downtime afterwards"));
  assert.ok(!first.next.brief.includes("There is no recovery from the recovery"));
  assert.ok(first.next.voiceNotes.includes("everyday contractions"));
  assert.ok(!first.next.marketingBrain.includes("rarely representative"));
  assert.ok(!first.next.marketingBrain.includes("not a passive one"));
  assert.ok(first.next.marketingBrain.includes("083 867 2844"), "keeps real phone");
  assert.ok(first.next.marketingBrain.includes("block of 5"), "keeps 5-session block CTA");
  assert.ok(first.next.marketingBrain.includes("pelvic-floor"), "keeps clinical mechanism");

  // Idempotent on second run
  const second = humanizeLegacyOptimalHealthProfile(first.next);
  assert.equal(second.changed, false);
}

// 3. Leaves other tenants (e.g. Inspire) completely untouched
{
  const inspire = {
    businessName: "Inspire Health & Fitness",
    brief: "A community strength and conditioning gym in Clonmel.",
    voiceNotes: "Straight forward, no fluff",
    marketingBrain: "You are the marketing engine for Inspire.",
  };
  const res = humanizeLegacyOptimalHealthProfile(inspire);
  assert.equal(res.changed, false);
  assert.deepEqual(res.next, inspire);
}

console.log("ai/naturalVoice.test.ts: all assertions passed");
