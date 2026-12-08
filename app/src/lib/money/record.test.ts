// Run: npm test -- src/lib/money/record.test.ts
//
// Money recording (lib/money/record.ts), through its interface, on a scratch
// business. For each money event, one assertion set: the payment rows, the
// receipt (and whether it is emailed at once), the lead's move and the
// activity entry.
//   - payment: one row, a receipt emailed at once, the lead to won then repeat;
//   - package sale: a voucher part (its redemption and new balance) and the
//     rest, a receipt for the rest only, "Package sold", the lead to won (one
//     event is one purchase), a later purchase to repeat; a
//     voucher that no longer covers its use is refused with nothing written;
//   - booking: the package sold with it and the session's row, receipts not
//     emailed at booking, the caller's step run before the lead moves;
//   - online order: one card row, ONE receipt (the order's, never its payment
//     row's), "bought ... online", the lead card the caller names, and the
//     Purchase event naming it (the client when lead cards are left alone);
//     a caller's step that throws does not stop what follows;
//   - desk and online voucher sales: no row, a receipt each, their entries;
//   - a cancelled booking: its payment removed, the voucher paid back, its
//     receipt void, online payments kept.
// And the structural check: no file outside this module writes, lowers or
// deletes a payment row.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
const purchases: Array<{ orderId: number; externalId: string | null | undefined }> = [];
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "@/lib/facebook/capi") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      queuePurchase: (o: { orderId: number; person: { externalId?: string | null } }) => void purchases.push({ orderId: o.orderId, externalId: o.person.externalId }),
    };
  }
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect() stub called in a test"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

