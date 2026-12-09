// Run: npm test -- src/lib/campaigns/results.test.ts
//
// Boundary tests for the canonical campaign results module (`results.ts`)
// against a scratch tenant DB (`withScratchTenant`) and an injected fake
// ad-spend adapter:
//   1. Ad-spend adapter is called strictly ONCE per campaign (single & batch).
//   2. Full scoreboard + revenue + Meta/manual spend + kit extras math.
//   3. `cfaRatioPct === roas * 100` single-source-of-truth invariant.
//   4. Zero-division guard matrix (leads=0, sales=0, adSpend=0, views=0, upfront=0, all-0).
//   5. Tracked vs legacy landing-page views fallback + parity across pages,
//      dashboard (`scoredCampaigns`), and Adonis (`get_campaign_results`).
//   6. Voucher-store campaign attribution (views + orders + landingUrl).
//   7. `toCampaignMetrics` JSON-safe projection for `<CampaignRows>`.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in results.test.ts");
      },
    };
  }
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

function unfence(text: string) {
  const open = "<untrusted_external_content>";
  const close = "</untrusted_external_content>";
  const a = text.indexOf(open);
  const b = text.indexOf(close);
  assert.ok(a !== -1 && b > a, "tool output is fenced as untrusted content");
  return JSON.parse(text.slice(a + open.length, b).trim());
}

