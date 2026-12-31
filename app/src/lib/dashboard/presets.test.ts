// Run: npm test -- src/lib/dashboard/presets.test.ts
//
// Every preset must be a valid layout for each venue: known keys, allowed
// sizes, and no widget that does not apply to that venue. Pure.
import assert from "node:assert/strict";
import { CATALOG_BY_KEY, validateLayout } from "./catalog";
import { SIZE_SPAN } from "./types";
import {
  ALL_VENUES,
  CLINIC_OVERVIEW_REPLACED,
  GYM_OVERVIEW_REPLACED,
  LEGACY_OVERVIEW_KEYS,
  OVERVIEW_PRESET_KEY,
  PRESETS,
  presetAppliesTo,
  presetWidgets,
  resetClinicOverview,
  resetGymOverview,
} from "./presets";

const keys = new Set<string>();
for (const p of PRESETS) {
  assert.ok(!keys.has(p.key), `${p.key} unique`);
  keys.add(p.key);
  for (const venue of ["clinic", "gym"] as const) {
    const refs = p.widgets[venue];
    if (!presetAppliesTo(p, venue)) {
      assert.equal(refs.length, 0, `${p.key}/${venue}: preset does not apply, list must be empty`);
      assert.equal(presetWidgets(p.key, venue), null, `${p.key}/${venue}: no layout for a venue it does not apply to`);
      continue;
    }
    assert.ok(refs.length > 0, `${p.key}/${venue} has widgets`);
    assert.doesNotThrow(() => validateLayout(refs), `${p.key}/${venue} validates`);
    for (const r of refs) {
      const meta = CATALOG_BY_KEY.get(r.key)!;
      assert.ok(meta.venues.includes(venue), `${p.key}/${venue}: ${r.key} applies to ${venue}`);
    }
  }
}
assert.ok(keys.has(OVERVIEW_PRESET_KEY), "overview preset exists");
assert.equal(presetWidgets("nope", "clinic"), null);
assert.ok(keys.has("sales"), "sales preset exists");
assert.equal(PRESETS.find((p) => p.key === "sales")!.icon, "Receipt");
for (const venue of ["clinic", "gym"] as const) {
  const salesWidgets = presetWidgets("sales", venue)!;
  assert.equal(salesWidgets.length, 10, `sales/${venue} has 10 real-sales widgets`);
  assert.ok(salesWidgets.every((r) => r.key.startsWith("orders.")), `sales/${venue} only contains customer sales widgets`);
  assert.ok(
    salesWidgets.every((r) => CATALOG_BY_KEY.get(r.key)!.sensitivity === "financial"),
    `sales/${venue} widgets are gated as financial`,
  );
  assert.equal(salesWidgets.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, `sales/${venue} rows are full`);
}
assert.ok(keys.has("leads"), "leads preset exists");
assert.equal(PRESETS.find((p) => p.key === "leads")!.name, "Leads & Pipeline");
for (const venue of ["clinic", "gym"] as const) {
  const leadWidgets = presetWidgets("leads", venue)!;
  assert.equal(leadWidgets.length, 15, `leads/${venue} has 15 pipeline widgets`);
  assert.ok(leadWidgets.every((r) => r.key.startsWith("sales.")), `leads/${venue} keeps legacy sales.* keys`);
  assert.equal(leadWidgets.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, `leads/${venue} rows are full`);
}
assert.ok(keys.has("marketing"), "marketing preset exists");
for (const venue of ["clinic", "gym"] as const) {
  const mktWidgets = presetWidgets("marketing", venue)!;
  assert.equal(mktWidgets.length, 11, `marketing/${venue} has 11 widgets`);
  assert.ok(!mktWidgets.some((r) => r.key === "marketing.landingFunnel"), `marketing/${venue} merged landingFunnel into scoreboard`);
  assert.ok(!mktWidgets.some((r) => r.key === "marketing.ratingGap"), `marketing/${venue} moved ratingGap out to Competitors`);
  assert.ok(mktWidgets.some((r) => r.key === "marketing.adSpend"), `marketing/${venue} includes adSpend`);
  assert.equal(mktWidgets.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, `marketing/${venue} rows are full`);
}
assert.ok(keys.has("email"), "email preset exists");
for (const venue of ["clinic", "gym"] as const) {
  const emailWidgets = presetWidgets("email", venue)!;
  assert.equal(emailWidgets.length, 17, `email/${venue} has 17 widgets`);
  assert.equal(emailWidgets.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, `email/${venue} rows are full`);
}
assert.ok(keys.has("communication"), "communication preset exists");
for (const venue of ["clinic", "gym"] as const) {
  assert.equal(presetWidgets("communication", venue)!.length, 13, `communication/${venue} has 13 widgets`);
}