/** Every non-test source file under `dir`. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") out.push(...sourceFiles(p));
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(e.name) && !/\.test\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Why a file writes payment rows outside Money recording, or null. */
function paymentWrite(text: string): string | null {
  if (/insert\s*\(\s*(?:\w+\.)?payments\s*\)|insert\s+(?:or\s+\w+\s+)?into\s+["'`]?payments\b/i.test(text)) return "inserts a payment";
  if (/\.delete\s*\(\s*(?:\w+\.)?payments\s*\)|delete\s+from\s+["'`]?payments\b/i.test(text)) return "deletes a payment";
  // An update that changes an amount (detaching a payment from a deleted booking is allowed).
  for (const m of text.matchAll(/\.update\s*\(\s*(?:\w+\.)?payments\s*\)([\s\S]{0,300})/g)) {
    if (/amount/i.test(m[1]!.split(".where")[0]!)) return "changes a payment amount";
  }
  if (/update\s+["'`]?payments["'`]?\s+set\s+[^;]*amount/i.test(text)) return "changes a payment amount";
  // An alias would hide the table from the checks above.
  if (/\bpayments\s+as\s+\w+/.test(text)) return "imports payments under another name";
  return null;
}

(async () => {
  // ── Structural: only Money recording writes, lowers or deletes a payment row ──
  const root = process.cwd();
  const self = path.join(root, "src", "lib", "money", "record.ts");
  const writers = [...sourceFiles(path.join(root, "src")), ...sourceFiles(path.join(root, "scripts"))]
    .filter((f) => f !== self)
    .map((f) => [path.relative(root, f), paymentWrite(fs.readFileSync(f, "utf8"))] as const)
    .filter(([, why]) => why != null);
  assert.deepEqual(writers, [], "no file outside lib/money/record.ts writes, lowers or deletes a payment row");
  // The check itself catches each form.
  for (const text of [
    "db.insert(payments).values({})",
    "tx .insert( schema.payments )",
    "INSERT OR IGNORE INTO \"payments\" (id) VALUES (1)",
    "tx.delete(payments).where(x)",
    "DELETE FROM payments WHERE id = 1",
    "tx.update(payments).set({ amountEur: 1 }).where(x)",
    "UPDATE payments SET amount_eur = 1",
    "import { payments as p } from \"@/lib/db/schema\"",
  ]) assert.ok(paymentWrite(text), `the structural check catches: ${text}`);
  assert.equal(paymentWrite("db.update(payments).set({ appointmentId: null }).where(eq(payments.appointmentId, 1))"), null, "detaching a payment is allowed");

  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { and, asc, desc, eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { recordMoney, recordBookingCancelled } = requireLocal("./record") as typeof import("./record");
  const { resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { currentStageRecord } = requireLocal("../pipeline/stage") as typeof import("../pipeline/stage");
  const store = requireLocal("../receipts/store") as typeof import("../receipts/store");
  const { externalIdFor } = requireLocal("../facebook/capiModel") as typeof import("../facebook/capiModel");

  const slug = "money-record-test";
  const dir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Money Record Test", `tenants/${slug}/${slug}.db`) as { id: number };

  try {
    const h = getTenantDbById(tid);
    h.insert(schema.settings)
      .values({ key: "business_profile", value: JSON.stringify({ businessName: "Test Clinic", location: "1 Test Street, Testtown", phone: "000 000 0000", email: "hello@example.com" }) })
      .run();
    const sent: string[] = [];
    const send: import("../receipts/email").ReceiptSender = async (_t, o) => {
      sent.push(String(o.to));
      return { ok: true as const, id: "test" };
    };
    const record = async (e: import("./record").MoneyEvent, opts: { afterWrite?: import("./record").AfterWrite } = {}) =>
      runWithTenant(tid, () => recordMoney(e, { ...opts, send }));
    const ok = <T extends { ok: boolean }>(r: T) => {
      assert.ok(r.ok, JSON.stringify(r));
      return r as Extract<T, { ok: true }>;
    };

    const [therapy] = h.insert(schema.therapies).values({ name: "Sports massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 60 }).returning().all();
    let n = 0;
    const person = (withLead = true) => {
      n++;
      const [c] = h.insert(schema.clients).values({ firstName: `Sample${n}`, lastName: "Client", phone: `000000000${n}`, email: `sample${n}@example.com` }).returning().all();
      const lead = withLead
        ? runWithTenant(tid, () =>
            h.insert(schema.leads).values({ firstName: `Sample${n}`, lastName: "Client", source: "manual", clientId: c!.id, stageId: resolveEntryStageId() ?? undefined }).returning().all()[0]!,
          )
        : null;
      return { client: c!, lead };
    };
    const stage = (leadId: number) => runWithTenant(tid, () => currentStageRecord(leadId)?.role ?? null);
    const rows = (clientId: number) =>
      h.select().from(schema.payments).where(eq(schema.payments.clientId, clientId)).orderBy(asc(schema.payments.id)).all()
        .map((p) => [p.paymentMethod, p.amountEur, p.notes, p.appointmentId, p.packageId, p.voucherId]);
    const lastActivity = (type: string) => h.select().from(schema.activityLog).where(eq(schema.activityLog.type, type)).orderBy(desc(schema.activityLog.id)).get();
    const receiptOf = (s: import("../receipts/model").ReceiptSource) => store.receiptForSource(h, s);
    const receiptCount = () => h.select().from(schema.receipts).all().length;

    // ── A payment (Adonis log_payment) ──────────────────────────────────────
    {
      const { client, lead } = person();
      const r = ok(await record({ kind: "payment", clientId: client.id, amountEur: 40, method: "cash" }));
      assert.deepEqual(rows(client.id), [["cash", 40, null, null, null, null]], "one cash row");
      assert.equal(r.receipts.length, 1, "its receipt is issued");
      assert.equal(receiptOf({ kind: "payment", id: r.paymentIds[0]! })?.number, r.receipts[0]!.number);
      assert.equal(await r.emailing, 1, "and emailed at once");
      assert.equal(sent.at(-1), client.email);
      assert.equal(stage(lead!.id), "won", "the lead moves to won");
      ok(await record({ kind: "payment", clientId: client.id, amountEur: 15, method: "card" }));
      assert.equal(stage(lead!.id), "repeat", "a second payment: repeat customer");
      // A redemption is not money received: no receipt.
      const before = receiptCount();
      const used = ok(await record({ kind: "payment", clientId: client.id, amountEur: 20, method: "voucher" }));
      assert.equal(used.receipts.length + (receiptCount() - before), 0, "a voucher payment gets no receipt");
    }

    // ── A package sale, part paid by voucher (desk Sell package, assign_package) ──
    {
      const { client, lead } = person();
      const [pkg] = h.insert(schema.packages).values({ clientId: client.id, therapyId: therapy!.id, packageName: "Five pack", totalSessions: 5, pricePaidEur: 100, purchaseDate: "2026-12-01", expiryDate: "2027-06-01" }).returning().all();
      const [v] = h.insert(schema.giftVouchers).values({ code: "TC-2026-PKGV", purchaserName: "A Buyer", valueEur: 30, balanceEur: 30, purchaseDate: "2026-11-01", expiryDate: "2031-11-01" }).returning().all();
      const r = ok(
        await record({ kind: "package_sale", clientId: client.id, packageId: pkg!.id, packageName: "Five pack", priceEur: 100, method: "card", voucher: { id: v!.id, code: v!.code, appliedEur: 30, userId: 7 } }),
      );
      assert.deepEqual(
        rows(client.id),
        [
          ["voucher", 30, "Voucher TC-2026-PKGV applied to package: Five pack", null, pkg!.id, v!.id],
          ["card", 70, "Package: Five pack (after €30 voucher)", null, pkg!.id, null],
        ],
        "the voucher part and the rest",
      );
      const use = h.select().from(schema.voucherRedemptions).where(eq(schema.voucherRedemptions.voucherId, v!.id)).all();
      assert.deepEqual(use.map((u) => [u.amountEur, u.paymentId, u.redeemedByUserId]), [[30, r.paymentIds[0], 7]], "one redemption, on the voucher row");
      const after = h.select().from(schema.giftVouchers).where(eq(schema.giftVouchers.id, v!.id)).get()!;
      assert.ok(after.balanceEur === 0 && after.isRedeemed, "the voucher is used up");
      assert.deepEqual(r.receipts.map((x) => x.paymentId), [r.paymentIds[1]], "a receipt for the card part only");
      assert.equal(await r.emailing, 1, "emailed at once");
      const act = lastActivity("package.sold")!;
      assert.equal(act.message, "Package sold: Five pack (€30 voucher)");
      assert.deepEqual(JSON.parse(act.meta!), { packageId: pkg!.id, clientId: client.id, voucherId: v!.id });
      assert.equal(stage(lead!.id), "won", "one sale part-paid by voucher is one purchase: won, not repeat");

      // The voucher no longer covers it (another use got there first): refused, nothing written.
      const count = rows(client.id).length;
      const refused = await record({ kind: "package_sale", clientId: client.id, packageId: pkg!.id, packageName: "Five pack", priceEur: 100, method: "card", voucher: { id: v!.id, code: v!.code, appliedEur: 30, userId: 7 } });
      assert.deepEqual(refused, { ok: false, error: "This voucher does not have enough balance left." });
      assert.equal(rows(client.id).length, count, "no row left behind");

      // No voucher, no price (Adonis's free package): no row, still the entry.
      const free = ok(await record({ kind: "package_sale", clientId: client.id, packageId: pkg!.id, packageName: "Taster", priceEur: 0, method: "cash" }));
      assert.equal(free.paymentIds.length, 0);
      assert.equal(lastActivity("package.sold")!.message, "Package sold: Taster");
      assert.equal(stage(lead!.id), "won", "a free package is no purchase");
      // A later, separate purchase: repeat customer.
      ok(await record({ kind: "payment", clientId: client.id, amountEur: 25, method: "card" }));
      assert.equal(stage(lead!.id), "repeat", "a later separate purchase: repeat");
    }

    // ── A booking: a package sold with it, the session paid from it ─────────
    {
      const { client, lead } = person();
      const [appt] = h.insert(schema.appointments).values({ clientId: client.id, date: "2026-12-02", startTime: "10:00", endTime: "11:00", status: "scheduled", therapyIds: JSON.stringify([therapy!.id]), totalPriceEur: 0 }).returning().all();
      const [pkg] = h.insert(schema.packages).values({ clientId: client.id, therapyId: therapy!.id, packageName: "Three pack", totalSessions: 3, pricePaidEur: 150, purchaseDate: "2026-12-02", expiryDate: "2027-06-02" }).returning().all();
      const stageBefore = stage(lead!.id);
      assert.ok(stageBefore && stageBefore !== "won");
      let stageWhenCalled: string | null = "not called";
      const r = ok(
        await record(
          { kind: "booking", clientId: client.id, appointmentId: appt!.id, packageSale: { packageId: pkg!.id, name: "Three pack", amountEur: 150, method: "card" }, payment: { amountEur: 0, method: "package", packageId: pkg!.id } },
          { afterWrite: () => void (stageWhenCalled = stage(lead!.id)) },
        ),
      );
      assert.deepEqual(rows(client.id), [
        ["card", 150, "Package signup at booking: Three pack", appt!.id, pkg!.id, null],
        ["package", 0, null, appt!.id, pkg!.id, null],
      ]);
      assert.deepEqual(r.receipts.map((x) => x.paymentId), [r.paymentIds[0]], "a receipt for the package sold, none for the session paid from it");
      const sentBefore = sent.length;
      assert.equal(await r.emailing, 0, "a booking's receipt is not emailed at booking");
      assert.equal(sent.length, sentBefore);
      assert.equal(stageWhenCalled, stageBefore, "the caller's step runs before the lead moves");
      assert.equal(stage(lead!.id), "won", "then the lead moves");
    }

    // ── An online offer order ───────────────────────────────────────────────
    {
      const { client } = person(false);
      const other = person();
      const now = Date.now();
      const [offer] = h.insert(schema.offers).values({ title: "Spring pack", priceCents: 6400, itemsJson: "[]", useByDate: "2027-12-31", isActive: true, createdAt: now, updatedAt: now }).returning().all();
      const [order] = h.insert(schema.offerOrders).values({ offerId: offer!.id, stripeAccountId: "acct_test", amountCents: 6400, currency: "eur", status: "paid", clientId: client.id, createdAt: now, paidAt: now }).returning().all();
      const r = ok(
        await record(
          {
            kind: "online_order",
            clientId: client.id,
            orderId: order!.id,
            offerTitle: "Spring pack",
            packageId: null,
            amountCents: 6400,
            currency: "eur",
            stripeRef: "pi_test",
            buyer: { label: "Online Buyer", email: client.email, phone: null, firstName: "Online", lastName: "Buyer" },
          },
          // The caller links the order and names the buyer's card (here another client's, to see it is that one).
          {
            afterWrite: ({ paymentIds }) => {
              h.update(schema.offerOrders).set({ paymentId: paymentIds[0] }).where(eq(schema.offerOrders.id, order!.id)).run();
              return { leadId: other.lead!.id };
            },
          },
        ),
      );
      assert.deepEqual(rows(client.id), [["card", 64, "Online: Spring pack (Stripe pi_test)", null, null, null]], "one card row for the order");
      assert.deepEqual(r.receipts.map((x) => x.offerOrderId), [order!.id], "one receipt, the order's");
      assert.equal(receiptOf({ kind: "payment", id: r.paymentIds[0]! }), null, "never a second one for its payment row");
      assert.equal(await r.emailing, 0, "its PDF rides on the confirmation instead");
      assert.equal(lastActivity("offer_sale")!.message, "Online Buyer bought Spring pack online (€64)");
      assert.equal(stage(other.lead!.id), "won", "the card the caller named moves");
      assert.deepEqual(purchases.at(-1), { orderId: order!.id, externalId: externalIdFor(tid, "lead", other.lead!.id) }, "the Purchase event names that lead");

      // The caller's lead step failed: lead cards are left alone.
      const third = person();
      const [order2] = h.insert(schema.offerOrders).values({ offerId: offer!.id, stripeAccountId: "acct_test", amountCents: 6400, currency: "eur", status: "paid", clientId: third.client.id, createdAt: now, paidAt: now }).returning().all();
      ok(
        await record(
          { kind: "online_order", clientId: third.client.id, orderId: order2!.id, offerTitle: null, packageId: null, amountCents: 6400, currency: "eur", stripeRef: "pi_test2", buyer: { label: "Someone", email: null, phone: null, firstName: null, lastName: null } },
          { afterWrite: () => ({ moveLead: false }) },
        ),
      );
      assert.notEqual(stage(third.lead!.id), "won", "no move when the caller says so");
      assert.deepEqual(purchases.at(-1), { orderId: order2!.id, externalId: externalIdFor(tid, "client", third.client.id) }, "the Purchase event then names the client");

      // The caller's step throws: logged, and what follows the money still runs.
      const fourth = person();
      const [order3] = h.insert(schema.offerOrders).values({ offerId: offer!.id, stripeAccountId: "acct_test", amountCents: 6400, currency: "eur", status: "paid", clientId: fourth.client.id, createdAt: now, paidAt: now }).returning().all();
      const thrown = ok(
        await record(
          { kind: "online_order", clientId: fourth.client.id, orderId: order3!.id, offerTitle: null, packageId: null, amountCents: 6400, currency: "eur", stripeRef: "pi_test3", buyer: { label: "Someone", email: null, phone: null, firstName: null, lastName: null } },
          { afterWrite: () => { throw new Error("a test failure in the caller's step"); } },
        ),
      );
      assert.equal(thrown.receipts.length, 1, "the receipt is still issued");
      assert.equal(stage(fourth.lead!.id), "won", "and the client's own lead still moves");
      assert.equal(lastActivity("offer_sale")!.message, "Someone bought an offer online (€64)");
    }

    // ── Gift voucher sales: no row, a receipt each ──────────────────────────
    {
      const { client, lead } = person();
      const [desk] = h.insert(schema.giftVouchers).values({ code: "TC-2026-DESK", purchaserName: "Sample Buyer", purchaserClientId: client.id, purchaserEmail: client.email, valueEur: 50, balanceEur: 50, purchaseDate: "2026-12-01", expiryDate: "2031-12-01", paymentMethod: "card" }).returning().all();
      const d = ok(await record({ kind: "desk_voucher_sale", voucherId: desk!.id, code: desk!.code, purchaserName: "Sample Buyer" }));
      assert.equal(d.paymentIds.length + rows(client.id).length, 0, "a voucher sale writes no payment row");
      assert.deepEqual(d.receipts.map((x) => x.giftVoucherId), [desk!.id], "its receipt");
      assert.equal(await d.emailing, 1, "emailed at once");
      assert.equal(lastActivity("voucher.new")!.message, "Voucher TC-2026-DESK sold to Sample Buyer");
      assert.notEqual(stage(lead!.id), "won", "a voucher bought for someone does not move the buyer's lead");

      const now = Date.now();
      const [vo] = h.insert(schema.voucherOrders).values({ kind: "amount", valueCents: 7500, buyerName: "Sample Buyer", buyerEmail: client.email!, recipientName: "A Friend", fromName: "Sample", colourway: "{}", deliverTo: "buyer", status: "paid", stripeAccountId: "acct_test", siteUrl: "https://example.com", createdAt: now, paidAt: now }).returning().all();
      const o = ok(await record({ kind: "online_voucher_sale", orderId: vo!.id, voucherId: desk!.id, buyerName: "Sample Buyer", recipientName: "A Friend", title: "€75 gift voucher" }));
      assert.deepEqual(o.receipts.map((x) => x.voucherOrderId), [vo!.id], "the order's receipt");
      assert.equal(await o.emailing, 0, "its PDF rides on the buyer's email instead");
      assert.equal(lastActivity("voucher_sale")!.message, "Sample Buyer bought a gift voucher online for A Friend (€75 gift voucher)");
    }

    // ── A recurring gym membership renewal (Stripe Connect invoice.paid) ────
    {
      const { client, lead } = person();
      const stageBefore = stage(lead!.id);
      const r = ok(
        await record({
          kind: "membership_renewal",
          clientId: client.id,
          clientMembershipId: 91,
          membershipName: "12 Sessions / 4 Weeks",
          amountCents: 16500,
          stripeInvoiceId: "in_renew_test_1",
        }),
      );
      assert.deepEqual(
        rows(client.id),
        [["card", 165, "Membership: 12 Sessions / 4 Weeks (Stripe in_renew_test_1)", null, null, null]],
        "one card row for the membership renewal",
      );
      assert.equal(r.receipts.length, 1, "its receipt is issued");
      assert.equal(await r.emailing, 1, "and emailed at once");
      assert.equal(sent.at(-1), client.email);
      const act = lastActivity("membership.renewed")!;
      assert.equal(act.message, "Membership paid: 12 Sessions / 4 Weeks (€165)");
      assert.deepEqual(JSON.parse(act.meta!), {
        clientMembershipId: 91,
        clientId: client.id,
        stripeInvoiceId: "in_renew_test_1",
      });
      assert.equal(stage(lead!.id), stageBefore, "recurring renewal leaves lead pipeline stage untouched");
    }

    // ── A cancelled booking takes its money back ────────────────────────────
    {
      const { client } = person(false);
      const appt = (time: string) =>
        h.insert(schema.appointments).values({ clientId: client.id, date: "2026-12-03", startTime: time, endTime: "11:00", therapyIds: "[]" }).returning().get().id;
      const cashAppt = appt("10:00");
      const cash = ok(await record({ kind: "booking", clientId: client.id, appointmentId: cashAppt, payment: { amountEur: 80, method: "cash", packageId: null } }));
      const onlineAppt = appt("12:00");
      h.insert(schema.payments).values({ clientId: client.id, appointmentId: onlineAppt, amountEur: 64, paymentMethod: "card", notes: "Online: Black Friday (Stripe pi_x)" }).run();
      const voucherAppt = appt("14:00");
      const [v] = h.insert(schema.giftVouchers).values({ code: "TC-2026-BACK", purchaserName: "Gift", valueEur: 100, balanceEur: 100, purchaseDate: "2026-11-01", expiryDate: "2031-11-01" }).returning().all();
      const used = ok(
        await record({ kind: "booking", clientId: client.id, appointmentId: voucherAppt, voucher: { voucherId: v!.id, redemptionEur: 50, paymentEur: 50, note: "Voucher TC-2026-BACK", remainder: null, userId: null } }),
      );
      assert.equal(h.select().from(schema.giftVouchers).where(eq(schema.giftVouchers.id, v!.id)).get()!.balanceEur, 50);

      await runWithTenant(tid, async () => {
        assert.equal(recordBookingCancelled(cashAppt), 1, "the booking's own payment is removed");
        assert.equal(h.select().from(schema.payments).where(eq(schema.payments.appointmentId, cashAppt)).all().length, 0);
        assert.ok(store.getReceipt(h, cash.receipts[0]!.id)!.voidedAt != null, "its receipt is kept, void");
        assert.equal(recordBookingCancelled(onlineAppt), 0, "an online payment is never removed");
        assert.equal(recordBookingCancelled(voucherAppt), 1);
        assert.equal(h.select().from(schema.giftVouchers).where(eq(schema.giftVouchers.id, v!.id)).get()!.balanceEur, 100, "the voucher gets its €50 back");
        assert.equal(h.select().from(schema.voucherRedemptions).where(and(eq(schema.voucherRedemptions.paymentId, used.paymentIds[0]!))).all().length, 0, "and the redemption is gone");
        assert.equal(recordBookingCancelled(cashAppt), 0, "running it twice does nothing");
      });
    }

    console.log("money/record: payment, package sale, booking, online order, voucher sales, cancelled booking, structural check; all passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