(async () => {
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { createCampaign, getCampaign } = requireLocal("./store") as typeof import("./store");
  const { pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { resolveEntryStageId, resolveStageIdByRole } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { NURTURE_TRIGGER_KEY } = requireLocal("../automations/nurture") as typeof import("../automations/nurture");
  const {
    computeCampaignPerformance,
    computeCampaignScoreboard,
    computePanelMetrics,
    getCampaignResults,
    getCampaignResultsBatch,
    toCampaignMetrics,
  } = requireLocal("./results") as typeof import("./results");
  const { scoredCampaigns } = requireLocal("../dashboard/metrics/marketingQueries") as typeof import("../dashboard/metrics/marketingQueries");
  const { executeTool } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { MODELS } = requireLocal("../ai/client") as typeof import("../ai/client");

  // ── Pure unified math & cfaRatioPct === roas * 100 + zero-division guards ──

  {
    const cases = [
      { leads: 13, sales: 4, converts: 3, adSpendCents: 10000, aiBuildCents: 120, upfrontCashCents: 18000, mrrCents: 5000, landingViews: 200 },
      { leads: 10, sales: 2, converts: 2, adSpendCents: 13000, aiBuildCents: 0, upfrontCashCents: 18000, mrrCents: 0, landingViews: 100 },
      { leads: 5, sales: 1, converts: 1, adSpendCents: 10000, aiBuildCents: 0, upfrontCashCents: 6000, mrrCents: 0, landingViews: 50 },
      { leads: 5, sales: 1, converts: 1, adSpendCents: 10000, aiBuildCents: 0, upfrontCashCents: 0, mrrCents: 9000, landingViews: 50 },
      { leads: 5, sales: 1, converts: 1, adSpendCents: 0, aiBuildCents: 0, upfrontCashCents: 18000, mrrCents: 0, landingViews: 50 },
      { leads: 0, sales: 0, converts: 0, adSpendCents: 10000, aiBuildCents: 0, upfrontCashCents: 0, mrrCents: 0, landingViews: 200 },
      { leads: 0, sales: 0, converts: 0, adSpendCents: 0, aiBuildCents: 0, upfrontCashCents: 0, mrrCents: 0, landingViews: 0 },
    ];
    for (const c of cases) {
      const perf = computeCampaignPerformance(c);
      const sb = computeCampaignScoreboard(c);
      const pm = computePanelMetrics(c);
      assert.equal(perf.roas, sb.roas);
      assert.equal(perf.cfaCovered, sb.cfaCovered);
      assert.equal(perf.cacCents, sb.cacCents);
      assert.equal(perf.conversionRatePct, sb.conversionRatePct);
      assert.equal(perf.costPerLeadCents, pm.costPerLeadCents);
      assert.equal(perf.revenuePerSaleCents, pm.revenuePerSaleCents);
      assert.equal(perf.viewToLeadPct, pm.viewToLeadPct);
      assert.equal(perf.cfaRatioPct, pm.cfaRatioPct);
      assert.equal(perf.totalUpfrontCents, pm.totalUpfrontCents);
      if (perf.roas === null) {
        assert.equal(perf.cfaRatioPct, null);
      } else {
        assert.equal(perf.cfaRatioPct, perf.roas * 100, "cfaRatioPct must equal roas * 100");
      }
      for (const [k, v] of Object.entries(perf)) {
        if (typeof v === "number") assert.ok(Number.isFinite(v), `${k} must be finite, got ${v}`);
      }
    }

    // Specific zero-division guard matrix matching panelMetrics.test.ts
    const base = { leads: 13, sales: 4, converts: 3, adSpendCents: 10000, aiBuildCents: 0, upfrontCashCents: 18000, mrrCents: 0, landingViews: 200 };
    assert.equal(computeCampaignPerformance({ ...base, leads: 0 }).costPerLeadCents, null);
    assert.equal(computeCampaignPerformance({ ...base, leads: 0 }).viewToLeadPct, 0);
    assert.equal(computeCampaignPerformance({ ...base, leads: 0 }).conversionRatePct, null);
    assert.equal(computeCampaignPerformance({ ...base, sales: 0 }).revenuePerSaleCents, null);
    assert.equal(computeCampaignPerformance({ ...base, adSpendCents: 0 }).costPerLeadCents, null);
    assert.equal(computeCampaignPerformance({ ...base, adSpendCents: 0 }).cacCents, null);
    assert.equal(computeCampaignPerformance({ ...base, adSpendCents: 0 }).roas, null);
    assert.equal(computeCampaignPerformance({ ...base, adSpendCents: 0 }).cfaRatioPct, null);
    assert.equal(computeCampaignPerformance({ ...base, adSpendCents: 0 }).cfaCovered, false);
    assert.equal(computeCampaignPerformance({ ...base, landingViews: 0 }).viewToLeadPct, null);
    const zeroUpfront = computeCampaignPerformance({ ...base, upfrontCashCents: 0 });
    assert.equal(zeroUpfront.revenuePerSaleCents, 0);
    assert.equal(zeroUpfront.roas, 0);
    assert.equal(zeroUpfront.cfaRatioPct, 0);
    assert.equal(zeroUpfront.totalUpfrontCents, 0);
  }

  // ── Scratch-tenant DB boundary tests ───────────────────────────────────────

  const NOW = Date.parse("2026-11-29T12:00:00Z");

  await withScratchTenant(`campaign-results-test-${Date.now()}`, async (tenantId) => {
    await runWithTenant(tenantId, async () => {
      // Seed one live CMS site for landingUrl tests.
      db.insert(schema.sites)
        .values({ slug: "demo", name: "Demo Clinic", status: "live", primaryHost: "demo.ie" })
        .run();

      const mkClient = (n: number) =>
        db
          .insert(schema.clients)
          .values({ firstName: `C${n}`, lastName: "Test", phone: `000000100${n}`, email: `c${n}@example.com` })
          .returning()
          .get().id;

      // Campaign 1: tracked views + legacy counter (tracked wins), online + offline sales, MRR, email, follow-up, Meta + manual spend.
      const tracked = createCampaign({
        name: "Spring Reset",
        slug: "spring-reset",
        startsOn: "2026-01-01",
        endsOn: "2026-12-31",
        offer: "Intro 3-pack",
        skipCalendarNote: true,
      });
      db.update(schema.campaigns)
        .set({ status: "active", adSpendCents: 4000, landingViews: 999 })
        .where(eq(schema.campaigns.id, tracked.id))
        .run();

      const board1 = pipelineForCampaign(tracked.id)!.id;
      const entry1 = resolveEntryStageId(board1)!;
      const won1 = resolveStageIdByRole("won", board1)!;
      const buyer = mkClient(1);
      const offline = mkClient(2);
      const offer = db
        .insert(schema.offers)
        .values({ campaignId: tracked.id, title: "Intro 3-pack", priceCents: 6000, useByDate: "2026-12-31", createdAt: NOW, updatedAt: NOW })
        .returning()
        .get();
      const orderPay = db
        .insert(schema.payments)
        .values({ clientId: buyer, amountEur: 60, paymentMethod: "card", createdAt: new Date("2026-03-10T10:00:00Z") })
        .returning()
        .get();
      db.insert(schema.offerOrders)
        .values([
          { offerId: offer.id, stripeAccountId: "acct_test", currency: "eur", amountCents: 6000, status: "paid", clientId: buyer, paymentId: orderPay.id, createdAt: NOW, paidAt: NOW },
          { offerId: offer.id, stripeAccountId: "acct_test", currency: "eur", amountCents: 6000, refundedCents: 2000, status: "paid", clientId: buyer, createdAt: NOW, paidAt: NOW },
          { offerId: offer.id, stripeAccountId: "acct_test", currency: "eur", amountCents: 6000, status: "pending", createdAt: NOW },
        ])
        .run();
      db.insert(schema.payments)
        .values({ clientId: offline, amountEur: 80, paymentMethod: "card", createdAt: new Date("2026-03-15T10:00:00Z") })
        .run();
      db.insert(schema.clientMemberships)
        .values({ clientId: offline, membershipName: "Monthly", priceCents: 4500, status: "active", startDate: "2026-03-20" })
        .run();

      const insertedLeads = db
        .insert(schema.leads)
        .values([
          { source: "offer", campaign: tracked.name, pipelineId: board1, stageId: won1, clientId: buyer },
          { source: "form", campaign: tracked.name, pipelineId: board1, stageId: won1, clientId: offline },
          { source: "form", campaign: tracked.name, pipelineId: board1, stageId: entry1, email: "enq1@example.com" },
          { source: "form", campaign: tracked.name, pipelineId: board1, stageId: entry1, email: "enq2@example.com" },
          { source: "whatsapp", campaign: tracked.name, pipelineId: board1, stageId: entry1, inboxOnly: true },
          { source: "checkout", campaign: tracked.name, pipelineId: board1, stageId: entry1, email: "dropped@example.com" },
        ])
        .returning()
        .all();

      // Tracked page views across both production and dev mount paths (15 + 10 = 25); should override legacy 999.
      db.insert(schema.sitePageViewsDaily)
        .values([
          { siteId: 1, day: "2026-03-10", path: "/c/spring-reset", views: 15, uniques: 12 },
          { siteId: 1, day: "2026-03-11", path: "/site/demo/c/spring-reset", views: 10, uniques: 8 },
          { siteId: 1, day: "2026-03-11", path: "/c/spring-reset-2", views: 500, uniques: 400 },
        ])
        .run();

      // Sent + scheduled emails and assets
      const sentEmail = db
        .insert(schema.emailCampaigns)
        .values({
          name: "Spring Launch",
          subject: "Hello",
          fromName: "Demo",
          fromEmail: "hello@demo.ie",
          bodyHtml: "<p>Hi</p>",
          audience: '{"kind":"all_subscribed"}',
          status: "sent",
        })
        .returning()
        .get();
      const [s1] = db
        .insert(schema.campaignSends)
        .values([
          { campaignId: sentEmail.id, email: "a@example.com", providerMessageId: "m1", status: "delivered" },
          { campaignId: sentEmail.id, email: "b@example.com", providerMessageId: "m2", status: "delivered" },
        ])
        .returning()
        .all();
      db.insert(schema.emailEvents)
        .values([
          { campaignId: sentEmail.id, sendId: s1.id, event: "delivered" },
          { campaignId: sentEmail.id, sendId: s1.id, event: "opened" },
        ])
        .run();
      const scheduledEmail = db
        .insert(schema.emailCampaigns)
        .values({
          name: "Spring Reminder",
          subject: "Last chance",
          fromName: "Demo",
          fromEmail: "hello@demo.ie",
          bodyHtml: "<p>Last chance</p>",
          audience: '{"kind":"all_subscribed"}',
          status: "scheduled",
        })
        .returning()
        .get();
      db.insert(schema.campaignAssets)
        .values([
          { campaignId: tracked.id, kind: "landing_page", title: "Landing page", status: "approved", body: "ok" },
          { campaignId: tracked.id, kind: "email", title: "Announce", status: "approved", externalKind: "email_campaign", externalId: sentEmail.id },
          { campaignId: tracked.id, kind: "email", title: "Reminder", status: "drafted", externalKind: "email_campaign", externalId: scheduledEmail.id },
        ])
        .run();
      db.insert(schema.automationQueue)
        .values({
          leadId: insertedLeads[2]!.id,
          triggerKey: NURTURE_TRIGGER_KEY,
          step: 0,
          channel: "email",
          kind: "message",
          body: "Thanks for signing up",
          status: "sent",
          dueAt: new Date(NOW - 3600_000),
        })
        .run();

      // Campaign 2: legacy pre-tracker campaign (0 tracked views, legacy landingViews = 47), zero ad spend.
      const legacy = createCampaign({
        name: "Legacy Spring",
        slug: "legacy-spring",
        startsOn: "2026-01-01",
        endsOn: "2026-12-31",
        offer: "Legacy pack",
        skipCalendarNote: true,
      });
      db.update(schema.campaigns)
        .set({ status: "active", adSpendCents: 0, landingViews: 47 })
        .where(eq(schema.campaigns.id, legacy.id))
        .run();
      const board2 = pipelineForCampaign(legacy.id)!.id;
      const entry2 = resolveEntryStageId(board2)!;
      db.insert(schema.leads)
        .values({ source: "form", campaign: legacy.name, pipelineId: board2, stageId: entry2, email: "leg@example.com" })
        .run();

      // Campaign 3: completely empty (all-zero guard check through DB seam).
      const empty = createCampaign({
        name: "Empty Draft",
        slug: "empty-draft",
        startsOn: "2026-01-01",
        endsOn: "2026-12-31",
        offer: "",
        skipCalendarNote: true,
      });

      // Campaign 4: voucher-store campaign with /vouchers views & paid voucher order.
      const voucher = createCampaign({
        name: "Christmas Vouchers",
        slug: "christmas-vouchers",
        startsOn: "2026-12-04",
        endsOn: "2026-12-24",
        offer: "Gift voucher",
        skipCalendarNote: true,
      });
      db.update(schema.campaigns)
        .set({ status: "active", adSpendCents: 5000, createdAt: new Date("2026-12-03T15:00:00Z") })
        .where(eq(schema.campaigns.id, voucher.id))
        .run();
      db.insert(schema.adCampaigns)
        .values({
          adAccountId: "act_1",
          pageId: "p_1",
          name: "Christmas Vouchers - Meta",
          objective: "sales",
          status: "active",
          campaignId: voucher.id,
          spec: JSON.stringify({ adSets: [{ ads: [{ creative: { linkUrl: "https://demo.ie/vouchers" } }] }] }),
          createdAt: new Date("2026-12-03T16:00:00Z"),
          updatedAt: new Date("2026-12-03T16:00:00Z"),
        })
        .run();
      db.insert(schema.sitePageViewsDaily)
        .values([
          { siteId: 1, day: "2026-12-04", path: "/vouchers", views: 30, uniques: 25 },
          { siteId: 1, day: "2026-11-01", path: "/vouchers", views: 200, uniques: 180 }, // outside flight window
        ])
        .run();
      db.insert(schema.voucherOrders)
        .values({
          kind: "amount",
          valueCents: 15000,
          buyerName: "Alice",
          buyerEmail: "alice@example.com",
          recipientName: "Bob",
          fromName: "Alice",
          colourway: "{}",
          deliverTo: "recipient",
          status: "paid",
          stripeAccountId: "acct_test",
          siteUrl: "https://demo.ie",
          createdAt: Date.parse("2026-12-04T10:00:00Z"),
          paidAt: Date.parse("2026-12-04T10:01:00Z"),
        })
        .run();

      const trackedFresh = getCampaign(tracked.id)!;
      const legacyFresh = getCampaign(legacy.id)!;
      const emptyFresh = getCampaign(empty.id)!;
      const voucherFresh = getCampaign(voucher.id)!;

      // ── 1. Fake ad-spend adapter: called strictly ONCE per campaign ────────
      const callCounts = new Map<string, number>();
      const fakeMetaBySlug = new Map<string, { metaCents: number; metaAds: number; metaNote: string | null }>([
        ["spring-reset", { metaCents: 6000, metaAds: 3, metaNote: null }],
        ["legacy-spring", { metaCents: 0, metaAds: 0, metaNote: "No Meta ad account connected." }],
        ["empty-draft", { metaCents: 0, metaAds: 0, metaNote: null }],
        ["christmas-vouchers", { metaCents: 5000, metaAds: 2, metaNote: null }],
      ]);
      const fakeAdSpendFetcher = async (c: { slug: string; adSpendCents: number }) => {
        callCounts.set(c.slug, (callCounts.get(c.slug) ?? 0) + 1);
        const meta = fakeMetaBySlug.get(c.slug) ?? { metaCents: 0, metaAds: 0, metaNote: null };
        const otherCents = Math.max(0, c.adSpendCents || 0);
        return {
          totalCents: meta.metaCents + otherCents,
          metaCents: meta.metaCents,
          metaAds: meta.metaAds,
          otherCents,
          metaNote: meta.metaNote,
        };
      };

      const r1 = await getCampaignResults(trackedFresh, {
        nowMs: NOW,
        adSpendFetcher: fakeAdSpendFetcher,
        buildModel: MODELS.haiku,
      });
      assert.equal(callCounts.get("spring-reset"), 1, "adSpendFetcher called strictly ONCE for single campaign");

      // ── 2. Full snapshot numbers + cfaRatioPct === roas * 100 ──────────────
      assert.equal(r1.leads, 4, "buyer + offline + 2 form leads (inbox-only & checkout excluded)");
      assert.equal(r1.sales, 3, "2 paid orders + 1 offline convert");
      assert.equal(r1.converts, 2, "distinct buyer + offline convert");
      assert.equal(r1.upfrontCashCents, 6000 + 4000 + 8000, "orders net of partial refund + offline card payment");
      assert.equal(r1.totalUpfrontCents, 18000);
      assert.equal(r1.mrrCents, 4500, "active membership in window, separate from cash");
      assert.equal(r1.adSpendCents, 10000, "6000 Meta + 4000 manual");
      assert.deepEqual(r1.spend, { totalCents: 10000, metaCents: 6000, metaAds: 3, otherCents: 4000, metaNote: null });
      assert.equal(r1.landingViews, 25, "tracked views (25) override legacy counter (999)");
      assert.equal(r1.roas, 1.8);
      assert.equal(r1.cfaRatioPct, r1.roas * 100);
      assert.equal(r1.cfaCovered, true);
      assert.equal(r1.cacCents, 5000);
      assert.equal(r1.costPerLeadCents, 2500);
      assert.equal(r1.revenuePerSaleCents, 6000);
      assert.equal(r1.conversionRatePct, 50);
      assert.equal(r1.viewToLeadPct, 16);
      assert.deepEqual(r1.assets, { approved: 2, total: 3 });
      assert.ok(r1.aiBuildCents > 0, "build cost estimated from assets and buildModel");
      assert.ok(r1.email && r1.email.sent === 2, "sent email metrics included");
      assert.deepEqual(r1.emailQueue, { scheduled: 1, draft: 0 });
      assert.equal(r1.followUpEmailsSent, 1);
      assert.equal(r1.usesVoucherStore, false);
      assert.equal(r1.landingUrl, "https://demo.ie/c/spring-reset");

      // Explicit aiBuildCents override skips estimation.
      const r1Override = await getCampaignResults(trackedFresh, {
        nowMs: NOW,
        adSpendFetcher: fakeAdSpendFetcher,
        aiBuildCents: 777,
      });
      assert.equal(r1Override.aiBuildCents, 777);
      assert.equal(callCounts.get("spring-reset"), 2, "second getCampaignResults call increments count by exactly 1");

      // ── 3. Batch call: ONCE per campaign + order preserved + legacy + empty + voucher ──
      callCounts.clear();
      const batch = await getCampaignResultsBatch([trackedFresh, legacyFresh, emptyFresh, voucherFresh], {
        nowMs: Date.parse("2026-12-04T12:00:00Z"),
        adSpendFetcher: fakeAdSpendFetcher,
        buildModel: MODELS.haiku,
      });
      assert.deepEqual(
        batch.map((b) => b.campaign.slug),
        ["spring-reset", "legacy-spring", "empty-draft", "christmas-vouchers"],
        "batch preserves campaign order",
      );
      for (const slug of ["spring-reset", "legacy-spring", "empty-draft", "christmas-vouchers"]) {
        assert.equal(callCounts.get(slug), 1, `batch calls adSpendFetcher strictly ONCE for ${slug}`);
      }

      // Legacy fallback & zero-spend guards via DB seam
      const legacyRes = batch[1]!.results;
      assert.equal(legacyRes.landingViews, 47, "legacy counter shown when tracked views === 0");
      assert.equal(legacyRes.leads, 1);
      assert.equal(legacyRes.adSpendCents, 0);
      assert.equal(legacyRes.roas, null);
      assert.equal(legacyRes.cfaRatioPct, null);
      assert.equal(legacyRes.cacCents, null);
      assert.equal(legacyRes.costPerLeadCents, null);
      assert.equal(legacyRes.revenuePerSaleCents, null);
      assert.equal(legacyRes.cfaCovered, false);
      assert.equal(legacyRes.viewToLeadPct, (1 / 47) * 100);
      assert.equal(legacyRes.spend.metaNote, "No Meta ad account connected.");

      // All-zero campaign via DB seam
      const emptyRes = batch[2]!.results;
      assert.equal(emptyRes.leads, 0);
      assert.equal(emptyRes.sales, 0);
      assert.equal(emptyRes.landingViews, 0);
      assert.equal(emptyRes.adSpendCents, 0);
      assert.equal(emptyRes.roas, null);
      assert.equal(emptyRes.cfaRatioPct, null);
      assert.equal(emptyRes.cacCents, null);
      assert.equal(emptyRes.costPerLeadCents, null);
      assert.equal(emptyRes.revenuePerSaleCents, null);
      assert.equal(emptyRes.conversionRatePct, null);
      assert.equal(emptyRes.viewToLeadPct, null);
      assert.equal(emptyRes.totalUpfrontCents, 0);
      assert.equal(emptyRes.email, null);
      assert.equal(emptyRes.landingUrl, null);

      // Voucher-store campaign via DB seam
      const voucherRes = batch[3]!.results;
      assert.equal(voucherRes.usesVoucherStore, true);
      assert.equal(voucherRes.landingViews, 30, "includes only in-window /vouchers views");
      assert.equal(voucherRes.sales, 1);
      assert.equal(voucherRes.converts, 1);
      assert.equal(voucherRes.upfrontCashCents, 15000);
      assert.equal(voucherRes.adSpendCents, 10000);
      assert.equal(voucherRes.roas, 1.5);
      assert.equal(voucherRes.cfaRatioPct, 150);
      assert.equal(voucherRes.cfaCovered, true);
      assert.equal(voucherRes.landingUrl, "https://demo.ie/vouchers");

      // ── 4. toCampaignMetrics produces plain JSON-safe CampaignMetrics ──────
      const panelRow = toCampaignMetrics(trackedFresh, r1);
      const roundTripped = JSON.parse(JSON.stringify(panelRow));
      assert.deepEqual(roundTripped, panelRow, "CampaignMetrics is strictly JSON-serialisable");
      assert.equal(panelRow.createdAt, trackedFresh.createdAt.getTime());
      assert.equal(panelRow.landingViews, r1.landingViews);
      assert.equal(panelRow.cfaRatioPct, r1.roas! * 100);
      assert.equal(panelRow.landingUrl, "https://demo.ie/c/spring-reset");

      // ── 5. Cross-caller parity: pages vs dashboard vs Adonis tool ──────────
      // With default ad-spend reader (no Meta grant -> manual adSpendCents only),
      // tracked and legacy views + core scoreboard figures must match identically
      // across getCampaignResults (pages), scoredCampaigns (dashboard), and
      // get_campaign_results (Adonis tool).
      const dashScores = await scoredCampaigns();
      const dashTracked = dashScores.find((x) => x.campaign.id === tracked.id)!;
      const dashLegacy = dashScores.find((x) => x.campaign.id === legacy.id)!;
      const pageTracked = await getCampaignResults(trackedFresh);
      const pageLegacy = await getCampaignResults(legacyFresh);
      const toolTracked = unfence((await executeTool("get_campaign_results", { campaignId: tracked.id }, { tenantId })).text);
      const toolLegacy = unfence((await executeTool("get_campaign_results", { campaignId: legacy.id }, { tenantId })).text);

      // Tracked campaign parity
      assert.equal(pageTracked.landingViews, 25);
      assert.equal(dashTracked.score.landingViews, 25);
      assert.equal(toolTracked.pageViews, 25);
      assert.equal(dashTracked.score.leads, pageTracked.leads);
      assert.equal(toolTracked.leads, pageTracked.leads);
      assert.equal(dashTracked.score.sales, pageTracked.sales);
      assert.equal(toolTracked.sales, pageTracked.sales);
      assert.equal(dashTracked.score.upfrontCashCents, pageTracked.upfrontCashCents);
      assert.equal(toolTracked.cashCollectedEur, pageTracked.upfrontCashCents / 100);
      assert.equal(dashTracked.score.roas, pageTracked.roas);
      assert.equal(toolTracked.roas, pageTracked.roas);

      // Legacy campaign parity
      assert.equal(pageLegacy.landingViews, 47);
      assert.equal(dashLegacy.score.landingViews, 47);
      assert.equal(toolLegacy.pageViews, 47);
      assert.equal(dashLegacy.score.roas, null);
      assert.equal(toolLegacy.roas, null);
    });
  });

  console.log("results.test.ts: ok");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
