// Run: npm test -- src/lib/campaigns/plan.test.ts
//
// Pure tests for findApprovedLandingAsset — the public landing-page render
// gate (Campaign Engine Slice 2, Task 3). plan.ts has zero runtime imports
// (see its header comment), so — like prompts.test.ts — this loads with a
// plain static import, no react-server shim needed (unlike store.test.ts,
// which tests the SAME underlying plan.ts helpers but only via store.ts's
// re-export, and so needs the shim store.ts's DB module graph requires).
//
// This gate is the whole security-relevant surface of Task 3's render
// decision: get either half wrong (campaign status OR asset approval) and a
// building/unlaunched campaign, or an unapproved draft, leaks to a public,
// unauthenticated visitor. Every case below is chosen to catch exactly that
// kind of mistake.
import assert from "node:assert/strict";

import {
  STATIC_ADS_PER_PRODUCT,
  adProductFromTitle,
  buildCampaignAssetPlan,
  effectiveCampaignStatus,
  findApprovedLandingAsset,
  isCampaignPastEnd,
  staticAdAssetTitle,
  type LandingAssetLike,
} from "./plan";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

const approvedLanding: LandingAssetLike = { kind: "landing_page", status: "approved" };
const draftedLanding: LandingAssetLike = { kind: "landing_page", status: "drafted" };
const pendingLanding: LandingAssetLike = { kind: "landing_page", status: "pending" };
const approvedOffer: LandingAssetLike = { kind: "offer", status: "approved" };
const approvedBlog: LandingAssetLike = { kind: "blog", status: "approved" };

// ── the happy paths: 'ready' and 'active' both render ──
check(
  "status 'ready' + approved landing_page -> returns the asset",
  findApprovedLandingAsset("ready", [approvedOffer, approvedLanding]) === approvedLanding,
);
check(
  "status 'active' + approved landing_page -> returns the asset",
  findApprovedLandingAsset("active", [approvedLanding]) === approvedLanding,
);

// ── campaign not live: every non-{ready,active} status -> null, even with an approved asset ──
check(
  "status 'building' + approved landing_page -> null (not live yet)",
  findApprovedLandingAsset("building", [approvedLanding]) === null,
);
check(
  "status 'complete' + approved landing_page -> null (terminal)",
  findApprovedLandingAsset("complete", [approvedLanding]) === null,
);
check(
  "status 'archived' + approved landing_page -> null (terminal)",
  findApprovedLandingAsset("archived", [approvedLanding]) === null,
);

// ── campaign live, but no usable landing asset -> null ──
check("status 'ready' + no assets at all -> null", findApprovedLandingAsset("ready", []) === null);
check(
  "status 'ready' + landing_page still 'drafted' (not approved) -> null",
  findApprovedLandingAsset("ready", [draftedLanding]) === null,
);
check(
  "status 'ready' + landing_page still 'pending' -> null",
  findApprovedLandingAsset("ready", [pendingLanding]) === null,
);
check(
  "status 'ready' + only OTHER kinds approved (offer, blog) -> null (kind must match too)",
  findApprovedLandingAsset("ready", [approvedOffer, approvedBlog]) === null,
);

// ── kind-filtering correctness: an approved landing_page among other approved assets is found specifically ──
check(
  "picks the landing_page asset out of a full approved kit, not just 'any approved'",
  findApprovedLandingAsset("active", [approvedOffer, approvedLanding, approvedBlog]) === approvedLanding,
);

// ── defensive: more than one qualifying asset never throws, deterministically returns the first match ──
check(
  "two approved landing_page rows -> returns the first in array order (never throws)",
  findApprovedLandingAsset("ready", [approvedLanding, { kind: "landing_page", status: "approved" }]) ===
    approvedLanding,
);

// ── the real CampaignAsset shape (extra fields) round-trips through unchanged — proves genericity ──
{
  const realAsset = { id: 42, campaignId: 7, kind: "landing_page" as const, status: "approved" as const, body: "{}" };
  const result = findApprovedLandingAsset("ready", [realAsset]);
  check("generic: returns the FULL asset object (id/campaignId/body preserved), not just kind/status", result === realAsset && result?.body === "{}");
}

