// Run: npm test -- src/lib/setup/steps.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

// steps.ts imports @/lib/db/tenant (getCurrentTenant) and @/lib/db (db,
// schema), both of which import React's server-only `cache` at module load.
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

const VOCAB = { services: "Classes", members: "Members" } as any;

(async () => {
  const { SETUP_STEPS, setupStepsForBusiness, summarizeSetup } = requireLocal("./steps") as typeof import("./steps");
  const { GAA_CLUB_DEFAULT_MODULES } = requireLocal("../features") as typeof import("../features");

  // All required detected, all optional detected → fully resolved, no next.
  const allTrue = Object.fromEntries(SETUP_STEPS.map((s) => [s.id, true]));
  const full = summarizeSetup(SETUP_STEPS, allTrue, {}, VOCAB);
  assert.equal(full.allResolved, true);
  assert.equal(full.nextHref, null);
  assert.equal(full.requiredDone, full.requiredTotal);
  assert.equal(full.resolved, full.total);

  // Nothing done → not resolved; requiredDone 0; nextHref = first step's action href-or-/setup.
  const none = summarizeSetup(SETUP_STEPS, {}, {}, VOCAB);
  assert.equal(none.allResolved, false);
  assert.equal(none.requiredDone, 0);
  assert.ok(none.nextHref, "nextHref points at the first unresolved step");
  assert.equal(none.resolved, 0);

  // An optional step SKIPPED counts as resolved but not done.
  const optional = SETUP_STEPS.find((s) => s.optional)!;
  const required = SETUP_STEPS.filter((s) => !s.optional);
  const det = Object.fromEntries(required.map((s) => [s.id, true]));
  const withSkip = summarizeSetup(SETUP_STEPS, det, { [optional.id]: true }, VOCAB);
  const row = withSkip.steps.find((s) => s.id === optional.id)!;
  assert.equal(row.skipped, true);
  assert.equal(row.done, false);
  assert.ok(withSkip.resolved >= required.length + 1);

  // requiredTotal is the count of non-optional steps; vocab overrides a title.
  assert.equal(full.requiredTotal, required.length);
  const servicesRow = full.steps.find((s) => s.id === "services")!;
  assert.equal(servicesRow.title, "Classes", "labelKey services → vocab.services");
  const clientsRow = full.steps.find((s) => s.id === "clients")!;
  assert.ok(clientsRow.title.includes("members"), "labelKey members → vocab.members, lowercased mid-sentence");

  // GAA club setup steps reflect GAA operations & omit clinic/gym/marketing steps by default.
  const gaaSteps = setupStepsForBusiness("gaa_club", GAA_CLUB_DEFAULT_MODULES);
  const gaaIds = new Set(gaaSteps.map((s) => s.id));
  assert.ok(gaaIds.has("gaa_squads"), "GAA club includes squads step");
  assert.ok(gaaIds.has("gaa_fixtures"), "GAA club includes fixtures step");
  assert.ok(gaaIds.has("gaa_team_sheet"), "GAA club includes team sheet step");
  assert.ok(gaaIds.has("training_plan"), "GAA club includes conditioning/gym plan step");
  assert.ok(!gaaIds.has("venue"), "GAA club hides clinic/gym scheduling step");
  assert.ok(!gaaIds.has("services"), "GAA club hides bookable services step");
  assert.ok(!gaaIds.has("facebook"), "GAA club hides Facebook Lead Ads when leads is off");
  assert.ok(!gaaIds.has("google"), "GAA club hides Google Business Profile when marketing is off");
  assert.ok(!gaaIds.has("domain"), "GAA club hides sending domain when email_campaigns is off");

  // Pure Coaching gym (e.g. Adonis Coach: workout on, timetable/calendar/leads/marketing off)
  const coachGymSteps = setupStepsForBusiness("gym", {
    workout: true,
    nutrition: true,
    communication: true,
    timetable: false,
    calendar: false,
    leads: false,
    marketing: false,
    content_studio: false,
    email_campaigns: false,
  });
  const coachIds = new Set(coachGymSteps.map((s) => s.id));
  assert.ok(coachIds.has("training_plan"), "Coaching-only gym gets programme builder step");
  assert.ok(!coachIds.has("services"), "Coaching-only gym hides timetable classes step");
  assert.ok(!coachIds.has("facebook"), "Coaching-only gym hides Facebook Lead Ads");
  assert.ok(!coachIds.has("google"), "Coaching-only gym hides Google Business Profile");

  // Full Clinic keeps therapies + marketing channels when enabled.
  const fullClinicSteps = setupStepsForBusiness("clinic", {});
  const clinicIds = new Set(fullClinicSteps.map((s) => s.id));
  assert.ok(clinicIds.has("services"), "Full clinic keeps therapies step");
  assert.ok(clinicIds.has("facebook"), "Full clinic keeps Facebook Lead Ads when leads is on");
  assert.ok(clinicIds.has("google"), "Full clinic keeps Google Business Profile when marketing is on");
  assert.ok(!clinicIds.has("gaa_squads"), "Clinic never shows GAA steps");

  console.log("steps.test.ts: all assertions passed");
})();
