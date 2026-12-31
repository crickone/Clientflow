import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getVocab } from "@/lib/vocabulary";
import {
  buildPrimaryRailWorkspaces,
  buildSubPanelForWorkspace,
  isSubPanelItemActive,
  resolveActiveWorkspace,
  type WorkspaceNavContext,
} from "./workspaceNav";

const CLINIC_CTX: WorkspaceNavContext = {
  isAdmin: true,
  tenantSlug: "optimal-health",
  schedulingMode: "appointments",
  featureFlags: {},
  vocab: getVocab("clinic"),
  navBadges: { "/adonis": 4, "/communication": 13, "/leads": 2, "/cms": 1 },
  showSetup: true,
};

const GYM_CTX: WorkspaceNavContext = {
  isAdmin: true,
  tenantSlug: "inspire",
  schedulingMode: "timetable",
  featureFlags: {},
  vocab: getVocab("gym"),
  navBadges: {},
  showSetup: false,
};

describe("resolveActiveWorkspace", () => {
  it("maps every major route family to its parent workspace", () => {
    assert.equal(resolveActiveWorkspace("/"), "home");
    assert.equal(resolveActiveWorkspace("/dashboard"), "home");
    assert.equal(resolveActiveWorkspace("/dashboard/sales"), "home");
    assert.equal(resolveActiveWorkspace("/adonis"), "adonis");
    assert.equal(resolveActiveWorkspace("/communication"), "inbox");
    assert.equal(resolveActiveWorkspace("/leads"), "leads");
    assert.equal(resolveActiveWorkspace("/leads/new"), "leads");
    assert.equal(resolveActiveWorkspace("/clients"), "clients");
    assert.equal(resolveActiveWorkspace("/contacts"), "clients");
    assert.equal(resolveActiveWorkspace("/squads"), "clients");
    assert.equal(resolveActiveWorkspace("/appointments"), "schedule");
    assert.equal(resolveActiveWorkspace("/appointments/rota"), "schedule");
    assert.equal(resolveActiveWorkspace("/timetable"), "schedule");
    assert.equal(resolveActiveWorkspace("/attendance"), "schedule");
    assert.equal(resolveActiveWorkspace("/calendar"), "schedule");
    assert.equal(resolveActiveWorkspace("/fixtures"), "schedule");
    assert.equal(resolveActiveWorkspace("/marketing/campaigns"), "growth");
    assert.equal(resolveActiveWorkspace("/campaigns/whatsapp"), "growth");
    assert.equal(resolveActiveWorkspace("/content-studio/ads"), "growth");
    assert.equal(resolveActiveWorkspace("/cms"), "growth");
    assert.equal(resolveActiveWorkspace("/automations/sent"), "growth");
    assert.equal(resolveActiveWorkspace("/nutrition/meals"), "programmes");
    assert.equal(resolveActiveWorkspace("/workout/circuits"), "programmes");
    assert.equal(resolveActiveWorkspace("/forms/checkin"), "programmes");
    assert.equal(resolveActiveWorkspace("/packages"), "commerce");
    assert.equal(resolveActiveWorkspace("/memberships"), "commerce");
    assert.equal(resolveActiveWorkspace("/vouchers"), "commerce");
    assert.equal(resolveActiveWorkspace("/payments"), "commerce");
    assert.equal(resolveActiveWorkspace("/reports"), "commerce");
    assert.equal(resolveActiveWorkspace("/settings/connections"), "settings");
    assert.equal(resolveActiveWorkspace("/staff"), "settings");
    assert.equal(resolveActiveWorkspace("/my-app"), "settings");
    assert.equal(resolveActiveWorkspace("/agents"), "settings");
    assert.equal(resolveActiveWorkspace("/guide"), "guide");
  });
});

