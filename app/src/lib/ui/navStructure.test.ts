// Run: npm test -- src/lib/ui/navStructure.test.ts
import assert from "node:assert/strict";

import {
  ADONIS_LINK_DEF,
  DASHBOARD_LINK_DEF,
  NAV_GROUP_DEFS,
  NAV_TOP_DEFS,
  PALETTE_SUB_GROUP_DEFS,
} from "./navStructure";
import { buildCommands } from "./commands";

// 1. Sidebar groups must stay strictly single-level (no nested sub-accordions).
for (const group of NAV_GROUP_DEFS) {
  assert.ok(group.children.length > 0, `Group "${group.label}" must not be empty`);
  for (const child of group.children) {
    assert.equal("children" in child, false, `Nested sub-group found under "${group.label}": keep sidebar flat`);
  }
}

// 2. Zero duplicate labels across all sidebar links (prevents "Contacts" / "Packages" ambiguity).
const sidebarLinks = [
  ADONIS_LINK_DEF,
  DASHBOARD_LINK_DEF,
  ...NAV_TOP_DEFS,
  ...NAV_GROUP_DEFS.flatMap((g) => g.children),
];
const seenLabels = new Set<string>();
for (const link of sidebarLinks) {
  const key = link.label.toLowerCase();
  assert.ok(!seenLabels.has(key), `Duplicate sidebar label "${link.label}"`);
  seenLabels.add(key);
}

// 3. Disambiguated labels for historically confusing pairs.
const byHref = new Map(sidebarLinks.map((l) => [l.href, l.label]));
assert.equal(byHref.get("/dashboard"), "Home");
assert.equal(byHref.get("/marketing/campaigns"), "Campaign kits");
assert.equal(byHref.get("/campaigns"), "Broadcasts & email");
assert.equal(byHref.get("/session-packages"), "Package plans");
assert.equal(byHref.get("/packages"), "Client bundles");

// 4. Every sub-workspace route remains searchable in Cmd+K.
const allCmds = buildCommands(
  [ADONIS_LINK_DEF, DASHBOARD_LINK_DEF, ...NAV_TOP_DEFS, ...NAV_GROUP_DEFS, ...PALETTE_SUB_GROUP_DEFS],
  { isAdmin: true, mode: "appointments", tenantSlug: "optimal-health", pathAllowed: () => true },
);
const cmdHrefs = new Set(allCmds.map((c) => c.href));
for (const required of [
  "/campaigns/whatsapp",
  "/campaigns/contacts",
  "/campaigns/domains",
  "/nutrition/meals",
  "/nutrition/foods",
  "/workout/exercises",
  "/workout/circuits",
  "/workout/library",
  "/forms/checkin",
  "/forms/habits",
]) {
  assert.ok(cmdHrefs.has(required), `Cmd+K missing sub-route ${required}`);
}

console.log("navStructure.test.ts: all checks passed.");
