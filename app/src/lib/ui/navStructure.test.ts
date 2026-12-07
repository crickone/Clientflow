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

// 3. Disambiguated labels for historically confusing pairs + slim sidebar budget.
const byHref = new Map(sidebarLinks.map((l) => [l.href, l.label]));
assert.equal(byHref.get("/dashboard"), "Home");
assert.equal(byHref.get("/marketing/campaigns"), "Campaign kits");
assert.equal(byHref.get("/marketing/outreach"), "Corporate outreach");
assert.equal(byHref.get("/campaigns"), "Broadcasts & email");
assert.equal(byHref.get("/packages"), "Bundles & vouchers");
assert.equal(byHref.get("/memberships"), "Memberships & plans");

// Keep the visible sidebar lean (<= 23 links for an admin in either mode).
for (const mode of ["appointments", "timetable"] as const) {
  const visible = sidebarLinks.filter((l) => !l.mode || l.mode === mode);
  assert.ok(visible.length <= 23, `Sidebar too noisy in ${mode} mode (${visible.length} links)`);
}

// 4. Every sub-workspace route remains searchable in Cmd+K.
const allCmds = buildCommands(
  [ADONIS_LINK_DEF, DASHBOARD_LINK_DEF, ...NAV_TOP_DEFS, ...NAV_GROUP_DEFS, ...PALETTE_SUB_GROUP_DEFS],
  { isAdmin: true, mode: "appointments", tenantSlug: "optimal-health", pathAllowed: () => true },
);
const cmdHrefs = new Set(allCmds.map((c) => c.href));
for (const required of [
  "/contacts",
  "/calendar",
  "/vouchers",
  "/memberships",
  "/my-app",
  "/marketing/calendar",
  "/marketing/research",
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
  "/adonis?tab=queue",
  "/agents",
  "/marketing/schedule",
  "/automations/sent",
  "/appointments/rota",
  "/change-password",
]) {
  assert.ok(cmdHrefs.has(required), `Cmd+K missing sub-route ${required}`);
}

// 5. Non-admin staff can reach Settings (for their own Notifications / Change password).
const staffCmds = buildCommands(
  [ADONIS_LINK_DEF, DASHBOARD_LINK_DEF, ...NAV_TOP_DEFS, ...NAV_GROUP_DEFS, ...PALETTE_SUB_GROUP_DEFS],
  { isAdmin: false, mode: "appointments", tenantSlug: "optimal-health", pathAllowed: () => true },
);
const staffHrefs = new Set(staffCmds.map((c) => c.href));
assert.ok(staffHrefs.has("/settings"), "Staff must be able to reach /settings");
assert.ok(staffHrefs.has("/change-password"), "Staff must be able to reach /change-password");
assert.ok(!staffHrefs.has("/agents"), "Non-admin staff must not see admin-only /agents");
assert.ok(!staffHrefs.has("/marketing/outreach"), "Non-admin staff must not see admin-only /marketing/outreach");

// 6. Mode-gating separates clinic bundles (/packages) from gym package plans (/session-packages)
//    and shows attendance + calendar cleanly in gym mode.
const gymCmds = buildCommands(
  [ADONIS_LINK_DEF, DASHBOARD_LINK_DEF, ...NAV_TOP_DEFS, ...NAV_GROUP_DEFS, ...PALETTE_SUB_GROUP_DEFS],
  { isAdmin: true, mode: "timetable", tenantSlug: "gym-test", pathAllowed: () => true },
);
const gymHrefs = new Set(gymCmds.map((c) => c.href));
assert.ok(cmdHrefs.has("/packages") && !cmdHrefs.has("/session-packages"), "Clinic mode shows /packages only");
assert.ok(gymHrefs.has("/session-packages") && !gymHrefs.has("/packages"), "Gym mode shows /session-packages only");
assert.ok(gymHrefs.has("/attendance") && gymHrefs.has("/calendar") && gymHrefs.has("/vouchers"), "Gym mode keeps Attendance, Diary, and Vouchers in Cmd+K");

console.log("navStructure.test.ts: all checks passed.");