assert.deepEqual(PRESETS.find((p) => p.key === "frontdesk")!.venues, ["clinic"]);
assert.equal(presetWidgets("frontdesk", "clinic")!.length, 12, "frontdesk/clinic has 12 widgets");
assert.deepEqual(PRESETS.find((p) => p.key === "classes")!.venues, ["gym"]);
assert.equal(presetWidgets("classes", "gym")!.length, 11, "classes/gym has 11 widgets");
assert.ok(keys.has("finance"), "finance preset exists");
assert.equal(PRESETS.find((p) => p.key === "finance")!.venues, undefined, "finance applies to both venues");
const finClinic = presetWidgets("finance", "clinic")!;
const finGym = presetWidgets("finance", "gym")!;
assert.equal(finClinic.length, 9, "finance/clinic has 9 widgets");
assert.equal(finGym.length, 8, "finance/gym has 8 widgets");
assert.ok(finGym.some((r) => r.key === "finance.revenue"), "finance/gym shows total payments received");
assert.ok(finGym.some((r) => r.key === "finance.revenueTrend"), "finance/gym shows payments trend");
assert.equal(finClinic.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, "finance/clinic rows are full");
assert.equal(finGym.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, "finance/gym rows are full");
assert.ok(keys.has("vouchers"), "vouchers preset exists");
assert.equal(PRESETS.find((p) => p.key === "vouchers")!.icon, "Gift");
for (const venue of ["clinic", "gym"] as const) {
  const vw = presetWidgets("vouchers", venue)!;
  assert.equal(vw.length, 8, `vouchers/${venue} has 8 widgets`);
  assert.ok(vw.every((r) => r.key.startsWith("vouchers.")), `vouchers/${venue} only contains voucher widgets`);
  assert.ok(vw.every((r) => CATALOG_BY_KEY.get(r.key)!.sensitivity === "financial"), `vouchers/${venue} widgets are gated as financial`);
  assert.equal(vw.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, `vouchers/${venue} rows are full`);
}
assert.ok(keys.has("content"), "content preset exists");
assert.equal(PRESETS.find((p) => p.key === "content")!.name, "Content Studio");
assert.equal(PRESETS.find((p) => p.key === "social")!.name, "Social Media");
assert.ok(keys.has("website"), "website preset exists");
for (const venue of ["clinic", "gym"] as const) {
  assert.equal(presetWidgets("content", venue)!.length, 10, `content/${venue} has 10 widgets`);
  assert.equal(presetWidgets("website", venue)!.length, 11, `website/${venue} has 11 widgets`);
}
assert.ok(keys.has("competitors"), "competitors preset exists");
assert.ok(keys.has("ai"), "ai preset exists");
for (const venue of ["clinic", "gym"] as const) {
  const compWidgets = presetWidgets("competitors", venue)!;
  assert.equal(compWidgets.length, 10, `competitors/${venue} has 10 widgets`);
  assert.ok(compWidgets.some((r) => r.key === "competitors.activeAdsCount"), `competitors/${venue} includes activeAdsCount`);
  assert.equal(compWidgets.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, `competitors/${venue} rows are full`);
  assert.equal(presetWidgets("ai", venue)!.length, 8, `ai/${venue} has 8 widgets`);
}
for (const p of PRESETS) assert.ok(ALL_VENUES.some((v) => presetAppliesTo(p, v)), `${p.key} applies somewhere`);

