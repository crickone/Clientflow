// Run: npm test -- src/lib/offers/refund.test.ts
//
// A Stripe refund of an online offer order takes the money out of every
// revenue figure, against a scratch tenant:
//   - paying writes one payment row and keeps its id on the order;
//   - a partial refund lowers that payment, keeps the order paid and its
//     bundles on, and records refunded_cents;
//   - a repeat webhook changes nothing;
//   - a second refund reaching the full amount deletes the payment, refunds
//     the order and switches its bundles off;
//   - an older order with no payment id finds its payment by client, the
//     "Online:" note and the amount, the one nearest the time it was paid;
//   - the webhook passes amount_refunded and acts on a partial refund;
//   - a full refund moves the buyer's won lead to lost when they have no other
//     money received, and leaves it in won when they do;
//   - a partial refund on an older order with no payment id backfills it.
// paymentsIn, cashReport().total and offerTotals are checked at each step.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";

process.env.STRIPE_SECRET_KEY = "sk_test_refunds";
process.env.STRIPE_API_BASE = "http://stripe.test";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_refunds";
delete process.env.RESEND_API_KEY;

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); }, notFound: () => { throw new Error("notFound stub"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);
globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { NextRequest } = requireLocal("next/server") as typeof import("next/server");
  const { createCampaign } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const { saveStripeConnection, removeStripeConnection } = requireLocal("../stripe/connection") as typeof import("../stripe/connection");
  const store = requireLocal("./store") as typeof import("./store");
  const fulfil = requireLocal("./fulfil") as typeof import("./fulfil");
  const { paymentsIn } = requireLocal("../dashboard/metrics/financeQueries") as typeof import("../dashboard/metrics/financeQueries");
  const { cashReport } = requireLocal("../queries") as typeof import("../queries");
  const webhook = requireLocal("../../app/api/stripe/webhook/route") as typeof import("../../app/api/stripe/webhook/route");

  const slug = "offer-refund-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Offer Refund Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const account = "acct_test_offerrefund";
  let checks = 0;
  const eq_ = (a: unknown, b: unknown, msg: string) => {
    assert.deepEqual(a, b, msg);
    checks++;
  };

  try {
    getTenantDbById(tid);
    saveStripeConnection(tid, account, false, null);
    await runWithTenant(tid, async () => {
      const tdb = getTenantDbById(tid);
      const [therapy] = tdb
        .insert(schema.therapies)
        .values({ name: "Massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 } as typeof schema.therapies.$inferInsert)
        .returning()
        .all();
      const campaign = createCampaign({ name: "Winter sale", slug: "winter-sale-refunds" });
      const offerId = store.saveOffer(null, campaign.id, {
        title: "Winter massage",
        description: null,
        priceCents: 6400,
        compareAtCents: 8000,
        items: [{ therapyId: therapy.id, sessions: 1 }],
        quantityLimit: null,
        saleStartsAt: null,
        saleEndsAt: null,
        useByDate: "2027-01-31",
        terms: null,
      });
      const offer = store.getOffer(offerId)!;

      const buy = async (sessionId: string, email: string) => {
        const o = store.createPendingOrder(offer, account, null);
        store.setOrderSession(o.id, sessionId);
        const r = await fulfil.fulfilCheckout(tid, account, {
          id: sessionId,
          client_reference_id: String(o.id),
          payment_status: "paid",
          amount_total: 6400,
          currency: "eur",
          payment_intent: `pi_${sessionId}`,
          customer_details: { email, name: "Test Buyer", phone: "" },
        } as never);
        assert.equal(r.status, "fulfilled");
        return store.getOrder(o.id)!;
      };
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Dublin" });
      const totals = async () => {
        const now = Date.now();
        const pays = paymentsIn(now - 86_400_000, now + 60_000);
        return {
          paymentsIn: Math.round(pays.reduce((s, p) => s + p.amount, 0) * 100) / 100,
          cash: (await cashReport(today, today)).total,
          offerRevenueCents: store.offerTotals(offerId).revenueCents,
        };
      };
      const packageActive = (o: { packageIdsJson: string | null }) =>
        (JSON.parse(o.packageIdsJson ?? "[]") as number[]).map((id) => tdb.select().from(schema.packages).where(eq(schema.packages.id, id)).get()!.isActive);

      const leadRole = (clientId: number) => {
        const lead = tdb.select().from(schema.leads).where(eq(schema.leads.clientId, clientId)).get()!;
        const stage = tdb.select().from(schema.pipelineStages).where(eq(schema.pipelineStages.id, lead.stageId!)).get();
        return { role: stage?.role, events: tdb.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, lead.id)).all() };
      };

      // ── pay ──
      const a = await buy("cs_refund_a", "a@example.test");
      assert.ok(a.paymentId, "the order keeps the id of its payment row");
      checks++;
      const payA = tdb.select().from(schema.payments).where(eq(schema.payments.id, a.paymentId!)).get()!;
      eq_(payA.amountEur, 64, "the payment is the order amount");
      eq_(await totals(), { paymentsIn: 64, cash: 64, offerRevenueCents: 6400 }, "the sale is in every figure");
      eq_(leadRole(a.clientId!).role, "won", "the buyer's lead is in won");

      // ── partial refund ──
      eq_(fulfil.refundOrder(tid, a.paymentIntentId!, 1400), true, "a partial refund acts");
      let after = store.getOrder(a.id)!;
      eq_([after.status, after.refundedCents], ["paid", 1400], "the order stays paid with what came off");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, a.paymentId!)).get()!.amountEur, 50, "the payment is lowered");
      eq_(packageActive(after), [true], "bundles stay on");
      eq_(await totals(), { paymentsIn: 50, cash: 50, offerRevenueCents: 5000 }, "the refunded part is out of every figure");
      eq_(leadRole(a.clientId!).role, "won", "a partial refund leaves the lead in won");

      // ── repeat webhook ──
      eq_(fulfil.refundOrder(tid, a.paymentIntentId!, 1400), false, "the same figure again does nothing");
      eq_(await totals(), { paymentsIn: 50, cash: 50, offerRevenueCents: 5000 }, "nothing moved");

      // ── second refund reaching full ──
      eq_(fulfil.refundOrder(tid, a.paymentIntentId!, 6400), true, "the rest refunded");
      after = store.getOrder(a.id)!;
      eq_([after.status, after.refundedCents], ["refunded", 6400], "the order is refunded");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, a.paymentId!)).get(), undefined, "its payment row is gone");
      eq_(packageActive(after), [false], "bundles are switched off");
      eq_(await totals(), { paymentsIn: 0, cash: 0, offerRevenueCents: 0 }, "the sale is in no figure");
      eq_(store.offerTotals(offerId).refunded, 1, "and it counts as a refunded order");
      const aLead = leadRole(a.clientId!);
      eq_(aLead.role, "lost", "a full refund with no other payment moves the lead to lost");
      assert.ok(aLead.events.some((e) => e.actor === "system"), "the move is in the stage history, by the system");
      checks++;
      eq_(fulfil.refundOrder(tid, a.paymentIntentId!, 6400), false, "a late webhook after a full refund does nothing");
      const logged = tdb.select().from(schema.activityLog).where(eq(schema.activityLog.type, "offer_refund")).all();
      assert.ok(logged.some((l) => l.message.includes("payment")), "the removed payment is logged");
      checks++;

      // ── an older order with no payment id ──
      const b = await buy("cs_refund_b", "b@example.test");
      const realPay = b.paymentId!;
      tdb.update(schema.offerOrders).set({ paymentId: null }).where(eq(schema.offerOrders.id, b.id)).run();
      // A second online payment by the same client for the same amount, long before: not this order's.
      const decoy = tdb
        .insert(schema.payments)
        .values({ clientId: b.clientId!, amountEur: 64, paymentMethod: "card", notes: "Online: Winter massage (Stripe pi_old)", createdAt: new Date(Date.now() - 20 * 86_400_000) })
        .returning()
        .get();
      eq_(fulfil.refundOrder(tid, b.paymentIntentId!, 6400), true, "an older order is refunded");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, realPay)).get(), undefined, "the payment nearest the sale is removed");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, decoy.id)).get()?.id, decoy.id, "the other one is kept");

      // ── webhook: partial refund, then full ──
      const c = await buy("cs_refund_c", "c@example.test");
      const sign = (body: string) => {
        const t = Math.floor(Date.now() / 1000);
        return `t=${t},v1=${crypto.createHmac("sha256", "whsec_test_refunds").update(`${t}.${body}`, "utf8").digest("hex")}`;
      };
      const post = (object: object) => {
        const raw = JSON.stringify({ type: "charge.refunded", account, data: { object } });
        return webhook.POST(new NextRequest("https://app.test/api/stripe/webhook", { method: "POST", body: raw, headers: { "stripe-signature": sign(raw) } }));
      };
      eq_((await post({ payment_intent: c.paymentIntentId, refunded: false, amount_refunded: 2400 })).status, 200, "webhook ok");
      after = store.getOrder(c.id)!;
      eq_([after.status, after.refundedCents], ["paid", 2400], "the webhook acts on a partial refund");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, c.paymentId!)).get()!.amountEur, 40, "and lowers the payment");
      eq_((await post({ payment_intent: c.paymentIntentId, refunded: true, amount_refunded: 6400 })).status, 200, "webhook ok");
      eq_(store.getOrder(c.id)!.status, "refunded", "a full refund through the webhook");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, c.paymentId!)).get(), undefined, "its payment is gone");

      // ── a buyer with another card payment stays in won ──
      const d = await buy("cs_refund_d", "d@example.test");
      tdb.insert(schema.payments).values({ clientId: d.clientId!, amountEur: 10, paymentMethod: "card", notes: "Front desk" }).run();
      eq_(fulfil.refundOrder(tid, d.paymentIntentId!, 6400), true, "the order is refunded");
      eq_(store.getOrder(d.id)!.status, "refunded", "refunded");
      eq_(leadRole(d.clientId!).role, "won", "a client with other money received stays in won");

      // ── an older order with no payment id, partly refunded ──
      const e = await buy("cs_refund_e", "e@example.test");
      const ePay = e.paymentId!;
      tdb.update(schema.offerOrders).set({ paymentId: null }).where(eq(schema.offerOrders.id, e.id)).run();
      eq_(fulfil.refundOrder(tid, e.paymentIntentId!, 1400), true, "a partial refund on an older order acts");
      after = store.getOrder(e.id)!;
      eq_([after.status, after.refundedCents, after.paymentId], ["paid", 1400, ePay], "its payment id is saved on the order");
      eq_(tdb.select().from(schema.payments).where(eq(schema.payments.id, ePay)).get()!.amountEur, 50, "found by the fallback and lowered");
      eq_(leadRole(e.clientId!).role, "won", "the lead stays in won");

      eq_(store.listCampaignOrders(campaign.id).map((o) => o.refundedCents).sort(), [1400, 6400, 6400, 6400, 6400], "the list carries what was refunded");
    });
    console.log(`offers refund: ${checks} checks passed.`);
  } finally {
    removeStripeConnection(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
