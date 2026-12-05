// Run: npm test -- src/lib/campaigns/scoreboardData.test.ts
//
// gatherCampaignRevenue against a scratch tenant (D3, D4): leads and won
// leads from the campaign's own board, orders from its offers net of refunds,
// offline converts' money received in the campaign window, and the name
// fallback for a campaign with no board. The rules themselves are tested
// pure in campaignMoney.test.ts. Same Module._load shim as the other
// tenant-backed tests (react `cache` + next/navigation under the runner's
// --conditions=react-server).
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
    return { redirect: () => { throw new Error("next/navigation.redirect() stub called unexpectedly in scoreboardData.test.ts"); } };
  }
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { createCampaign } = requireLocal("./store") as typeof import("./store");
  const { pipelineForCampaign } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { resolveStageIdByRole, resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { gatherCampaignRevenue, getCampaignScoreboard } = requireLocal("./scoreboardData") as typeof import("./scoreboardData");

  const slug = "scoreboard-data-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Scoreboard Data Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  const at = (iso: string) => new Date(iso);
  const NOW = Date.parse("2026-11-29T12:00:00Z");

  try {
    getTenantDbById(t.id);
    await runWithTenant(t.id, async () => {
      const client = (n: number) =>
        db.insert(schema.clients).values({ firstName: `Test${n}`, lastName: "Client", phone: `0000000${n}`, email: `c${n}@example.com` }).returning().get().id;

      // Two campaigns with the same name, each with its own board.
      const a = createCampaign({ name: "Spring", slug: "spring", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      const b = createCampaign({ name: "Spring", slug: "spring-2", startsOn: "2026-01-01", endsOn: "2026-01-31", offer: "x", skipCalendarNote: true });
      const pa = pipelineForCampaign(a.id)!.id;
      const pb = pipelineForCampaign(b.id)!.id;
      const wonA = resolveStageIdByRole("won", pa)!;
      const entryA = resolveEntryStageId(pa)!;
      const entryB = resolveEntryStageId(pb)!;

      const buyer = client(1);
      const offline = client(2);
      const refunded = client(3);

      const offer = db
        .insert(schema.offers)
        .values({ campaignId: a.id, title: "Intro pack", priceCents: 5000, useByDate: "2026-12-31", createdAt: NOW, updatedAt: NOW })
        .returning()
        .get();
      const orderPay = db.insert(schema.payments).values({ clientId: buyer, amountEur: 50, paymentMethod: "card", createdAt: at("2026-01-10T10:00:00Z") }).returning().get();
      const base = { offerId: offer.id, stripeAccountId: "acct_test", currency: "eur", createdAt: NOW };
      db.insert(schema.offerOrders).values([
        { ...base, amountCents: 5000, status: "paid", clientId: buyer, paymentId: orderPay.id, paidAt: NOW },
        { ...base, amountCents: 5000, refundedCents: 2000, status: "paid", clientId: buyer, paidAt: NOW },
        { ...base, amountCents: 5000, refundedCents: 5000, status: "refunded", clientId: refunded, paidAt: NOW },
        { ...base, amountCents: 5000, status: "pending" },
      ]).run();

      // The offline convert paid by card in the window, by card after it, and with a voucher.
      db.insert(schema.payments).values([
        { clientId: offline, amountEur: 80, paymentMethod: "card", createdAt: at("2026-01-20T10:00:00Z") },
        { clientId: offline, amountEur: 70, paymentMethod: "cash", createdAt: at("2026-06-01T10:00:00Z") },
        { clientId: offline, amountEur: 30, paymentMethod: "voucher", createdAt: at("2026-01-21T10:00:00Z") },
        // An online offer payment from before payment_id was kept: only its note marks it.
        { clientId: offline, amountEur: 55, paymentMethod: "card", notes: "Online: Intro pack", createdAt: at("2026-01-22T10:00:00Z") },
        // A refunded buyer who is also a won lead: not an offline convert, so this payment is not counted.
        { clientId: refunded, amountEur: 45, paymentMethod: "card", createdAt: at("2026-01-23T10:00:00Z") },
      ]).run();
      db.insert(schema.clientMemberships).values([
        { clientId: offline, membershipName: "Monthly", priceCents: 4500, status: "active", startDate: "2026-01-25" },
        { clientId: offline, membershipName: "Old", priceCents: 9900, status: "active", startDate: "2025-05-01" },
      ]).run();

      db.insert(schema.leads).values([
        { source: "offer", campaign: "Spring", pipelineId: pa, stageId: wonA, clientId: buyer },
        { source: "form", campaign: "Spring", pipelineId: pa, stageId: wonA, clientId: offline },
        { source: "form", campaign: "Spring", pipelineId: pa, stageId: wonA, clientId: refunded },
        { source: "form", campaign: "Spring", pipelineId: pa, stageId: entryA, email: "lead@example.com" },
        { source: "checkout", campaign: "Spring", pipelineId: pa, stageId: entryA, email: "gone@example.com" },
        { source: "whatsapp", campaign: "Spring", pipelineId: pa, stageId: entryA, inboxOnly: true },
        { source: "form", campaign: "Spring", pipelineId: pb, stageId: entryB, email: "other@example.com" },
      ]).run();

      const rev = await gatherCampaignRevenue(a, NOW);
      assert.equal(rev.sales, 3, "two paid orders + one offline convert; the full refund and the pending checkout are not sales");
      assert.equal(rev.converts, 2, "the buyer once, the offline convert once");
      assert.equal(rev.upfrontCashCents, 5000 + 3000 + 8000, "orders net of refunds + the in-window card payment; the Online: payment and the refunded buyer's payment are not offline cash");
      assert.equal(rev.mrrCents, 4500, "only the membership started in the window");
      assert.equal(rev.leads, 4, "buyer, offline convert, refunded buyer, form lead; not the checkout or the Inbox-only row, nor campaign B's lead");

      const revB = await gatherCampaignRevenue(b, NOW);
      assert.deepEqual(revB, { leads: 1, sales: 0, converts: 0, upfrontCashCents: 0, mrrCents: 0 }, "a same-named campaign keeps its own figures");

      const sb = await getCampaignScoreboard(a, 0);
      assert.equal(sb.sales, rev.sales);
      assert.equal(sb.upfrontCashCents, rev.upfrontCashCents);

      // A campaign made before boards existed falls back to its name.
      const legacy = db.insert(schema.campaigns).values({ name: "Legacy", slug: "legacy", status: "complete", createdAt: new Date(NOW - 86_400_000) }).returning().get();
      const defaultWon = resolveStageIdByRole("won")!;
      const legacyClient = client(4);
      db.insert(schema.leads).values([
        { source: "form", campaign: "Legacy", stageId: defaultWon, clientId: legacyClient },
        { source: "form", campaign: "Legacy", inboxOnly: true },
      ]).run();
      db.insert(schema.payments).values({ clientId: legacyClient, amountEur: 25, paymentMethod: "bank_transfer", createdAt: new Date(NOW - 60_000) }).run();
      const revL = await gatherCampaignRevenue(legacy, NOW);
      assert.deepEqual(revL, { leads: 1, sales: 1, converts: 1, upfrontCashCents: 2500, mrrCents: 0 });

      // Voucher-store campaign: linked Meta ads point to /vouchers -> paid voucher_orders in window count as sales/cash/leads.
      const vCamp = createCampaign({
        name: "Christmas Gift Vouchers 2026",
        slug: "christmas-gift-vouchers-2026",
        startsOn: "2026-12-04",
        endsOn: "2026-12-24",
        offer: "Gift voucher",
        skipCalendarNote: true,
      });
      // Backdate createdAt to Dec 3 so the launch-evening window starts Dec 3.
      db.update(schema.campaigns)
        .set({ createdAt: new Date("2026-12-03T15:00:00Z") })
        .where(requireLocal("drizzle-orm").eq(schema.campaigns.id, vCamp.id))
        .run();
      const vCampFresh = { ...vCamp, createdAt: new Date("2026-12-03T15:00:00Z") };
      db.insert(schema.adCampaigns)
        .values({
          adAccountId: "act_1",
          pageId: "p_1",
          name: "Christmas Gift Vouchers 2026 - Sales",
          objective: "sales",
          status: "active",
          campaignId: vCamp.id,
          spec: JSON.stringify({
            adSets: [{ ads: [{ creative: { linkUrl: "https://example.ie/vouchers" } }] }],
          }),
          createdAt: new Date("2026-12-03T16:00:00Z"),
          updatedAt: new Date("2026-12-03T16:00:00Z"),
        })
        .run();
      db.insert(schema.voucherOrders)
        .values([
          {
            kind: "amount",
            valueCents: 20000,
            buyerName: "John Cubitt",
            buyerEmail: "john@example.com",
            recipientName: "Maura",
            fromName: "John",
            colourway: "{}",
            deliverTo: "recipient",
            status: "paid",
            stripeAccountId: "acct_test",
            siteUrl: "https://example.ie",
            createdAt: Date.parse("2026-12-04T10:01:00Z"),
            paidAt: Date.parse("2026-12-04T10:02:00Z"),
          },
          {
            kind: "amount",
            valueCents: 5000,
            buyerName: "Expired Buyer",
            buyerEmail: "expired@example.com",
            recipientName: "Someone",
            fromName: "Expired",
            colourway: "{}",
            deliverTo: "buyer",
            status: "expired",
            stripeAccountId: "acct_test",
            siteUrl: "https://example.ie",
            createdAt: Date.parse("2026-12-03T17:00:00Z"),
            paidAt: null,
          },
        ])
        .run();
      const revV = await gatherCampaignRevenue(vCampFresh, Date.parse("2026-12-04T11:00:00Z"));
      assert.deepEqual(
        revV,
        { leads: 1, sales: 1, converts: 1, upfrontCashCents: 20000, mrrCents: 0 },
        "voucher-store campaign attributes paid voucher orders in its flight window",
      );
      // When that same voucher buyer ALSO has a card on the campaign's board (source: "voucher"),
      // they must still count ONCE across leads, sales, converts, and cash.
      const vPipe = pipelineForCampaign(vCamp.id)!.id;
      const vWon = resolveStageIdByRole("won", vPipe)!;
      db.insert(schema.leads)
        .values({
          source: "voucher",
          sourceLeadId: "voucher:999",
          campaign: vCamp.name,
          firstName: "John",
          lastName: "Cubitt",
          email: "john@example.com",
          pipelineId: vPipe,
          stageId: vWon,
          importQuiet: true,
        })
        .run();
      const revVWithCard = await gatherCampaignRevenue(vCampFresh, Date.parse("2026-12-04T11:00:00Z"));
      assert.deepEqual(
        revVWithCard,
        { leads: 1, sales: 1, converts: 1, upfrontCashCents: 20000, mrrCents: 0 },
        "voucher buyer card on campaign board is never double-counted on scoreboard",
      );
      // Unrelated campaign B must NOT pick up the voucher store order.
      const revBAfter = await gatherCampaignRevenue(b, Date.parse("2026-12-04T11:00:00Z"));
      assert.equal(revBAfter.sales, 0, "non-voucher campaign ignores voucher_orders");
    });
    console.log("scoreboardData.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