// Clinic Overview (2026-12): appointments and needs attention side by side,
// the Today money strip, then the other tiles in their earlier order.
const clinic = presetWidgets("overview", "clinic")!;
assert.deepEqual(
  clinic.map((r) => `${r.key}:${r.size}`),
  [
    "overview.todaysSchedule:M",
    "overview.attention:M",
    "overview.moneyToday:XL",
    "overview.people:S",
    "overview.revenueTrend:L",
    "overview.pipelineSnapshot:M",
    "overview.upcomingPosts:M",
  ],
);
for (const k of CLINIC_OVERVIEW_REPLACED) assert.ok(!clinic.some((r) => r.key === k), `${k} is replaced on the clinic Overview`);
for (const k of ["overview.todaysSchedule", "overview.attention", "overview.moneyToday"]) {
  assert.equal(CATALOG_BY_KEY.get(k)!.bare, true, `${k} is drawn without a card`);
}
// The strip holds the money tile's figures, so it is as hidden from staff as that tile.
assert.equal(CATALOG_BY_KEY.get("overview.moneyToday")!.sensitivity, CATALOG_BY_KEY.get("overview.money")!.sensitivity);
assert.ok(CATALOG_BY_KEY.get("overview.attention")!.venues.includes("clinic"), "Needs attention applies to clinics");
// Every tile of the previous clinic Overview is still there, or replaced.
for (const k of LEGACY_OVERVIEW_KEYS.clinic[LEGACY_OVERVIEW_KEYS.clinic.length - 1]) {
  assert.ok(clinic.some((r) => r.key === k) || CLINIC_OVERVIEW_REPLACED.includes(k), `${k} kept or replaced`);
}
// The preset fills whole rows on the four-track grid, so no gaps.
assert.equal(clinic.reduce((n, r) => n + SIZE_SPAN[r.size], 0) % 4, 0, "clinic rows are full");
const clinicReset = resetClinicOverview(
  [
    { key: "overview.money", size: "S" },
    { key: "frontdesk.noShowRate", size: "S" },
    { key: "gone.widget", size: "S" },
    { key: "overview.needsYou", size: "L" },
    { key: "overview.people", size: "M" },
  ],
  (k) => CATALOG_BY_KEY.has(k),
  40,
);
assert.deepEqual(clinicReset, [...clinic, { key: "frontdesk.noShowRate", size: "S" }], "clinic reset: preset, then the extras");
assert.deepEqual(resetClinicOverview(clinicReset, (k) => CATALOG_BY_KEY.has(k), 40), clinicReset, "clinic reset is idempotent");
// Gym Overview (2026-12): classes and needs attention side by side, the month
// strip, then the other tiles in their earlier relative order. The strip
// stands in for the three figure tiles, so they are not shown twice.
const gym = presetWidgets("overview", "gym")!;
assert.deepEqual(
  gym.map((r) => `${r.key}:${r.size}`),
  [
    "overview.todaysClasses:M",
    "overview.attention:M",
    "overview.thisMonth:XL",
    "overview.newLeads:S",
    "overview.unreadMessages:S",
    "overview.pipelineSnapshot:M",
    "overview.classesThisWeek:S",
    "overview.recentActivity:L",
    "overview.revenueTrend:XL",
    "overview.upcomingPosts:M",
  ],
);
for (const k of GYM_OVERVIEW_REPLACED) assert.ok(!gym.some((r) => r.key === k), `${k} is replaced on the gym Overview`);
for (const k of ["overview.todaysClasses", "overview.attention", "overview.thisMonth"]) {
  assert.equal(CATALOG_BY_KEY.get(k)!.bare, true, `${k} is drawn without a card`);
}
// Every tile of the previous gym Overview is still there, or replaced.
for (const k of LEGACY_OVERVIEW_KEYS.gym[LEGACY_OVERVIEW_KEYS.gym.length - 1]) {
  assert.ok(gym.some((r) => r.key === k) || GYM_OVERVIEW_REPLACED.includes(k), `${k} kept or replaced`);
}

// resetGymOverview: preset first, the business's own extras after in saved
// order and size, replaced and unknown keys dropped, capped, idempotent.
const known = (k: string) => CATALOG_BY_KEY.has(k);
const saved = [
  { key: "overview.mrr", size: "S" as const },
  { key: "classes.noShows", size: "M" as const },
  { key: "overview.newLeads", size: "M" as const },
  { key: "gone.widget", size: "S" as const },
  { key: "overview.needsYou", size: "L" as const },
  { key: "finance.churn", size: "S" as const, range: "90d" as const },
];
const reset = resetGymOverview(saved, known, 40);
assert.deepEqual(reset, [...gym, { key: "classes.noShows", size: "M" }, { key: "finance.churn", size: "S", range: "90d" }]);
assert.deepEqual(resetGymOverview(reset, known, 40), reset, "idempotent");
assert.deepEqual(resetGymOverview([], known, 40), gym, "an empty tab gets the preset");
assert.equal(resetGymOverview(saved, known, gym.length + 1).length, gym.length + 1, "capped at max");
reset[0].size = "XL";
assert.equal(presetWidgets("overview", "gym")![0].size, "M", "the reset returns copies");

// presetWidgets returns a copy: mutating it must not change the preset.
clinic[0].size = "XL";
assert.equal(presetWidgets("overview", "clinic")![0].size, "M");

console.log("presets.test.ts: ok");