// ── per-product static ads planning (3 static ads per product, distinct from social) ──
check("STATIC_ADS_PER_PRODUCT is 3", STATIC_ADS_PER_PRODUCT === 3);
check(
  'staticAdAssetTitle with product -> "Static ads — Hyperbaric Oxygen (3 versions)"',
  staticAdAssetTitle("Hyperbaric Oxygen") === "Static ads — Hyperbaric Oxygen (3 versions)",
);
check(
  'staticAdAssetTitle without product -> "Static ads (3 versions)"',
  staticAdAssetTitle() === "Static ads (3 versions)",
);
check(
  'adProductFromTitle extracts product from "Static ads — Hyperbaric Oxygen (3 versions)"',
  adProductFromTitle("Static ads — Hyperbaric Oxygen (3 versions)") === "Hyperbaric Oxygen",
);
check(
  'adProductFromTitle extracts product from "Ad copy - Infrared Sauna"',
  adProductFromTitle("Ad copy - Infrared Sauna") === "Infrared Sauna",
);
check(
  'adProductFromTitle returns null for generic "Static ads (3 versions)" or "Ad copy"',
  adProductFromTitle("Static ads (3 versions)") === null && adProductFromTitle("Ad copy") === null,
);
{
  const defaultPlan = buildCampaignAssetPlan();
  check(
    "buildCampaignAssetPlan() defaults to 12 assets with 1 google_post and 1 static ad set",
    defaultPlan.length === 12 &&
      defaultPlan.filter((a) => a.kind === "google_post").length === 1 &&
      defaultPlan.filter((a) => a.kind === "ad_copy").length === 1,
  );
  const multi = buildCampaignAssetPlan(["Hands-on massage", "Hyperbaric oxygen", "Infrared sauna", "hyperbaric oxygen"]);
  const adAssets = multi.filter((a) => a.kind === "ad_copy");
  check(
    "buildCampaignAssetPlan(3 distinct products + 1 dupe) creates 3 per-product static ad assets",
    adAssets.length === 3 &&
      adAssets.map((a) => adProductFromTitle(a.title)).join("|") === "Hands-on massage|Hyperbaric oxygen|Infrared sauna",
  );
  check(
    "buildCampaignAssetPlan keeps sortOrder gapless 0..N-1",
    multi.every((a, i) => a.sortOrder === i),
  );
  check(
    "buildCampaignAssetPlan keeps organic social posts separate (still 3 social assets)",
    multi.filter((a) => a.kind === "social").length === 3,
  );
}

// ── automatic end-date completion (isCampaignPastEnd / effectiveCampaignStatus) ──
check(
  "active campaign before endsOn stays active",
  !isCampaignPastEnd({ status: "active", endsOn: "2026-12-24" }, "2026-12-05") &&
    effectiveCampaignStatus({ status: "active", endsOn: "2026-12-24" }, "2026-12-05") === "active",
);
check(
  "active campaign on its endsOn date stays active (inclusive)",
  !isCampaignPastEnd({ status: "active", endsOn: "2026-12-01" }, "2026-12-01") &&
    effectiveCampaignStatus({ status: "active", endsOn: "2026-12-01" }, "2026-12-01") === "active",
);
check(
  "active campaign the day after endsOn is past end -> effective status 'complete'",
  isCampaignPastEnd({ status: "active", endsOn: "2026-12-01" }, "2026-12-02") &&
    effectiveCampaignStatus({ status: "active", endsOn: "2026-12-01" }, "2026-12-02") === "complete",
);
check(
  "open-ended active campaign (endsOn null or blank) never auto-completes",
  !isCampaignPastEnd({ status: "active", endsOn: null }, "2026-12-05") &&
    !isCampaignPastEnd({ status: "active", endsOn: "" }, "2026-12-05") &&
    !isCampaignPastEnd({ status: "active", endsOn: "not-a-date" }, "2026-12-05"),
);
check(
  "ready / building / archived campaigns past endsOn keep their status",
  effectiveCampaignStatus({ status: "ready", endsOn: "2026-11-01" }, "2026-12-05") === "ready" &&
    effectiveCampaignStatus({ status: "building", endsOn: "2026-11-01" }, "2026-12-05") === "building" &&
    effectiveCampaignStatus({ status: "archived", endsOn: "2026-11-01" }, "2026-12-05") === "archived",
);

console.log(`\nplan.test.ts: ${passed} checks passed.`);
