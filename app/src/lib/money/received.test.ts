// Run: npm test -- src/lib/money/received.test.ts
//
// One "money received" figure: against a scratch tenant, the dashboard
// tiles, Reports and Adonis give the same total for the same days. Money
// received = cash, card and bank transfer payments plus gift vouchers sold
// (desk sales and paid online orders, each once). Voucher and package
// payments, cancelled vouchers and refunded orders are left out.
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
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { receivedIn, voucherStats } = requireLocal("../dashboard/metrics/financeQueries") as typeof import("../dashboard/metrics/financeQueries");
  const { revenueSummary } = requireLocal("../dashboard/metrics/finance") as typeof import("../dashboard/metrics/finance");
  const { paymentLines } = requireLocal("../dashboard/metrics/breakdownQueries") as typeof import("../dashboard/metrics/breakdownQueries");
  const { revenueLines, sumAmounts } = requireLocal("../dashboard/metrics/breakdown") as typeof import("../dashboard/metrics/breakdown");
  const { cashReport, getClientStats, topClientsBySpend } = requireLocal("../queries") as typeof import("../queries");
  const { getGymDashboard } = requireLocal("../dashboard") as typeof import("../dashboard");
  const { executeTool } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { dublinDay } = requireLocal("../cashModel") as typeof import("../cashModel");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");

  const slug = "money-received-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "money-received-test", `tenants/${slug}/${slug}.db`) as { id: number };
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
  // Noon (UTC) on today's Irish day: the same Irish day all year, whatever the clock says.
  const recent = Date.parse(`${dublinDay(now)}T12:00:00Z`);
  const today = dublinDay(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const last30 = dublinDay(now - 29 * DAY);

  try {
    await runWithTenant(t.id, async () => {
      const mkClient = (first: string) =>
        db.insert(schema.clients).values({ firstName: first, lastName: "Test", phone: "1" } as never).returning().get();
      const a = mkClient("Ann");
      const b = mkClient("Bob");

      const pay = (clientId: number, amountEur: number, paymentMethod: string, atMs: number) =>
        db.insert(schema.payments).values({ clientId, amountEur, paymentMethod, createdAt: new Date(atMs) } as never).run();
      pay(a.id, 100, "card", recent);
      pay(a.id, 20, "cash", recent);
      pay(b.id, 30, "bank_transfer", recent);
      pay(b.id, 40, "voucher", recent); // a redemption
      pay(b.id, 15, "package", recent); // a redemption
      pay(b.id, 999, "card", now - 40 * DAY); // outside every range below

      const voucher = (code: string, valueEur: number, extra: Record<string, unknown>) =>
        db
          .insert(schema.giftVouchers)
          .values({ code, purchaserName: "Pat", valueEur, balanceEur: valueEur, isRedeemed: false, purchaseDate: today, expiryDate: "2031-12-31", createdAt: new Date(recent), ...extra } as never)
          .returning()
          .get();
      voucher("D1", 50, { purchaserClientId: a.id }); // desk sale to Ann
      voucher("D2", 70, { cancelledAt: recent }); // cancelled desk sale

      const order = (valueCents: number, status: string) =>
        db
          .insert(schema.voucherOrders)
          .values({
            kind: "amount", valueCents, buyerName: "Web Buyer", buyerEmail: "buyer@example.test", recipientName: "Friend", fromName: "Web Buyer",
            colourway: "{}", deliverTo: "buyer", status, stripeAccountId: "acct_test", siteUrl: "https://example.test", createdAt: recent, paidAt: recent,
          } as never)
          .returning()
          .get();
      const paid = order(6000, "paid");
      const online = voucher("O1", 60, { source: "online", voucherOrderId: paid.id });
      db.update(schema.voucherOrders).set({ giftVoucherId: online.id }).where(eq(schema.voucherOrders.id, paid.id)).run();
      const refunded = order(2500, "refunded");
      const gone = voucher("O2", 25, { source: "online", voucherOrderId: refunded.id, cancelledAt: recent });
      db.update(schema.voucherOrders).set({ giftVoucherId: gone.id }).where(eq(schema.voucherOrders.id, refunded.id)).run();

      const EXPECTED = 260; // 100 + 20 + 30 payments, 50 desk voucher, 60 online voucher

      // Reports
      const cash = await cashReport(today, today);
      assert.equal(cash.total, EXPECTED, "Reports cash taken");
      assert.equal(cash.onlineTotal, 60, "Online sales: the paid voucher order");
      assert.equal(cash.onlineCount, 1);
      assert.equal(cash.days.reduce((s, d) => s + d.total, 0), EXPECTED);

      // Dashboard tile and its breakdown
      const tile = revenueSummary(receivedIn(today, today));
      assert.equal(tile.total, EXPECTED, "dashboard Payments received tile");
      assert.equal(tile.count, 5, "three payments and two vouchers sold");
      assert.equal(sumAmounts(revenueLines(paymentLines(today, today))), EXPECTED, "breakdown adds up to the tile");

      const soldLines = paymentLines(today, today).filter((l) => l.method === "voucher_sale");
      assert.equal(soldLines.length, 2);
      assert.equal(new Set(soldLines.map((l) => l.id)).size, 2, "each voucher sold line has its own id");

      // The gift voucher tile reads the same sales
      const vt = voucherStats(today, today, today);
      assert.equal(vt.soldValue, 110, "voucher tile: the desk and online vouchers sold, not the cancelled ones");
      assert.equal(vt.soldCount, 2);

      // Same days, month to date: gym dashboard, Adonis overview, Reports
      const month = (await cashReport(monthStart, today)).total;
      assert.equal(month, EXPECTED);
      assert.equal(getGymDashboard().revenueThisMonthEur, month, "gym dashboard revenue this month");
      assert.equal(revenueSummary(receivedIn(monthStart, today)).total, month);
      const overview = JSON.parse((await executeTool("business_overview", {}, { tenantId: t.id })).text);
      assert.equal(overview.revenueThisMonthEur, month, "Adonis business_overview");
      assert.equal(overview.paymentsThisMonth, 5);

      // Last 30 days: Adonis financial_summary against Reports
      const fin = JSON.parse((await executeTool("financial_summary", { months: 1 }, { tenantId: t.id })).text);
      assert.equal(fin.from, last30);
      assert.equal(fin.to, today);
      assert.equal(fin.totalEur, (await cashReport(last30, today)).total, "Adonis financial_summary");
      assert.equal(fin.totalEur, EXPECTED);
      assert.deepEqual(fin.byMethod, { card: 100, cash: 20, bank_transfer: 30, voucher_sale: 110 });
      assert.deepEqual(fin.redemptionsNotCountedEur, { voucher: 40, package: 15 });

      // Per client
      const top = await topClientsBySpend(today, today, 10);
      assert.deepEqual(top.map((r) => [r.name, r.total]), [["Ann Test", 170], ["Bob Test", 30]], "Ann's desk voucher counts as her spend; Bob's redemptions do not");
      assert.equal((await getClientStats(a.id)).totalSpend, 170, "Spent: payments plus the voucher Ann bought");
      assert.equal((await getClientStats(b.id)).totalSpend, 1029, "Spent: all time, redemptions left out");
    });
    console.log("received.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
