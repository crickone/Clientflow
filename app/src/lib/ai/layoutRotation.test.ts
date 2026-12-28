// Run: npm test -- src/lib/ai/layoutRotation.test.ts
import assert from "node:assert/strict";

import {
  pickPostLayoutPlan,
  pickRedesignAlternatives,
  rememberRecentArchetypes,
} from "./layoutRotation";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

// 1. Consecutive carousels NEVER repeat the same cover or closer
let recentCovers: string[] = [];
let recentClosers: string[] = [];
let recentMiddles: string[] = [];
const chosenCovers: string[] = [];
const chosenClosers: string[] = [];

for (let i = 0; i < 4; i++) {
  const plan = pickPostLayoutPlan({
    slideCount: 4,
    hasPhotography: true,
    hasSignatureGround: true,
    topic: `Topic ${i}`,
    history: { recentCovers, recentClosers, recentSingles: [], recentMiddles },
    random: () => 0,
  });
  chosenCovers.push(plan.recommendedSequence[0]);
  chosenClosers.push(plan.recommendedSequence[3]);
  recentCovers = rememberRecentArchetypes(recentCovers, [plan.recommendedSequence[0]], 4);
  recentClosers = rememberRecentArchetypes(recentClosers, [plan.recommendedSequence[3]], 2);
  recentMiddles = rememberRecentArchetypes(recentMiddles, plan.recommendedSequence.slice(1, 3), 4);
}

check("4 consecutive carousels produce 4 distinct cover archetypes", new Set(chosenCovers).size === 4);
check("consecutive carousels never repeat the previous closer", chosenClosers[0] !== chosenClosers[1] && chosenClosers[1] !== chosenClosers[2]);

// 2. Consecutive single-slide posts rotate across 5 distinct layouts
let recentSingles: string[] = [];
const singles: string[] = [];
for (let i = 0; i < 5; i++) {
  const plan = pickPostLayoutPlan({
    slideCount: 1,
    hasPhotography: true,
    hasSignatureGround: false,
    topic: `Strength training tip ${i}`,
    history: { recentCovers: [], recentClosers: [], recentSingles, recentMiddles: [] },
    random: () => 0,
  });
  singles.push(plan.recommendedSequence[0]);
  recentSingles = rememberRecentArchetypes(recentSingles, [plan.recommendedSequence[0]], 4);
}
check("5 consecutive single posts produce 5 distinct layouts", new Set(singles).size === 5);

// 3. Opening hours topic automatically recommends schedule-hours
const hoursPlan = pickPostLayoutPlan({
  slideCount: 1,
  hasPhotography: true,
  hasSignatureGround: true,
  topic: "Christmas opening hours for next week",
  history: { recentCovers: [], recentClosers: [], recentSingles: [], recentMiddles: [] },
});
check("opening hours topic picks schedule-hours", hoursPlan.recommendedSequence[0] === "schedule-hours");

// 4. Without photography, zero photo archetypes are picked
const noPhotoPlan = pickPostLayoutPlan({
  slideCount: 4,
  hasPhotography: false,
  hasSignatureGround: false,
  topic: "Why consistency beats intensity",
  history: { recentCovers: [], recentClosers: [], recentSingles: [], recentMiddles: [] },
});
check("no-photo carousel avoids photo covers", noPhotoPlan.recommendedSequence[0] === "editorial-statement-cover");
check("no-photo carousel avoids photo closers", noPhotoPlan.recommendedSequence[3] === "bold-cta-card");

// 5. Redesign alternatives always exclude current archetype
const alts = pickRedesignAlternatives("photo-poster-cover", true, 0, 3);
check("redesign alternatives return 3 options excluding current", alts.length === 3 && !alts.includes("photo-poster-cover"));

console.log(`\nlayoutRotation: ${passed} checks passed`);
