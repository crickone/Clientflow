// Run: npm test -- src/lib/dashboard/tabs.test.ts
//
// Tab storage against a real scratch tenant DB. The properties:
//   1. resolution order: own rows > team default rows > platform Overview;
//   2. resolveTabs never writes (viewing is free);
//   3. the first edit copies the resolved set into the user's own rows;
//   4. add (preset/blank/duplicate), rename, move, delete (never the last),
//      range, reset, and the tab cap;
//   5. makeTeamDefault replaces the team set; other users then start from it.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in tabs.test.ts");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { schema } = requireLocal("../db") as typeof import("../db");
  const tabs = requireLocal("./tabs") as typeof import("./tabs");
  const { MAX_TABS_PER_USER } = requireLocal("./catalog") as typeof import("./catalog");

  const slug = "dashboard-tabs-test";
  const dbFile = `tenants/${slug}/${slug}.db`;
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Dashboard Tabs Test", dbFile) as { id: number };
  const tid = t.id;
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };
  const rowCount = () => getTenantDbById(tid).select().from(schema.dashboards).all().length;
  const ALICE = 101;
  const BOB = 102;

  try {
    runWithTenant(tid, () => {
      // 1 + 2: platform default, and viewing does not write.
      const first = tabs.resolveTabs(ALICE, "clinic");
      assert.equal(first.source, "platform");
      assert.equal(first.tabs.length, 1);
      assert.equal(first.tabs[0].name, "Overview");
      assert.equal(first.tabs[0].presetKey, "overview");
      assert.equal(first.tabs[0].widgets[0].key, "overview.todaysSchedule");
      assert.equal(rowCount(), 0, "resolveTabs never writes");

      // An Overview tab saved with the pre-redesign set (plus the retired
      // needsAttention) is moved onto the current preset; a customised one
      // is left alone.
      const legacy = [
        "overview.todaysBookings", "overview.todaysEarnings", "overview.cashToday", "overview.deferredRevenue",
        "overview.activeClients", "overview.plansExpiring", "overview.newLeads", "overview.unreadMessages",
        "overview.needsAttention", "overview.todaysSchedule", "overview.recentActivity", "overview.revenueTrend",
        "overview.pipelineSnapshot", "overview.upcomingPosts",
      ].map((key) => ({ key, size: "S" }));
      const insertTab = (userId: number, widgets: unknown) =>
        getTenantDbById(tid)
          .insert(schema.dashboards)
          .values({ userId, name: "Overview", presetKey: "overview", position: 0, range: "30d", widgets: JSON.stringify(widgets) })
          .run();
      insertTab(901, legacy);
      assert.equal(tabs.resolveTabs(901, "clinic").tabs[0].widgets[0].key, "overview.todaysSchedule", "an untouched legacy Overview is upgraded");
      insertTab(902, legacy.slice(1));
      assert.equal(tabs.resolveTabs(902, "clinic").tabs[0].widgets[0].key, "overview.todaysEarnings", "a customised Overview is not");
      // The gym Overview of 2026-10 to 2026-12, never changed, moves onto the current gym preset.
      const gymLegacy = [
        "overview.activeMembers", "overview.mrr", "overview.classesThisWeek", "overview.attendance",
        "overview.needsYou", "overview.newLeads", "overview.unreadMessages", "overview.pipelineSnapshot",
        "overview.todaysClasses", "overview.recentActivity", "overview.revenueTrend", "overview.upcomingPosts",
      ].map((key) => ({ key, size: "S" }));
      insertTab(903, gymLegacy);
      assert.deepEqual(
        tabs.resolveTabs(903, "gym").tabs[0].widgets.slice(0, 3).map((w) => w.key),
        ["overview.todaysClasses", "overview.attention", "overview.thisMonth"],
        "an untouched 2026-10 gym Overview is upgraded",
      );
      // The clinic Overview of 2026-10 to 2026-12, never changed, moves onto the current clinic preset.
      const clinicLegacy = [
        "overview.todaysSchedule", "overview.money", "overview.needsYou", "overview.people",
        "overview.revenueTrend", "overview.pipelineSnapshot", "overview.upcomingPosts",
      ].map((key) => ({ key, size: "S" }));
      insertTab(904, clinicLegacy);
      assert.deepEqual(
        tabs.resolveTabs(904, "clinic").tabs[0].widgets.slice(0, 3).map((w) => w.key),
        ["overview.todaysSchedule", "overview.attention", "overview.moneyToday"],
        "an untouched 2026-10 clinic Overview is upgraded",
      );
      // An untouched Email tab from before automated email widgets were added moves onto the current Email preset;
      // a customised Email tab is left alone.
      const emailLegacy = [
        "email.subscribers", "email.openRate", "email.clickRate", "email.credits",
        "email.listGrowth", "email.sendsThisMonth", "email.campaignTable", "email.engagementTrend",
        "email.topLinks", "email.sendTimeHeatmap", "email.deliverability", "email.statusMix",
        "email.suppressions", "email.contactSources",
      ].map((key) => ({ key, size: "S" }));
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 905, name: "Email", presetKey: "email", position: 0, range: "30d", widgets: JSON.stringify(emailLegacy) })
        .run();
      const upgradedEmail = tabs.resolveTabs(905, "clinic").tabs[0].widgets.map((w) => w.key);
      assert.ok(upgradedEmail.includes("email.automatedSent"), "untouched Email tab receives email.automatedSent");
      assert.ok(upgradedEmail.includes("email.automatedActivity"), "untouched Email tab receives email.automatedActivity");
      assert.ok(upgradedEmail.includes("email.automatedByFlow"), "untouched Email tab receives email.automatedByFlow");
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 906, name: "Email", presetKey: "email", position: 0, range: "30d", widgets: JSON.stringify(emailLegacy.slice(0, 4)) })
        .run();
      assert.equal(tabs.resolveTabs(906, "clinic").tabs[0].widgets.length, 4, "customised Email tab is left untouched");

      // An untouched Marketing tab from before landingFunnel merged into scoreboard moves onto the current preset.
      const mktLegacy = [
        "marketing.activeCampaigns", "marketing.campaignLeads", "marketing.blendedCac", "marketing.roas",
        "marketing.scoreboard", "marketing.landingFunnel", "marketing.formSubmissions",
        "marketing.visitorsTrend", "marketing.ratingGap", "marketing.trafficSources",
        "marketing.upcomingSends", "marketing.seasonalDates",
      ].map((key) => ({ key, size: "S" }));
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 907, name: "Marketing", presetKey: "marketing", position: 0, range: "30d", widgets: JSON.stringify(mktLegacy) })
        .run();
      const upgradedMkt = tabs.resolveTabs(907, "clinic").tabs[0].widgets.map((w) => w.key);
      assert.ok(!upgradedMkt.includes("marketing.landingFunnel"), "untouched Marketing tab drops redundant landingFunnel");
      assert.ok(!upgradedMkt.includes("marketing.ratingGap"), "untouched Marketing tab replaces ratingGap with adSpend");
      assert.ok(upgradedMkt.includes("marketing.adSpend"), "untouched Marketing tab receives adSpend");
      assert.equal(upgradedMkt.length, 11, "untouched Marketing tab gets the 11-widget aligned preset");

      // An untouched legacy Sales tab (old 15 lead-pipeline widgets) upgrades to the real customer Sales preset;
      // a customised Sales tab is left alone.
      const legacySales = [
        "sales.newLeads", "sales.conversionRate", "sales.wonThisPeriod", "sales.openPipeline",
        "sales.funnel", "sales.stageDistribution", "sales.timeInStage", "sales.leadsBySource",
        "sales.conversionBySource", "sales.conversionByService", "sales.leadsByCampaign",
        "sales.staleLeads", "sales.slaBreaches", "sales.wonLostTrend", "sales.velocity",
      ].map((key) => ({ key, size: "S" }));
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 908, name: "Sales", presetKey: "sales", position: 0, range: "30d", widgets: JSON.stringify(legacySales) })
        .run();
      const upgradedSales = tabs.resolveTabs(908, "clinic").tabs[0].widgets.map((w) => w.key);
      assert.equal(upgradedSales.length, 10, "untouched legacy Sales tab upgrades to 10-widget customer Sales preset");
      assert.ok(upgradedSales.every((k) => k.startsWith("orders.")), "upgraded Sales tab uses orders.* widgets");
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 909, name: "Sales", presetKey: "sales", position: 0, range: "30d", widgets: JSON.stringify(legacySales.slice(0, 5)) })
        .run();
      assert.equal(tabs.resolveTabs(909, "clinic").tabs[0].widgets.length, 5, "customised Sales tab is left untouched");

      // Untouched gym Finance (old 6 widgets) upgrades to include total payments received + trend.
      const legacyGymFinance = [
        "overview.mrr", "overview.activeMembers", "finance.churn",
        "finance.membersGainedLost", "finance.renewals", "finance.vouchers",
      ].map((key) => ({ key, size: "S" }));
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 910, name: "Finance", presetKey: "finance", position: 0, range: "30d", widgets: JSON.stringify(legacyGymFinance) })
        .run();
      const upgradedGymFin = tabs.resolveTabs(910, "gym").tabs[0].widgets.map((w) => w.key);
      assert.equal(upgradedGymFin.length, 8, "untouched gym Finance upgrades to 8 widgets");
      assert.ok(upgradedGymFin.includes("finance.revenue"), "upgraded gym Finance includes payments received");
      assert.ok(upgradedGymFin.includes("finance.revenueTrend"), "upgraded gym Finance includes payments trend");

      // Untouched Competitors (old 9 widgets) upgrades to include activeAdsCount.
      const legacyCompetitors = [
        "marketing.ratingGap", "competitors.reviewGap", "competitors.newAds", "competitors.researchSpend",
        "competitors.ratingTrend", "competitors.reviewVelocity", "competitors.recentReviews",
        "competitors.activity", "competitors.activeAds",
      ].map((key) => ({ key, size: "S" }));
      getTenantDbById(tid)
        .insert(schema.dashboards)
        .values({ userId: 911, name: "Competitors", presetKey: "competitors", position: 0, range: "30d", widgets: JSON.stringify(legacyCompetitors) })
        .run();
      const upgradedComp = tabs.resolveTabs(911, "clinic").tabs[0].widgets.map((w) => w.key);
      assert.equal(upgradedComp.length, 10, "untouched Competitors upgrades to 10 widgets");
      assert.ok(upgradedComp.includes("competitors.activeAdsCount"), "upgraded Competitors includes activeAdsCount");

      getTenantDbById(tid).delete(schema.dashboards).run();

      // 3: first edit materialises the user's own rows.
      tabs.saveTabWidgets(ALICE, "clinic", 0, [{ key: "overview.newLeads", size: "M" }]);
      const own = tabs.resolveTabs(ALICE, "clinic");
      assert.equal(own.source, "own");
      assert.deepEqual(own.tabs[0].widgets, [{ key: "overview.newLeads", size: "M" }]);
      assert.throws(() => tabs.saveTabWidgets(ALICE, "clinic", 0, [{ key: "x.y", size: "S" }]), /Unknown widget/);

      // 4: add, rename, move, range, delete, reset.
      const blank = tabs.addTab(ALICE, "clinic", { kind: "blank" });
      assert.equal(blank, 1);
      tabs.renameTab(ALICE, "clinic", 1, "  Mine  ");
      const dup = tabs.addTab(ALICE, "clinic", { kind: "duplicate", index: 0 });
      assert.equal(dup, 2);
      let names = tabs.resolveTabs(ALICE, "clinic").tabs.map((x) => x.name);
      assert.deepEqual(names, ["Overview", "Mine", "Overview copy"]);
      tabs.moveTab(ALICE, "clinic", 2, 0);
      names = tabs.resolveTabs(ALICE, "clinic").tabs.map((x) => x.name);
      assert.deepEqual(names, ["Overview copy", "Overview", "Mine"]);
      tabs.setTabRange(ALICE, "clinic", 0, "90d");
      assert.deepEqual(
        tabs.resolveTabs(ALICE, "clinic").tabs.map((x) => x.range),
        ["90d", "90d", "90d"],
        "changing range keeps every tab in sync",
      );
      assert.throws(() => tabs.setTabRange(ALICE, "clinic", 0, "custom"), /range/);
      tabs.deleteTab(ALICE, "clinic", 2);
      tabs.deleteTab(ALICE, "clinic", 1);
      assert.throws(() => tabs.deleteTab(ALICE, "clinic", 0), /last tab/);
      tabs.resetTab(ALICE, "clinic", 0);
      assert.equal(tabs.resolveTabs(ALICE, "clinic").tabs[0].widgets.length, 7, "reset restores the Overview preset");
      assert.throws(() => tabs.renameTab(ALICE, "clinic", 0, "   "), /name/);
      assert.throws(() => tabs.addTab(ALICE, "clinic", { kind: "preset", presetKey: "nope" }), /preset/);
      const beforeWrong = tabs.resolveTabs(ALICE, "clinic").tabs.length;
      assert.throws(() => tabs.addTab(ALICE, "clinic", { kind: "preset", presetKey: "classes" }), /not available for this venue/);
      assert.throws(() => tabs.addTab(ALICE, "gym", { kind: "preset", presetKey: "frontdesk" }), /not available for this venue/);
      assert.equal(tabs.resolveTabs(ALICE, "clinic").tabs.length, beforeWrong, "a refused preset adds nothing");

      // cap
      for (let i = tabs.resolveTabs(ALICE, "clinic").tabs.length; i < MAX_TABS_PER_USER; i++) {
        tabs.addTab(ALICE, "clinic", { kind: "blank" });
      }
      assert.throws(() => tabs.addTab(ALICE, "clinic", { kind: "blank" }), /at most/);

      // 5: team default.
      while (tabs.resolveTabs(ALICE, "clinic").tabs.length > 2) tabs.deleteTab(ALICE, "clinic", 2);
      tabs.makeTeamDefault(ALICE, "clinic");
      const bob = tabs.resolveTabs(BOB, "clinic");
      assert.equal(bob.source, "team");
      assert.equal(bob.tabs.length, 2);
      tabs.renameTab(BOB, "clinic", 1, "Bob's");
      assert.equal(tabs.resolveTabs(BOB, "clinic").source, "own");
      assert.equal(tabs.resolveTabs(ALICE, "clinic").tabs[1].name !== "Bob's", true, "Bob's edit is his own");
      tabs.clearTeamDefault();
      assert.equal(tabs.resolveTabs(9999, "clinic").source, "platform");
    });
    console.log("tabs.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
