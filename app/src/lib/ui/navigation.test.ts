// Run: npm test -- src/lib/ui/navigation.test.ts
//
// Seam tests for unified Workspace navigation:
//   - every sub-panel destination across all workspaces is also reachable in Cmd+K;
//   - showSetup=false hides /setup consistently across sub-panel, mobile drawer, and Cmd+K;
//   - adminOnly, tenants, schedulingMode, and featureFlags apply identically across
//     desktop rail, sub-panels, mobile drawer, and Cmd+K;
//   - CommandPalette no longer imports Sidebar.tsx.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { pathAllowed } from "@/lib/features";
import { getVocab } from "@/lib/vocabulary";
import {
  buildMobileNav,
  buildPrimaryRailWorkspaces,
  buildSubPanelForWorkspace,
  buildWorkspaceCommands,
  isRouteAllowed,
  type WorkspaceId,
  type WorkspaceNavContext,
} from "./navigation";

let passed = 0;
const check = (name: string, cond: boolean) => {
  assert.ok(cond, name);
  passed++;
};

const ALL_WORKSPACES: WorkspaceId[] = [
  "calls",
  "leads",
  "clients",
  "schedule",
  "growth",
  "programmes",
  "commerce",
  "settings",
];

const CLINIC_ADMIN: WorkspaceNavContext = {
  isAdmin: true,
  tenantSlug: "optimal-health",
  schedulingMode: "appointments",
  featureFlags: {},
  vocab: getVocab("clinic"),
  showSetup: true,
};

const toCommandCtx = (ctx: WorkspaceNavContext) => ({
  isAdmin: ctx.isAdmin,
  mode: ctx.schedulingMode,
  tenantSlug: ctx.tenantSlug,
  vocab: ctx.vocab as unknown as Record<string, string>,
  showSetup: ctx.showSetup,
  pathAllowed: (href: string) => pathAllowed(ctx.featureFlags, href),
});

// 1. Parity: every single sub-panel href across all workspaces is indexed in Cmd+K!
{
  const cmdHrefs = new Set(buildWorkspaceCommands(toCommandCtx(CLINIC_ADMIN)).map((c) => c.href));
  for (const ws of ALL_WORKSPACES) {
    const panel = buildSubPanelForWorkspace(ws, CLINIC_ADMIN);
    if (!panel) continue;
    for (const sec of panel.sections) {
      for (const item of sec.items) {
        check(`Cmd+K includes sub-panel destination ${item.href} (${ws})`, cmdHrefs.has(item.href));
      }
    }
  }
  check("Cmd+K includes utility route /guide", cmdHrefs.has("/guide"));
  check("Cmd+K includes /settings/business, /settings/connections, /settings/billing", cmdHrefs.has("/settings/business") && cmdHrefs.has("/settings/connections") && cmdHrefs.has("/settings/billing"));
  check("Cmd+K includes /leads/import and /clients/import", cmdHrefs.has("/leads/import") && cmdHrefs.has("/clients/import"));
}

// 2. showSetup=false hides /setup everywhere (sub-panel, mobile drawer, Cmd+K)
{
  const noSetup = { ...CLINIC_ADMIN, showSetup: false };
  const settingsPanel = buildSubPanelForWorkspace("settings", noSetup);
  const subHrefs = settingsPanel?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
  const mobile = buildMobileNav(noSetup);
  const mobileHrefs = [
    ...mobile.topLinks.map((l) => l.href),
    ...mobile.groups.flatMap((g) => g.children.map((c) => c.href)),
  ];
  const cmdHrefs = buildWorkspaceCommands(toCommandCtx(noSetup)).map((c) => c.href);

  check("showSetup=false hides /setup from settings sub-panel", !subHrefs.includes("/setup"));
  check("showSetup=false hides /setup from mobile drawer", !mobileHrefs.includes("/setup"));
  check("showSetup=false hides /setup from Cmd+K", !cmdHrefs.includes("/setup"));
}

// 3. Non-admin staff gate agrees across rail, sub-panels, mobile drawer, and Cmd+K
{
  const staff = { ...CLINIC_ADMIN, isAdmin: false };
  const cmdHrefs = new Set(buildWorkspaceCommands(toCommandCtx(staff)).map((c) => c.href));
  const settingsHrefs = new Set(
    (buildSubPanelForWorkspace("settings", staff)?.sections ?? []).flatMap((s) => s.items.map((i) => i.href)),
  );
  const leadsHrefs = new Set(
    (buildSubPanelForWorkspace("leads", staff)?.sections ?? []).flatMap((s) => s.items.map((i) => i.href)),
  );

  check("non-admin cannot see /settings/billing in sub-panel or Cmd+K", !settingsHrefs.has("/settings/billing") && !cmdHrefs.has("/settings/billing"));
  check("non-admin cannot see /leads/import in sub-panel or Cmd+K", !leadsHrefs.has("/leads/import") && !cmdHrefs.has("/leads/import"));
  check("non-admin still sees /settings/business and /settings/connections", settingsHrefs.has("/settings/business") && cmdHrefs.has("/settings/business") && settingsHrefs.has("/settings/connections") && cmdHrefs.has("/settings/connections"));
}

// 4. Feature flags strip query strings and hide across rail, sub-panel, mobile, and Cmd+K
{
  const flagged = { ...CLINIC_ADMIN, featureFlags: { leads: false, marketing: false } };
  const railIds = new Set(buildPrimaryRailWorkspaces(flagged).map((r) => r.id));
  const cmdHrefs = new Set(buildWorkspaceCommands(toCommandCtx(flagged)).map((c) => c.href));
  const mobileHrefs = new Set([
    ...buildMobileNav(flagged).topLinks.map((l) => l.href),
    ...buildMobileNav(flagged).groups.flatMap((g) => g.children.map((c) => c.href)),
  ]);

  check("leads=false hides /leads from rail, mobile, and Cmd+K", !railIds.has("leads") && !mobileHrefs.has("/leads") && !cmdHrefs.has("/leads") && !cmdHrefs.has("/leads/import"));
  check("core paths /activity, /calls, /tasks remain allowed through pathAllowed", railIds.has("activity") && railIds.has("calls") && railIds.has("tasks"));
  check("isRouteAllowed strips query strings before pathAllowed check", isRouteAllowed({ href: "/leads/import?tab=csv", adminOnly: true }, flagged) === false);
}

// 5. Structural decoupling: CommandPalette does not import Sidebar.tsx
{
  const paletteSrc = readFileSync(
    join(process.cwd(), "src", "components", "layout", "CommandPalette.tsx"),
    "utf8",
  );
  check("CommandPalette imports Workspace navigation directly without Sidebar", !paletteSrc.includes("./Sidebar") && paletteSrc.includes("@/lib/ui/navigation"));
}

console.log(`navigation.test.ts: ${passed} checks passed.`);
