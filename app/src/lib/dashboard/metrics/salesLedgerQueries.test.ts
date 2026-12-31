// Run: npm test -- src/lib/dashboard/metrics/salesLedgerQueries.test.ts
//
// Integration test against a scratch tenant SQLite DB asserting:
//   1. online offer orders + their mirror payment rows NEVER double-count
//      (both via payment_id and via Stripe reference fallback in notes);
//   2. partial and full refunds adjust net sales accurately;
//   3. desk gift vouchers preserve their real payment_method (cash/card/bank);
//   4. online gift voucher orders match buyers by email and credit stripe_card;
//   5. prepaid package and gift voucher redemptions are excluded from net sales
//      and reported separately as redemptionCount / redemptionCents;
//   6. prior-period sales accurately populate priorBuyerClientIds for new vs repeat buyers.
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
        throw new Error("redirect stub called unexpectedly");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../../db/control") as typeof import("../../db/control");
  const { runWithTenant } = requireLocal("../../db/tenant") as typeof import("../../db/tenant");
  const { db, schema } = requireLocal("../../db") as typeof import("../../db");
  const { loadSalesLedger } = requireLocal("./salesLedgerQueries") as typeof import("./salesLedgerQueries");
  const {
    salesByCategory,
    salesByPaymentRail,
    salesByPaymentType,
    summarizeSales,
  } = requireLocal("./salesLedger") as typeof import("./salesLedger");
  const { addDaysIso, dublinIso } = requireLocal("./stats") as typeof import("./stats");

  const slug = "dashboard-sales-ledger-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Dashboard Sales Ledger Test", `tenants/${slug}/${slug}.db`) as { id: number };

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  const DAY = 86_400_000;
  const now = Date.now();
  const today = dublinIso(now);
  const day = (n: number) => addDaysIso(today, n);
  const at = (n: number) => new Date(now + n * DAY);

  try {
    await runWithTenant(t.id, async () => {
      const mkClient = (first: string, last: string, email: string) =>
        db
          .insert(schema.clients)
          .values({ firstName: first, lastName: last, email, phone: "0870000000" } as never)
          .returning()
          .get();

      const ann = mkClient("Ann", "Murphy", "ann@example.com");
      const bob = mkClient("Bob", "Kelly", "bob@example.com");
      const cara = mkClient("Cara", "Walsh", "cara@example.com");

      const hbot = db
        .insert(schema.therapies)
        .values({ name: "HBOT", colourHex: "#224466", defaultDurationMinutes: 60, defaultPriceEur: 80 })
        .returning()
        .get();

      const appt = db
        .insert(schema.appointments)
        .values({
          clientId: ann.id,
          date: day(-2),
          startTime: "10:00",
          endTime: "11:00",
          status: "completed",
          totalPriceEur: 80,
          therapyIds: JSON.stringify([hbot.id]),
        } as never)
        .returning()
        .get();

      const offer = db
        .insert(schema.offers)
        .values({
          title: "Intro 3-Pack",
          priceCents: 12000,
          currency: "eur",
          itemsJson: "[]",
          useByDate: day(90),
          isActive: true,
          createdAt: at(-20).getTime(),
          updatedAt: at(-20).getTime(),
        })
        .returning()
        .get();

      // Prior-period sale for Ann (40 days ago) so Ann counts as a repeat buyer
      db.insert(schema.payments)
        .values({
          clientId: ann.id,
          amountEur: 70,
          paymentMethod: "card",
          notes: "Earlier session",
          createdAt: at(-40),
        } as never)
        .run();

      // 1. Recurring GoCardless membership renewal for Ann (€89)
      db.insert(schema.payments)
        .values({
          clientId: ann.id,
          amountEur: 89,
          paymentMethod: "bank_transfer",
          notes: "Membership: Gold Plan (GoCardless)",
          createdAt: at(-3),
        } as never)
        .run();

      // 2. Treatment deposit for Ann (€25 by desk card)
      db.insert(schema.payments)
        .values({
          clientId: ann.id,
          appointmentId: appt.id,
          amountEur: 25,
          paymentMethod: "card",
          notes: "Booking deposit",
          createdAt: at(-2),
        } as never)
        .run();

      // 3. Online offer order for Bob (€120, partially refunded €30 -> net €90) + linked mirror payment row
      const mirrorPay = db
        .insert(schema.payments)
        .values({
          clientId: bob.id,
          amountEur: 90,
          paymentMethod: "card",
          notes: "Online: Intro 3-Pack (Stripe cs_live_1)",
          createdAt: at(-2),
        } as never)
        .returning()
        .get();

      db.insert(schema.offerOrders)
        .values({
          offerId: offer.id,
          stripeSessionId: "cs_live_1",
          stripeAccountId: "acct_1",
          paymentIntentId: "pi_live_1",
          amountCents: 12000,
          refundedCents: 3000,
          currency: "eur",
          status: "paid",
          clientId: bob.id,
          name: "Bob Kelly",
          email: "bob@example.com",
          paymentId: mirrorPay.id,
          createdAt: at(-2).getTime(),
          paidAt: at(-2).getTime(),
        })
        .run();

      // 4. Fully refunded online offer order for Bob (€60 -> net €0) with legacy unlinked mirror payment matching stripeSessionId in notes
      db.insert(schema.payments)
        .values({
          clientId: bob.id,
          amountEur: 60,
          paymentMethod: "card",
          notes: "Online offer cs_live_refunded",
          createdAt: at(-1),
        } as never)
        .run();

      db.insert(schema.offerOrders)
        .values({
          offerId: offer.id,
          stripeSessionId: "cs_live_refunded",
          stripeAccountId: "acct_1",
          paymentIntentId: "pi_live_refunded",
          amountCents: 6000,
          refundedCents: 6000,
          currency: "eur",
          status: "refunded",
          clientId: bob.id,
          name: "Bob Kelly",
          email: "bob@example.com",
          paymentId: null,
          createdAt: at(-1).getTime(),
          paidAt: at(-1).getTime(),
          refundedAt: at(-1).getTime(),
        })
        .run();

      // 5. Desk gift voucher sold to Cara paid by cash (€50)
      db.insert(schema.giftVouchers)
        .values({
          code: "GV-DESK-1",
          source: "staff",
          kind: "amount",
          purchaserName: "Cara Walsh",
          purchaserClientId: cara.id,
          valueEur: 50,
          balanceEur: 50,
          paymentMethod: "cash",
          isRedeemed: false,
          purchaseDate: day(-1),
          expiryDate: day(180),
          createdAt: at(-1),
        } as never)
        .run();

      // Cancelled desk gift voucher (€40) — must be excluded
      db.insert(schema.giftVouchers)
        .values({
          code: "GV-CANCELLED",
          source: "staff",
          kind: "amount",
          purchaserName: "Cara Walsh",
          purchaserClientId: cara.id,
          valueEur: 40,
          balanceEur: 0,
          paymentMethod: "cash",
          isRedeemed: true,
          purchaseDate: day(-1),
          expiryDate: day(180),
          createdAt: at(-1),
          cancelledAt: at(-1).getTime(),
        } as never)
        .run();

      // 6. Online gift voucher order bought by Cara via Stripe (€75)
      const onlineGv = db
        .insert(schema.giftVouchers)
        .values({
          code: "GV-ONLINE-1",
          source: "online",
          kind: "treatment",
          therapyId: hbot.id,
          purchaserName: "Cara Walsh",
          valueEur: 75,
          balanceEur: 75,
          isRedeemed: false,
          purchaseDate: day(-1),
          expiryDate: day(180),
          createdAt: at(-1),
        } as never)
        .returning()
        .get();

      db.insert(schema.voucherOrders)
        .values({
          kind: "treatment",
          valueCents: 7500,
          therapyId: hbot.id,
          buyerName: "Cara Walsh",
          buyerEmail: "cara@example.com",
          recipientName: "Friend",
          fromName: "Cara",
          colourway: "{}",
          deliverTo: "buyer",
          status: "paid",
          stripeAccountId: "acct_1",
          stripeSessionId: "cs_voucher_1",
          giftVoucherId: onlineGv.id,
          siteUrl: "https://example.com",
          createdAt: at(-1).getTime(),
          paidAt: at(-1).getTime(),
        })
        .run();

      // 7. Prepaid package & voucher redemptions — must NOT count as new sales
      db.insert(schema.payments)
        .values([
          { clientId: ann.id, amountEur: 60, paymentMethod: "package", notes: "Pack session", createdAt: at(-1) },
          { clientId: bob.id, amountEur: 20, paymentMethod: "voucher", notes: "Voucher used", createdAt: at(-1) },
        ] as never)
        .run();

      const ledger = loadSalesLedger(day(-10), day(0));

      assert.equal(ledger.redemptionCount, 2, "package and voucher redemptions tracked separately");
      assert.equal(ledger.redemptionCents, 8000);
      assert.equal(ledger.sales.length, 6, "6 distinct sales rows (mirror payments deduplicated, cancelled voucher excluded)");
      assert.ok(ledger.priorBuyerClientIds.has(ann.id), "Ann has a prior-period sale");
      assert.ok(!ledger.priorBuyerClientIds.has(bob.id), "Bob has no prior-period sale");
      assert.ok(!ledger.priorBuyerClientIds.has(cara.id), "Cara has no prior-period sale");

      const summary = summarizeSales(ledger.sales, ledger.priorBuyerClientIds);
      // Net sales: 89 (Ann GC) + 25 (Ann deposit) + 90 (Bob partial refund offer) + 0 (Bob full refund) + 50 (Cara desk cash voucher) + 75 (Cara online voucher) = €329.00
      assert.equal(summary.netSalesCents, 32900, "exact net sales without mirror double-counting");
      assert.equal(summary.grossSalesCents, 41900, "exact gross sales");
      assert.equal(summary.refundedCents, 9000, "partial + full refunds counted");
      assert.equal(summary.activeSaleCount, 5, "5 active net-positive sales");
      assert.equal(summary.refundedCount, 2, "2 refunded/partially refunded sales");
      assert.equal(summary.recurringCount, 1);
      assert.equal(summary.oneOffCount, 4);
      assert.equal(summary.uniqueBuyers, 3);
      // Ann (prior buyer + 2 purchases) = repeat; Cara (2 vouchers in period matched to same clientId) = repeat; Bob (1 active sale) = new
      assert.equal(summary.repeatBuyers, 2);
      assert.equal(summary.newBuyers, 1);

      assert.deepEqual(
        salesByCategory(ledger.sales).map((r) => [r.key, r.netCents]),
        [
          ["gift_voucher", 12500],
          ["online_offer", 9000],
          ["membership", 8900],
          ["treatment", 2500],
        ],
      );

      assert.deepEqual(
        salesByPaymentRail(ledger.sales).map((r) => [r.key, r.netCents]),
        [
          ["stripe_card", 16500],
          ["gocardless_dd", 8900],
          ["cash", 5000],
          ["card", 2500],
        ],
      );

      assert.deepEqual(
        salesByPaymentType(ledger.sales).map((r) => [r.key, r.netCents]),
        [
          ["one_off", 21500],
          ["recurring", 8900],
          ["deposit", 2500],
        ],
      );
    });
    console.log("salesLedgerQueries.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
