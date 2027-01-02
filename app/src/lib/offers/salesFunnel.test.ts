// Run: npm test -- src/lib/offers/salesFunnel.test.ts
//
// The sales campaign around an offer, end to end against a scratch tenant:
//   - a paid order from an ad (utm_campaign = the Meta campaign id, which the
//     ads now carry) counts as that campaign's sale and revenue; a lead from
//     the same ad counts as its enquiry; a paid order from elsewhere does not
//   - a checkout that expires with details given becomes a lead and gets the
//     "Checkout not finished" sequence (when on) with the offer's name and
//     link; nothing for someone who has since bought; buying stops it
//   - started-checkout events go to Meta only with consent, once per id
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

// fireTrigger is spied on (the real one sends email): a first purchase by a new buyer fires "new client".
const fired: Array<[string, number]> = [];
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "@/lib/automations") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return { ...real, fireTrigger: async (key: string, clientId: number) => { fired.push([key, clientId]); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { and, eq, sql } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { createCampaign } = requireLocal("../campaigns/store") as typeof import("../campaigns/store");
  const store = requireLocal("./store") as typeof import("./store");
  const fulfil = requireLocal("./fulfil") as typeof import("./fulfil");
  const { ownResults } = requireLocal("../ads/accountInsights") as typeof import("../ads/accountInsights");
  const capi = requireLocal("../facebook/capi") as typeof import("../facebook/capi");

  globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;

  const slug = "sales-funnel-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Sales Funnel Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
    for (const t of ["capi_events", "capi_context"]) controlSqlite.prepare(`DELETE FROM ${t} WHERE tenant_id = ?`).run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    await runWithTenant(tid, async () => {
      const tdb = getTenantDbById(tid);
      const [therapy] = tdb.insert(schema.therapies).values({ name: "Massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 } as typeof schema.therapies.$inferInsert).returning().all();
      const campaign = createCampaign({ name: "Black Friday", slug: "black-friday" });
      const offerId = store.saveOffer(null, campaign.id, {
        title: "Black Friday massage",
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
      const META = "120201234567890";
      const now = Date.now();

      // ── revenue matching ──
      const fromAd = store.createPendingOrder(offer, "acct_1", { source: "facebook", medium: "paid", campaign: META, click: "facebook" });
      const fromElsewhere = store.createPendingOrder(offer, "acct_1", { source: "newsletter" });
      tdb.update(schema.offerOrders).set({ status: "paid", paidAt: now - 1000 }).where(eq(schema.offerOrders.id, fromAd.id)).run();
      tdb.update(schema.offerOrders).set({ status: "paid", paidAt: now - 1000 }).where(eq(schema.offerOrders.id, fromElsewhere.id)).run();
      tdb.insert(schema.leads).values({ firstName: "Ad", lastName: "Lead", source: "website", arrival: JSON.stringify({ source: "facebook", campaign: META }) } as typeof schema.leads.$inferInsert).run();
      const ours = ownResults(tid, { from: now - 86_400_000, to: now + 1000 });
      assert.deepEqual(ours.get(META), { leads: 1, sales: 1, revenue: 64 }, "the ad's sale, revenue and enquiry, from our own records");
      assert.equal(ours.size, 1, "a sale from elsewhere is not credited to any ad");

      // ── unfinished checkout ──
      tdb.insert(schema.automationTriggers).values({ key: "checkout_abandoned", enabled: true }).run();
      const pending = store.createPendingOrder(offer, "acct_1", null);
      store.setOrderSession(pending.id, "cs_test_1");
      await fulfil.recoverAbandonedCheckout(tid, { id: "cs_test_1", customer_details: { email: "Maeve@Example.ie", name: "Maeve Test", phone: "0871234567" } } as never);
      const lead = tdb.select().from(schema.leads).where(eq(schema.leads.sourceLeadId, `checkout:${offerId}:maeve@example.ie`)).get();
      assert.ok(lead, "the person who did not pay is on the board");
      const queued = tdb.select().from(schema.automationQueue).where(and(eq(schema.automationQueue.leadId, lead!.id), eq(schema.automationQueue.status, "queued"))).all();
      assert.equal(queued.length, 2, "the follow-up: WhatsApp then email");
      assert.ok(queued.every((q) => q.body.includes("Black Friday massage")), "with the offer's name");
      assert.ok(queued.every((q) => !q.body.includes("[OFFER_LINK]")), "and the link filled in");
      assert.equal(tdb.select().from(schema.automationQueue).where(and(eq(schema.automationQueue.leadId, lead!.id), eq(schema.automationQueue.triggerKey, "new_lead"))).all().length, 0, "not the generic new-lead sequence too");

      // Someone who already bought this offer is left alone.
      const bought = store.createPendingOrder(offer, "acct_1", null);
      tdb.update(schema.offerOrders).set({ status: "paid", email: "done@example.ie" }).where(eq(schema.offerOrders.id, bought.id)).run();
      const again = store.createPendingOrder(offer, "acct_1", null);
      store.setOrderSession(again.id, "cs_test_2");
      await fulfil.recoverAbandonedCheckout(tid, { id: "cs_test_2", customer_details: { email: "done@example.ie" } } as never);
      assert.equal(tdb.select().from(schema.leads).where(eq(schema.leads.sourceLeadId, `checkout:${offerId}:done@example.ie`)).all().length, 0);

      // Buying stops the chase.
      const { stopAutomations } = requireLocal("../workflows") as typeof import("../workflows");
      stopAutomations({ kind: "contact", leadId: lead!.id, scope: "checkout_only" }, "stopped");
      assert.equal(tdb.select().from(schema.automationQueue).where(and(eq(schema.automationQueue.leadId, lead!.id), eq(schema.automationQueue.status, "queued"))).all().length, 0);

      // ── one card per buyer ──
      // Two purchases a minute apart (deep tissue, then sports massage) leave one card, moved to Repeat customer.
      const buy = async (sessionId: string, email: string) => {
        const o = store.createPendingOrder(offer, "acct_1", null);
        store.setOrderSession(o.id, sessionId);
        const r = await fulfil.fulfilCheckout(tid, "acct_1", {
          id: sessionId,
          client_reference_id: String(o.id),
          payment_status: "paid",
          amount_total: 6400,
          currency: "eur",
          payment_intent: `pi_${sessionId}`,
          customer_details: { email, name: "Twice Buyer", phone: "0870000001" },
        } as never);
        assert.equal(r.status, "fulfilled");
      };
      await buy("cs_twice_1", "twice@example.ie");
      await buy("cs_twice_2", "Twice@Example.ie");
      const cards = tdb.select().from(schema.leads).where(eq(schema.leads.email, "twice@example.ie")).all();
      assert.equal(cards.length, 1, "two purchases, one card");
      const stage = tdb.select().from(schema.pipelineStages).where(eq(schema.pipelineStages.id, cards[0].stageId!)).get();
      assert.equal(stage?.role, "repeat", "and it moved to Repeat customer");
      assert.equal((cards[0].notes ?? "").split("Bought").length - 1, 2, "both purchases on the card");
      const twiceClient = cards[0].clientId!;
      assert.equal(fired.filter(([k, id]) => k === "new_client_created" && id === twiceClient).length, 1, "the new client automation fires on the first purchase only");
      // The unfinished-checkout card for the same person becomes the sale, not a second card.
      await buy("cs_maeve", "maeve@example.ie");
      assert.equal(tdb.select().from(schema.leads).where(sql`lower(${schema.leads.email}) = 'maeve@example.ie'`).all().length, 1, "the checkout card is the buyer's card");

      // ── a payment that passes no name (Klarna) takes the typed "Full name" ──
      {
        const o = store.createPendingOrder(offer, "acct_1", null);
        store.setOrderSession(o.id, "cs_klarna_1");
        const r = await fulfil.fulfilCheckout(tid, "acct_1", {
          id: "cs_klarna_1",
          client_reference_id: String(o.id),
          payment_status: "paid",
          amount_total: 6400,
          currency: "eur",
          payment_intent: "pi_cs_klarna_1",
          customer_details: { email: "klarna@example.ie", name: null, phone: "0870000009" },
          custom_fields: [{ key: "fullname", text: { value: "Kay Example" } }],
        } as never);
        assert.equal(r.status, "fulfilled");
        const buyer = tdb.select().from(schema.clients).where(eq(schema.clients.email, "klarna@example.ie")).get();
        assert.equal(buyer?.firstName, "Kay", "the typed first name, not Online");
        assert.equal(buyer?.lastName, "Example", "and the typed last name");
      }

      // ── a sale keeps its ad credit on a return visit ──
      // Came from the ad, did not pay; came back through the follow-up email (no tags) and paid.
      const first = store.createPendingOrder(offer, "acct_1", { source: "facebook", medium: "paid", campaign: META, click: "facebook", landing: "/c/black-friday" });
      store.setOrderSession(first.id, "cs_return_1");
      await fulfil.recoverAbandonedCheckout(tid, { id: "cs_return_1", customer_details: { email: "return@example.ie", name: "Return Buyer" } } as never);
      const checkoutLead = tdb.select().from(schema.leads).where(eq(schema.leads.sourceLeadId, `checkout:${offerId}:return@example.ie`)).get();
      assert.equal(JSON.parse(checkoutLead!.arrival!).campaign, META, "the unfinished checkout's lead keeps the first visit's arrival");
      const salesBefore = ownResults(tid, { from: now - 86_400_000, to: Date.now() + 1000 }).get(META)?.sales ?? 0;
      const back = store.createPendingOrder(offer, "acct_1", { landing: "/c/black-friday" });
      store.setOrderSession(back.id, "cs_return_2");
      const paid = await fulfil.fulfilCheckout(tid, "acct_1", {
        id: "cs_return_2",
        client_reference_id: String(back.id),
        payment_status: "paid",
        amount_total: 6400,
        currency: "eur",
        payment_intent: "pi_return_2",
        customer_details: { email: "Return@Example.ie", name: "Return Buyer" },
      } as never);
      assert.equal(paid.status, "fulfilled");
      const backRow = tdb.select().from(schema.offerOrders).where(eq(schema.offerOrders.id, back.id)).get()!;
      assert.equal(JSON.parse(backRow.arrival!).campaign, META, "the paid order takes the earlier visit's arrival");
      assert.equal(ownResults(tid, { from: now - 86_400_000, to: Date.now() + 1000 }).get(META)?.sales, salesBefore + 1, "so the ad gets the sale");
      // An order with its own source keeps it.
      const own = store.createPendingOrder(offer, "acct_1", { source: "newsletter", medium: "email" });
      store.setOrderSession(own.id, "cs_return_3");
      await fulfil.fulfilCheckout(tid, "acct_1", {
        id: "cs_return_3",
        client_reference_id: String(own.id),
        payment_status: "paid",
        amount_total: 6400,
        currency: "eur",
        payment_intent: "pi_return_3",
        customer_details: { email: "return@example.ie", name: "Return Buyer" },
      } as never);
      assert.equal(JSON.parse(tdb.select().from(schema.offerOrders).where(eq(schema.offerOrders.id, own.id)).get()!.arrival!).source, "newsletter", "its own arrival stays");

      // ── started-checkout events ──
      tdb.insert(schema.sites).values({ slug: "sales-funnel-site", name: "Site", status: "live", metaPixelId: "1234567890123456" } as typeof schema.sites.$inferInsert).run();
      const ctx = { consent: true, fbp: null, fbc: null, ip: "1.2.3.4", userAgent: "UA", url: "https://x.ie/c/black-friday" };
      capi.queueFunnelEvent({ tenantId: tid, name: "InitiateCheckout", eventId: "ic-abc12345", ctx, custom: { value: 64, currency: "EUR" } });
      capi.queueFunnelEvent({ tenantId: tid, name: "InitiateCheckout", eventId: "ic-abc12345", ctx, custom: { value: 64, currency: "EUR" } });
      capi.queueFunnelEvent({ tenantId: tid, name: "ViewContent", eventId: "vc-nope", ctx: { ...ctx, consent: false }, custom: {} });
      const evs = controlSqlite.prepare("SELECT event_name, payload FROM capi_events WHERE tenant_id = ?").all(tid) as Array<{ event_name: string; payload: string }>;
      assert.deepEqual(evs.map((e) => e.event_name), ["InitiateCheckout"], "once per id, and nothing without consent");
      assert.equal(JSON.parse(evs[0].payload).event_id, "ic-abc12345", "the browser's id, so Meta keeps one");

      // ── match keys: a known visitor's InitiateCheckout, and our id on Purchase ──
      const { sha256 } = requireLocal("../facebook/capiModel") as typeof import("../facebook/capiModel");
      capi.queueFunnelEvent({ tenantId: tid, name: "InitiateCheckout", eventId: "ic-known12345", ctx, custom: { value: 64, currency: "EUR" }, person: { email: "Known@Example.ie", phone: "083 000 0000", externalId: `${tid}-lead-99` } });
      const icKnown = JSON.parse((controlSqlite.prepare("SELECT payload FROM capi_events WHERE event_key = ?").get(`InitiateCheckout-${tid}-ic-known12345`) as { payload: string }).payload);
      assert.deepEqual(icKnown.user_data.em, [sha256("known@example.ie")], "hashed email when the visitor is known");
      assert.deepEqual(icKnown.user_data.ph, [sha256("353830000000")]);
      assert.deepEqual(icKnown.user_data.external_id, [sha256(`${tid}-lead-99`)]);
      const extOrder = store.createPendingOrder(offer, "acct_1", null);
      store.setOrderSession(extOrder.id, "cs_external_id");
      capi.rememberCheckoutContext(tid, extOrder.id, ctx);
      await fulfil.fulfilCheckout(tid, "acct_1", {
        id: "cs_external_id",
        client_reference_id: String(extOrder.id),
        payment_status: "paid",
        amount_total: 6400,
        currency: "eur",
        payment_intent: "pi_external_id",
        customer_details: { email: "external@example.ie", name: "External Buyer" },
      } as never);
      const paidOrder = tdb.select().from(schema.offerOrders).where(eq(schema.offerOrders.id, extOrder.id)).get()!;
      const buyerLead = tdb.select().from(schema.leads).where(eq(schema.leads.clientId, paidOrder.clientId!)).get()!;
      const purchase = JSON.parse((controlSqlite.prepare("SELECT payload FROM capi_events WHERE event_key = ?").get(`purchase-${tid}-${extOrder.id}`) as { payload: string }).payload);
      assert.deepEqual(purchase.user_data.external_id, [sha256(`${tid}-lead-${buyerLead.id}`)], "Purchase names the buyer's lead, hashed");
      assert.deepEqual(purchase.user_data.em, [sha256("external@example.ie")]);
    });
    console.log("salesFunnel: revenue matched to ads, unfinished checkout follow-up, funnel events, one card per buyer, ad credit on a return visit; 24 checks passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