describe("buildPrimaryRailWorkspaces", () => {
  it("computes glowing dots and badges accurately from navBadges", () => {
    const items = buildPrimaryRailWorkspaces(CLINIC_CTX);
    const byId = new Map(items.map((i) => [i.id, i]));

    assert.equal(byId.get("adonis")?.hasDot, true);
    assert.equal(byId.get("adonis")?.badge, 4);
    assert.equal(byId.get("adonis")?.hasShellSubPanel, false);

    assert.equal(byId.get("home")?.hasShellSubPanel, false);
    assert.equal(byId.get("home")?.hasDot, false);

    assert.equal(byId.get("inbox")?.hasDot, true);
    assert.equal(byId.get("inbox")?.badge, 13);
    assert.equal(byId.get("inbox")?.hasShellSubPanel, false);

    assert.equal(byId.get("leads")?.hasDot, true);
    assert.equal(byId.get("leads")?.badge, 2);
    assert.equal(byId.get("leads")?.hasShellSubPanel, true);

    assert.equal(byId.get("growth")?.hasDot, true);
    assert.equal(byId.get("growth")?.badge, 1);

    assert.equal(byId.get("clients")?.label, "Clients");
    assert.equal(byId.get("schedule")?.label, "Appointments");
    assert.equal(byId.get("programmes")?.label, "Programmes");
  });

  it("hides admin-only cms dots from staff and adapts venue vocab for gyms", () => {
    const staffItems = buildPrimaryRailWorkspaces({ ...CLINIC_CTX, isAdmin: false });
    const staffGrowth = staffItems.find((i) => i.id === "growth");
    assert.equal(staffGrowth?.hasDot, false);
    assert.equal(staffGrowth?.badge, 0);

    const gymItems = buildPrimaryRailWorkspaces(GYM_CTX);
    const gymById = new Map(gymItems.map((i) => [i.id, i]));
    assert.equal(gymById.get("clients")?.label, "Members");
    assert.equal(gymById.get("schedule")?.label, "Timetable");
    assert.equal(gymById.get("schedule")?.href, "/timetable");
    assert.equal(gymById.get("programmes")?.label, "Coaching");
  });

  it("respects switched-off feature flags and GAA defaults", () => {
    const items = buildPrimaryRailWorkspaces({
      ...CLINIC_CTX,
      featureFlags: { communication: false, leads: false },
    });
    assert.equal(items.some((i) => i.id === "inbox"), false);
    assert.equal(items.some((i) => i.id === "leads"), false);

    const gaaItems = buildPrimaryRailWorkspaces({
      ...GYM_CTX,
      featureFlags: { gaa: true, calendar: false, timetable: false, leads: false },
    });
    const gaaSched = gaaItems.find((i) => i.id === "schedule");
    assert.equal(gaaSched?.label, "Fixtures");
    assert.equal(gaaSched?.href, "/fixtures");
  });
});

describe("buildSubPanelForWorkspace", () => {
  it("returns null for Home, Adonis, Inbox, and Guide", () => {
    assert.equal(buildSubPanelForWorkspace("home", CLINIC_CTX), null);
    assert.equal(buildSubPanelForWorkspace("adonis", CLINIC_CTX), null);
    assert.equal(buildSubPanelForWorkspace("inbox", CLINIC_CTX), null);
    assert.equal(buildSubPanelForWorkspace("guide", CLINIC_CTX), null);
  });

  it("switches Schedule & Commerce items cleanly between clinic, gym, and hybrid modes", () => {
    const clinicSched = buildSubPanelForWorkspace("schedule", CLINIC_CTX);
    const clinicHrefs = clinicSched?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
    assert.ok(clinicHrefs.includes("/appointments"));
    assert.ok(clinicHrefs.includes("/appointments/rota"));
    assert.ok(!clinicHrefs.includes("/timetable"));
    assert.equal(clinicSched?.primaryAction?.href, "/appointments/new");

    const gymSched = buildSubPanelForWorkspace("schedule", GYM_CTX);
    const gymHrefs = gymSched?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
    assert.ok(gymHrefs.includes("/timetable"));
    assert.ok(gymHrefs.includes("/attendance"));
    assert.ok(!gymHrefs.includes("/appointments"));
    assert.equal(gymSched?.primaryAction, undefined);

    const hybridSched = buildSubPanelForWorkspace("schedule", {
      ...CLINIC_CTX,
      schedulingMode: "hybrid",
    });
    const hybridHrefs = hybridSched?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
    assert.ok(hybridHrefs.includes("/appointments"));
    assert.ok(hybridHrefs.includes("/timetable"));
    assert.equal(hybridSched?.title, "Schedule");

    const clinicCommerce = buildSubPanelForWorkspace("commerce", CLINIC_CTX);
    const ccHrefs = clinicCommerce?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
    assert.ok(ccHrefs.includes("/packages"));
    assert.ok(ccHrefs.includes("/memberships"));
    assert.ok(ccHrefs.includes("/vouchers"));
    assert.ok(!ccHrefs.includes("/session-packages"));
  });

  it("gates tenant-specific and setup-specific Settings items properly", () => {
    const clinicSettings = buildSubPanelForWorkspace("settings", CLINIC_CTX);
    const clinicHrefs = clinicSettings?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
    assert.ok(clinicHrefs.includes("/training"));
    assert.ok(clinicHrefs.includes("/setup"));
    assert.ok(clinicHrefs.includes("/agents"));

    const gymSettings = buildSubPanelForWorkspace("settings", GYM_CTX);
    const gymHrefs = gymSettings?.sections.flatMap((s) => s.items.map((i) => i.href)) ?? [];
    assert.ok(!gymHrefs.includes("/training"));
    assert.ok(!gymHrefs.includes("/setup"));
  });

  it("matches client directory query filter links accurately", () => {
    const panel = buildSubPanelForWorkspace("clients", CLINIC_CTX)!;
    const viewItems = panel.sections[0]!.items;
    const allItem = viewItems[0]!;
    const activeItem = viewItems[1]!;
    const expiringItem = viewItems[2]!;

    assert.equal(isSubPanelItemActive(allItem, "/clients", new URLSearchParams()), true);
    assert.equal(isSubPanelItemActive(allItem, "/clients", new URLSearchParams("filter=active")), false);
    assert.equal(isSubPanelItemActive(activeItem, "/clients", new URLSearchParams("filter=active")), true);
    assert.equal(isSubPanelItemActive(expiringItem, "/clients", new URLSearchParams("plan=ending")), true);
  });
});
