// Run: npm test -- src/lib/locale/regionStore.test.ts
//
// End-to-end seam tests for the deepened Tenant locale, currency, and tax
// policy module across:
//   1. SaaS billing VAT decoupling (IE platform VAT vs 0% non-IE B2B export)
//      and frozen `billing_invoices.currency` across later region changes.
//   2. Prepaid credit top-up currency & VAT consistency.
//   3. Receipt emails, PDFs, and voucher titles agreeing on GBP (£) with zero €
//      leaks on UK tenants.
//   4. Money received + breakdown + voucher stats bucketing on tenant-local
//      calendar days (Sydney UTC+10 & Los Angeles UTC-7) with zero double-bucketing.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

process.env.PAYMENT_PROVIDER = "dev";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub called"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { schema } = requireLocal("../db") as typeof import("../db");
  const { REGION_PRESETS } = requireLocal("./region") as typeof import("./region");
  const {
    getTenantBillingTaxPolicy,
    getTenantLocaleFor,
    getTenantLocaleFromDb,
    saveTenantRegionToDb,
  } = requireLocal("./regionStore") as typeof import("./regionStore");
  const {
    activateTenant,
    createBillingRow,
    listInvoices,
    runBillingForDate,
    saveCard,
  } = requireLocal("../billing/engine") as typeof import("../billing/engine");
  const { getMonthlyPriceCents, getVatRateBp } = requireLocal("../billing/settings") as typeof import("../billing/settings");
  const { startCreditTopup } = requireLocal("../billing/creditTopup") as typeof import("../billing/creditTopup");
  const { DEV_TOKENS } = requireLocal("../payments/devProvider") as typeof import("../payments/devProvider");
  const { ensureReceipt, receiptView, clientReceipts } = requireLocal("../receipts/store") as typeof import("../receipts/store");
  const { emailReceipt } = requireLocal("../receipts/email") as typeof import("../receipts/email");
  const { moneyReceivedBetween, receivedRowsForDays } = requireLocal("../money/received") as typeof import("../money/received");
  const { paymentLines } = requireLocal("../dashboard/metrics/breakdownQueries") as typeof import("../dashboard/metrics/breakdownQueries");
  const { voucherStats } = requireLocal("../dashboard/metrics/financeQueries") as typeof import("../dashboard/metrics/financeQueries");
  const typePayment = requireLocal("../payments/provider") as typeof import("../payments/provider");
  void typePayment;

  const created: Array<{ id: number; dir: string }> = [];
  function makeTenant(slug: string, name: string): number {
    const dir = path.join(process.cwd(), "data", "tenants", slug);
    fs.rmSync(dir, { recursive: true, force: true });
    const prev = controlSqlite.prepare("SELECT id FROM tenants WHERE slug = ?").get(slug) as { id: number } | undefined;
    if (prev) {
      controlSqlite
        .prepare("DELETE FROM billing_invoice_lines WHERE invoice_id IN (SELECT id FROM billing_invoices WHERE tenant_id = ?)")
        .run(prev.id);
      for (const tbl of ["credit_topup_sessions", "billing_invoices", "billing_events", "tenant_billing", "capture_sessions", "tenant_addons"]) {
        controlSqlite.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ?`).run(prev.id);
      }
      controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(prev.id);
    }
    const { id } = controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, name, `tenants/${slug}/${slug}.db`) as { id: number };
    created.push({ id, dir });
    getTenantDbById(id);
    return id;
  }

  const cleanup = () => {
    for (const { id, dir } of created) {
      controlSqlite
        .prepare("DELETE FROM billing_invoice_lines WHERE invoice_id IN (SELECT id FROM billing_invoices WHERE tenant_id = ?)")
        .run(id);
      for (const tbl of ["credit_topup_sessions", "billing_invoices", "billing_events", "tenant_billing", "capture_sessions", "tenant_addons"]) {
        controlSqlite.prepare(`DELETE FROM ${tbl} WHERE tenant_id = ?`).run(id);
      }
      controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(id);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  try {
    // 1. UK vs IE SaaS VAT decoupling + frozen billing_invoices.currency
    const ukId = makeTenant("locale-seam-uk", "London Strength Club");
    const ieId = makeTenant("locale-seam-ie", "Dublin Recovery Clinic");
    const ukDb = getTenantDbById(ukId);
    const ieDb = getTenantDbById(ieId);

    saveTenantRegionToDb(ukDb, { presetId: "UK", defaultTaxRateBp: 2000 });
    saveTenantRegionToDb(ieDb, { presetId: "IE", defaultTaxRateBp: 0 }); // clinical VAT-exempt accounting export

    const ukTax = getTenantBillingTaxPolicy(ukId);
    assert.equal(ukTax.currency, "GBP");
    assert.equal(ukTax.vatRateBp, 0, "UK SaaS billing is 0% B2B export, decoupled from UK 20% export default");
    assert.equal(ukTax.formatCents(24900), "£249.00");

    const ieTax = getTenantBillingTaxPolicy(ieId);
    assert.equal(ieTax.currency, "EUR");
    assert.equal(ieTax.vatRateBp, getVatRateBp(), "IE SaaS billing stays on platform Irish VAT even if clinical export VAT is 0%");
    assert.equal(ieTax.formatCents(24900), "€249.00");

    // Activate UK tenant -> first invoice freezes GBP and 0% VAT
    createBillingRow(ukId);
    saveCard(ukId, { token: DEV_TOKENS.ok, last4: "4242", expiry: "12/29" });
    activateTenant(ukId, "dev_uk_1", "2026-01-15");
    const ukInv1 = listInvoices(ukId)[0];
    assert.equal(ukInv1.currency, "GBP");
    assert.equal(ukInv1.vatRateBp, 0);
    assert.equal(ukInv1.vatCents, 0);
    assert.equal(ukInv1.grossCents, getMonthlyPriceCents());

    // Fail the Feb GBP renewal, then switch the tenant's region to IE before retrying:
    // the pending Feb invoice MUST still charge in its frozen GBP currency!
    const chargedCalls: Array<{ amountCents: number; currency: string; invoiceRef: string }> = [];
    let shouldFail = true;
    const fakeProvider: import("../payments/provider").PaymentProvider = {
      name: "dev",
      async createCaptureSession(opts) { return { redirectUrl: "/dev/pay/fake", sessionRef: opts.sessionRef }; },
      async chargeToken(opts) {
        chargedCalls.push({ amountCents: opts.amountCents, currency: opts.currency, invoiceRef: opts.invoiceRef });
        return shouldFail
          ? { ok: false, reason: "declined", message: "insufficient_funds" }
          : { ok: true, gatewayRef: `gw_${opts.invoiceRef}` };
      },
      async createOneOffCheckout(opts) {
        chargedCalls.push({ amountCents: opts.amountCents, currency: opts.currency ?? "EUR", invoiceRef: opts.name });
        return { ok: true, redirectUrl: `/fake-checkout?name=${encodeURIComponent(opts.name)}&cur=${opts.currency ?? "EUR"}` };
      },
      async verifyOneOffCheckout() { return { ok: true, gatewayRef: "gw_ok" }; },
      async refund() { return { ok: true }; },
    };

    await runBillingForDate("2026-02-15", { provider: fakeProvider });
    const febInv = listInvoices(ukId).find((i) => i.periodStart === "2026-02-15")!;
    assert.equal(febInv.currency, "GBP");
    assert.equal(febInv.status, "failed");
    assert.equal(chargedCalls.at(-1)?.currency, "GBP");

    // Tenant changes region to IE; retry on 2026-02-16 still settles the historical Feb invoice in GBP.
    saveTenantRegionToDb(ukDb, REGION_PRESETS.IE);
    shouldFail = false;
    await runBillingForDate("2026-02-16", { provider: fakeProvider });
    assert.equal(chargedCalls.at(-1)?.currency, "GBP", "retry uses frozen invoice currency, not mutated tenant region");
    const expectedMonthlyGbp = `£${(getMonthlyPriceCents() / 100).toFixed(2)}`;
    assert.equal(
      getTenantBillingTaxPolicy(ukId).formatCents(febInv.grossCents, febInv.currency),
      expectedMonthlyGbp,
      "settings/billing formats historical GBP invoice in £ even after tenant region changed",
    );

    // Restore UK region and verify credit top-up charges GBP at 0% VAT
    saveTenantRegionToDb(ukDb, REGION_PRESETS.UK);
    const topup = await startCreditTopup(ukId, "ai", 2500, "/agents", fakeProvider);
    assert.equal(topup.ok, true);
    assert.equal(chargedCalls.at(-1)?.currency, "GBP");
    assert.equal(chargedCalls.at(-1)?.amountCents, 2500, "UK credit top-up charges 0% VAT");
    assert.ok(chargedCalls.at(-1)?.invoiceRef.includes("£25.00"), "top-up label uses £ symbol");

    // 2. UK receipts: PDF view, voucher title, and receipt email body ALL agree on £ (zero €)
    ukDb
      .insert(schema.settings)
      .values({
        key: "business_profile",
        value: JSON.stringify({
          businessName: "London Strength Club",
          location: "10 Fleet St, London",
          phone: "+44 20 7946 0000",
          email: "hello@londonstrength.co.uk",
        }),
      })
      .run();
    const ukClient = ukDb
      .insert(schema.clients)
      .values({ firstName: "Oliver", lastName: "Grant", phone: "+447700900123", email: "oliver@example.co.uk" } as never)
      .returning()
      .get();
    const ukVoucher = ukDb
      .insert(schema.giftVouchers)
      .values({
        code: "UKVOUCH1",
        purchaserName: "Oliver Grant",
        purchaserClientId: ukClient.id,
        purchaserEmail: "oliver@example.co.uk",
        recipientName: "Emma",
        valueEur: 75,
        balanceEur: 75,
        isRedeemed: false,
        purchaseDate: "2026-06-10",
        expiryDate: "2031-06-10",
        source: "staff",
        paymentMethod: "card",
        createdAt: new Date(Date.parse("2026-06-10T10:00:00Z")),
      } as never)
      .returning()
      .get();
    const ukReceipt = ensureReceipt(ukDb, { kind: "gift_voucher", id: ukVoucher.id }, { clientId: ukClient.id })!;
    const ukView = receiptView(ukDb, ukId, ukReceipt.id)!;
    assert.equal(ukView.currency, "GBP");
    assert.equal(ukView.locale, "en-GB");
    assert.equal(ukView.lines[0].description, "Gift voucher: £75", "voucher line uses £ not €");

    let sentEmailHtml = "";
    const emailRes = await emailReceipt(ukId, ukReceipt.id, {
      send: async (_tid, opts) => {
        sentEmailHtml = opts.html;
        return { ok: true, id: "msg_uk_test" };
      },
    });
    assert.equal(emailRes.ok, true);
    assert.ok(sentEmailHtml.includes("£75.00"), "receipt email body formats total in £ matching the PDF");
    assert.equal(sentEmailHtml.includes("€"), false, "UK receipt email body must never leak €");

    // 3. Tenant-local day bucketing across Sydney (UTC+10) and Los Angeles (UTC-7)
    const auId = makeTenant("locale-seam-au", "Sydney Sweat");
    const auDb = getTenantDbById(auId);
    saveTenantRegionToDb(auDb, REGION_PRESETS.AU);
    assert.equal(getTenantLocaleFromDb(auDb).timeZone, "Australia/Sydney");
    assert.equal(getTenantLocaleFor(auId).timeZone, "Australia/Sydney");

    const auClient = auDb
      .insert(schema.clients)
      .values({ firstName: "Liam", lastName: "Smith", phone: "+61400000001" } as never)
      .returning()
      .get();
    // 2026-07-01T14:30:00Z -> 2026-07-02 00:30 in Sydney, 2026-07-01 15:30 in Dublin
    const sydneyLateMs = Date.parse("2026-07-01T14:30:00Z");
    auDb
      .insert(schema.payments)
      .values({ clientId: auClient.id, amountEur: 120, paymentMethod: "card", createdAt: new Date(sydneyLateMs) } as never)
      .run();

    const auDay2 = moneyReceivedBetween("2026-07-02", "2026-07-02", auDb);
    assert.equal(auDay2.total, 120, "Sydney 00:30 payment counts on Sydney local day 2026-07-02");
    assert.equal(moneyReceivedBetween("2026-07-01", "2026-07-01", auDb).total, 0);

    const auRows = receivedRowsForDays("2026-07-02", "2026-07-02", auDb);
    assert.equal(auRows.length, 1);
    assert.equal(
      new Date(auRows[0].atMs).toISOString().slice(0, 10),
      "2026-07-02",
      "receivedRowsForDays stamps noon UTC of tenant-local day so export reads exact local day with zero double-bucketing",
    );

    // Year-end edge case: 2026-12-31T14:00:00Z is 2027-01-01 01:00 in Sydney!
    const auNyePay = auDb
      .insert(schema.payments)
      .values({
        clientId: auClient.id,
        amountEur: 55,
        paymentMethod: "card",
        createdAt: new Date(Date.parse("2026-12-31T14:00:00Z")),
      } as never)
      .returning()
      .get();
    ensureReceipt(auDb, { kind: "payment", id: auNyePay.id }, { clientId: auClient.id });
    assert.equal(clientReceipts(auDb, auClient.id, 2027).length, 1, "Sydney NYE payment appears under local year 2027");

    // US West (UTC-7 in July): 2026-07-02T03:00:00Z is 2026-07-01 20:00 in LA, 2026-07-02 04:00 in Dublin
    const usId = makeTenant("locale-seam-us", "Venice Recovery");
    const usDb = getTenantDbById(usId);
    saveTenantRegionToDb(usDb, REGION_PRESETS.US_WEST);
    const usClient = usDb
      .insert(schema.clients)
      .values({ firstName: "Maya", lastName: "Chen", phone: "+13105550199" } as never)
      .returning()
      .get();
    const laEveningMs = Date.parse("2026-07-02T03:00:00Z");
    usDb
      .insert(schema.payments)
      .values({ clientId: usClient.id, amountEur: 90, paymentMethod: "card", createdAt: new Date(laEveningMs) } as never)
      .run();
    usDb
      .insert(schema.giftVouchers)
      .values({
        code: "USV1",
        purchaserName: "Maya Chen",
        purchaserClientId: usClient.id,
        valueEur: 50,
        balanceEur: 50,
        isRedeemed: false,
        purchaseDate: "2026-07-01",
        expiryDate: "2031-07-01",
        source: "staff",
        createdAt: new Date(laEveningMs),
      } as never)
      .run();

    await runWithTenant(usId, async () => {
      const m = moneyReceivedBetween("2026-07-01", "2026-07-01");
      assert.equal(m.total, 140, "LA evening payment + voucher count on LA local day 2026-07-01");
      assert.equal(moneyReceivedBetween("2026-07-02", "2026-07-02").total, 0);
      assert.equal(paymentLines("2026-07-01", "2026-07-01").length, 2, "breakdown drawer agrees with Money received on LA local day");
      assert.equal(voucherStats("2026-07-01", "2026-07-01", "2026-07-01").soldValue, 50, "voucher tile agrees on LA local day");
    });

    console.log("regionStore.test.ts: all seam assertions passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
