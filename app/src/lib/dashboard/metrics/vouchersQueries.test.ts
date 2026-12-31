// Run: npm test -- src/lib/dashboard/metrics/vouchersQueries.test.ts
//
// Integration test against a scratch tenant SQLite DB asserting that
// loadVoucherPeriod and loadVoucherStanding separate desk + online voucher
// purchases cleanly from voucher redemptions and exclude cancelled vouchers.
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
  const { loadVoucherPeriod, loadVoucherStanding } = requireLocal("./vouchersQueries") as typeof import("./vouchersQueries");
  const { summarizeVoucherPeriod, summarizeVoucherStanding } = requireLocal("./vouchers") as typeof import("./vouchers");
  const { addDaysIso, dublinIso } = requireLocal("./stats") as typeof import("./stats");

  const slug = "dashboard-vouchers-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Dashboard Vouchers Test", `tenants/${slug}/${slug}.db`) as { id: number };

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
      const client = db
        .insert(schema.clients)
        .values({ firstName: "Jane", lastName: "Doe", phone: "0870001111" } as never)
        .returning()
        .get();
      const hbot = db
        .insert(schema.therapies)
        .values({ name: "HBOT", colourHex: "#123456", defaultDurationMinutes: 60, defaultPriceEur: 80 })
        .returning()
        .get();
      const appt = db
        .insert(schema.appointments)
        .values({
          clientId: client.id,
          date: day(-1),
          startTime: "10:00",
          endTime: "11:00",
          status: "completed",
          totalPriceEur: 80,
          therapyIds: JSON.stringify([hbot.id]),
        } as never)
        .returning()
        .get();

      // 1. Desk voucher (€100), partially redeemed for €40 on the HBOT booking
      const vDesk = db
        .insert(schema.giftVouchers)
        .values({
          code: "GV-D1",
          source: "staff",
          kind: "amount",
          purchaserName: "Ann",
          recipientName: "Jane Doe",
          valueEur: 100,
          balanceEur: 60,
          isRedeemed: false,
          purchaseDate: day(-3),
          expiryDate: day(180),
          createdAt: at(-3),
        } as never)
        .returning()
        .get();

      const redPay = db
        .insert(schema.payments)
        .values({
          clientId: client.id,
          appointmentId: appt.id,
          voucherId: vDesk.id,
          amountEur: 40,
          paymentMethod: "voucher",
          notes: "Voucher GV-D1",
          createdAt: at(-1),
        } as never)
        .returning()
        .get();

      db.insert(schema.voucherRedemptions)
        .values({
          voucherId: vDesk.id,
          amountEur: 40,
          appointmentId: appt.id,
          paymentId: redPay.id,
          createdAt: at(-1).getTime(),
        })
        .run();

      // 2. Online voucher (€80) bought via voucher_orders (also has source='online' gift_vouchers row — must NOT double-count!)
      const vOnline = db
        .insert(schema.giftVouchers)
        .values({
          code: "GV-O1",
          source: "online",
          kind: "treatment",
          therapyId: hbot.id,
          purchaserName: "Bob",
          recipientName: "Sam",
          valueEur: 80,
          balanceEur: 80,
          isRedeemed: false,
          purchaseDate: day(-2),
          expiryDate: day(180),
          createdAt: at(-2),
        } as never)
        .returning()
        .get();

      db.insert(schema.voucherOrders)
        .values({
          kind: "treatment",
          valueCents: 8000,
          therapyId: hbot.id,
          buyerName: "Bob",
          buyerEmail: "bob@example.com",
          recipientName: "Sam",
          fromName: "Bob",
          colourway: "{}",
          deliverTo: "buyer",
          status: "paid",
          stripeAccountId: "acct_1",
          stripeSessionId: "cs_vo_1",
          giftVoucherId: vOnline.id,
          siteUrl: "https://example.com",
          createdAt: at(-2).getTime(),
          paidAt: at(-2).getTime(),
        })
        .run();

      // 3. Cancelled desk voucher (€50) — excluded from both period sales and standing
      db.insert(schema.giftVouchers)
        .values({
          code: "GV-CANC",
          source: "staff",
          kind: "amount",
          purchaserName: "Cancelled",
          valueEur: 50,
          balanceEur: 0,
          isRedeemed: true,
          purchaseDate: day(-1),
          expiryDate: day(180),
          createdAt: at(-1),
          cancelledAt: at(-1).getTime(),
        } as never)
        .run();

      const period = loadVoucherPeriod(day(-10), day(0));
      const summary = summarizeVoucherPeriod(period.sales, period.redemptions);
      assert.equal(summary.boughtCents, 18000, "€100 desk + €80 online, no double-count, cancelled excluded");
      assert.equal(summary.boughtCount, 2);
      assert.equal(summary.deskBoughtCents, 10000);
      assert.equal(summary.onlineBoughtCents, 8000);
      assert.equal(summary.redeemedCents, 4000);
      assert.equal(summary.redeemedCount, 1);
      assert.equal(period.redemptions[0].personName, "Jane Doe");
      assert.equal(period.redemptions[0].detail, "Redeemed for HBOT");

      const standing = summarizeVoucherStanding(loadVoucherStanding(), today);
      assert.equal(standing.issuedCents, 18000);
      assert.equal(standing.redeemedAllTimeCents, 4000);
      assert.equal(standing.outstandingCents, 14000, "€60 remaining on desk + €80 open online");
      assert.equal(standing.openCount, 2);
    });
    console.log("vouchersQueries.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
