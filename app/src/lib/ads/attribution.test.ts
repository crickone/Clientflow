// Run: npm test -- src/lib/ads/attribution.test.ts
//
// End-to-end verification of AdonisAgent's universal ad tracking:
//   - ensureAdUrlTags preserves custom params while enforcing Meta dynamic macros;
//   - multi-signal attribution (campaign id, ad id, adset id, campaign name,
//     unique landing path + fbclid, unassigned Meta click bucket, and UTM audit);
//   - Click-to-DM / Click-to-WhatsApp referral parsing;
//   - unified real-money ownResultsDetailed across offers, online vouchers,
//     desk treatments, packages, memberships, desk vouchers, and gym packs
//     with ZERO double-counting;
//   - linkMatchingLeadsToClient auto-linking with first-name guard.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { AD_URL_TAGS, ensureAdUrlTags } = requireLocal("./spec") as typeof import("./spec");
  const { arrivalFromPage, pickBetterArrival } = requireLocal("../arrival") as typeof import("../arrival");
  const { buildMetaCampaignIndex, resolveMetaCampaignForArrival } = requireLocal("./attributionModel") as typeof import("./attributionModel");
  const { parseMessagingEvents } = requireLocal("../facebook/webhook") as typeof import("../facebook/webhook");
  const { WhapiBridge } = requireLocal("../whatsapp/whapi") as typeof import("../whatsapp/whapi");

  // 1. ensureAdUrlTags
  assert.equal(ensureAdUrlTags(null), AD_URL_TAGS);
  assert.equal(
    ensureAdUrlTags("utm_source=ig&utm_campaign=SummerSale&ref=vip"),
    "utm_source=ig&utm_campaign={{campaign.id}}&ref=vip&utm_medium=paid&utm_term={{adset.id}}&utm_content={{ad.id}}",
    "enforces Meta dynamic macros without encoding {{...}} and keeps custom params",
  );

  // 2. arrivalFromPage utm_term + pickBetterArrival upgrade rules
  const parsed = arrivalFromPage(
    "https://www.clinic.ie/vouchers?utm_source=facebook&utm_medium=paid&utm_campaign=120200001111111&utm_term=120200002222222&utm_content=120200003333333&fbclid=xyz",
    "",
    1000,
  );
  assert.equal(parsed?.term, "120200002222222");
  assert.equal(parsed?.content, "120200003333333");
  const upgraded = pickBetterArrival({ landing: "/", at: 500 }, parsed);
  assert.equal(upgraded?.campaign, "120200001111111", "fresh ad click upgrades earlier untraced visit");
  const preserved = pickBetterArrival(upgraded, { landing: "/vouchers", at: 2000 });
  assert.equal(preserved?.campaign, "120200001111111", "internal navigation preserves traced ad click");

  // 3. Multi-signal attribution index & UTM tracking audit
  const index = buildMetaCampaignIndex(
    [
      { id: "120200000000101", name: "Black Friday Massage 2026", objective: "OUTCOME_SALES" },
      { id: "120200000000102", name: "Christmas Gift Vouchers - Split A", objective: "OUTCOME_SALES" },
      { id: "120200000000103", name: "Christmas Gift Vouchers - Split B", objective: "OUTCOME_SALES" },
      { id: "120200000000104", name: "Hyperbaric Oxygen Lead Form", objective: "OUTCOME_LEADS" },
    ],
    [
      { id: "120200000000201", campaign_id: "120200000000101" },
      { id: "120200000000202", campaign_id: "120200000000102" },
    ],
    [
      {
        id: "120200000000301",
        campaign_id: "120200000000101",
        adset_id: "120200000000201",
        effective_status: "ACTIVE",
        creative: {
          url_tags: AD_URL_TAGS,
          object_story_spec: { link_data: { link: "https://www.clinic.ie/c/black-friday-massage-2026" } },
        },
      },
      {
        id: "120200000000302",
        campaign_id: "120200000000102",
        adset_id: "120200000000202",
        effective_status: "ACTIVE",
        creative: {
          // Untagged Ads Manager ad pointing to /vouchers
          object_story_spec: { link_data: { link: "https://www.clinic.ie/vouchers" } },
        },
      },
      {
        id: "120200000000303",
        campaign_id: "120200000000103",
        effective_status: "ACTIVE",
        creative: {
          // Second untagged Ads Manager ad ALSO pointing to /vouchers
          object_story_spec: { link_data: { link: "https://www.clinic.ie/vouchers" } },
        },
      },
      {
        id: "120200000000304",
        campaign_id: "120200000000104",
        effective_status: "ACTIVE",
        creative: {
          // Lead form ad (no website link)
          object_story_spec: { link_data: { link: "https://fb.com/lead_form" } },
        },
      },
    ],
  );

  assert.equal(index.trackingStatusByCampaign.get("120200000000101"), "tracked");
  assert.equal(index.trackingStatusByCampaign.get("120200000000102"), "untagged");
  assert.equal(index.trackingStatusByCampaign.get("120200000000103"), "untagged");
  assert.equal(index.trackingStatusByCampaign.get("120200000000104"), "native");

  assert.equal(
    resolveMetaCampaignForArrival({ content: "120200000000301" }, index).campaignId,
    "120200000000101",
    "matches by Meta ad id (utm_content or Click-to-DM/WhatsApp ad_id)",
  );
  assert.equal(
    resolveMetaCampaignForArrival({ term: "120200000000202" }, index).campaignId,
    "120200000000102",
    "matches by Meta adset id (utm_term)",
  );
  assert.equal(
    resolveMetaCampaignForArrival({ source: "facebook", campaign: "black-friday-massage-2026" }, index).campaignId,
    "120200000000101",
    "matches by normalized Meta campaign name (e.g. Ads Manager {{campaign.name}})",
  );
  assert.equal(
    resolveMetaCampaignForArrival({ click: "facebook", landing: "/c/black-friday-massage-2026" }, index).campaignId,
    "120200000000101",
    "matches by unique landing path + fbclid when UTMs are omitted",
  );
  const sharedLanding = resolveMetaCampaignForArrival({ click: "facebook", landing: "/vouchers" }, index);
  assert.equal(sharedLanding.campaignId, null, "never guesses when multiple campaigns share /vouchers");
  assert.equal(sharedLanding.isUnassignedMeta, true, "flags as unassigned Meta sale instead of dropping");
  const googleClick = resolveMetaCampaignForArrival({ click: "google", campaign: "Black Friday Massage 2026" }, index);
  assert.equal(googleClick.campaignId, null);
  assert.equal(googleClick.isUnassignedMeta, false);

  // 4. Click-to-DM & Click-to-WhatsApp referral parsing
  const dmEvents = parseMessagingEvents({
    object: "instagram",
    entry: [
      {
        id: "ig-1",
        messaging: [
          {
            sender: { id: "user-9" },
            recipient: { id: "ig-1" },
            timestamp: 1700000000000,
            message: { mid: "m-1", text: "Hi, how much is HBOT?" },
            referral: { source: "ADS", type: "OPEN_THREAD", ad_id: "120200000000301" },
          },
        ],
      },
    ],
  });
  assert.equal(dmEvents[0]?.referral?.adId, "120200000000301");

  const whapi = new WhapiBridge({ token: "tok", baseUrl: "https://gate.whapi.cloud", webhookSecret: "sec" });
  const waInbound = whapi.parseInboundWebhook({
    messages: [
      {
        id: "wamid-1",
        from_me: false,
        type: "text",
        chat_id: "353871234567@s.whatsapp.net",
        from: "353871234567",
        timestamp: 1700000000,
        text: { body: "Interested in the trial!" },
        context: { conversion_source: "FB_Ads", external_ad_reply: { source_id: "120200000000302" } },
      },
    ],
  });
  assert.equal(waInbound?.referral?.adId, "120200000000302");

  // 5. Unified ownResultsDetailed + linkMatchingLeadsToClient against a scratch tenant
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { ownResultsDetailed } = requireLocal("./accountInsights") as typeof import("./accountInsights");
  const { linkMatchingLeadsToClient } = requireLocal("../people/linkLead") as typeof import("../people/linkLead");

  const slug = "ads-universal-attribution-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Universal Attribution Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  try {
    const tdb = getTenantDbById(tid);
    const now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const bounds = { from: now - 7 * 86_400_000, to: now + 86_400_000 };

    // A legacy unlinked Meta Lead Ad lead (arrival=null, campaign_id ONLY in rawPayload!)
    const [leadAdLead] = tdb
      .insert(schema.leads)
      .values({
        source: "facebook",
        sourceLeadId: "998877665544",
        campaign: "Hyperbaric Oxygen Lead Form",
        firstName: "Aoife",
        lastName: "Walsh",
        email: "aoife.walsh@example.ie",
        phone: "+353871112233",
        rawPayload: JSON.stringify({ campaign_id: "120200000000104", ad_id: "120200000000304" }),
        arrival: null,
        createdAt: new Date(now - 3 * 86_400_000),
      })
      .returning()
      .all();

    // Partner with same phone but different first name must NOT get cross-linked.
    const [partnerClient] = tdb
      .insert(schema.clients)
      .values({ firstName: "Sean", lastName: "Walsh", email: "sean@example.ie", phone: "+353871112233" })
      .returning()
      .all();
    runWithTenant(tid, () => {
      assert.deepEqual(
        linkMatchingLeadsToClient({ id: partnerClient!.id, firstName: "Sean", email: "sean@example.ie", phone: "+353871112233" }),
        [],
        "partner with different first name is never cross-linked",
      );
    });

    // Real client Aoife joins at the desk -> auto-linked to her Meta Lead Ad lead!
    const [aoifeClient] = tdb
      .insert(schema.clients)
      .values({ firstName: "Aoife", lastName: "Walsh", email: "aoife.walsh@example.ie", phone: "+353871112233" })
      .returning()
      .all();
    runWithTenant(tid, () => {
      const linked = linkMatchingLeadsToClient({
        id: aoifeClient!.id,
        firstName: "Aoife",
        email: "aoife.walsh@example.ie",
        phone: "+353871112233",
      });
      assert.deepEqual(linked, [leadAdLead!.id], "Aoife's unlinked Meta Lead Ad lead is auto-linked");
    });
    assert.equal(
      tdb.select({ clientId: schema.leads.clientId }).from(schema.leads).where(eq(schema.leads.id, leadAdLead!.id)).get()?.clientId,
      aoifeClient!.id,
    );

    // Aoife makes 5 different kinds of sales:
    //  1) Desk treatment (€80 card)
    tdb.insert(schema.payments).values({ clientId: aoifeClient!.id, amountEur: 80, paymentMethod: "card", notes: "HBOT session", createdAt: new Date(now - 2 * 86_400_000) }).run();
    //  2) Membership renewal (€99 bank_transfer)
    tdb.insert(schema.payments).values({ clientId: aoifeClient!.id, amountEur: 99, paymentMethod: "bank_transfer", notes: "Membership: Unlimited Recovery (GoCardless)", createdAt: new Date(now - 86_400_000) }).run();
    //  3) Voucher redemption (NON-revenue — must NOT be counted!)
    tdb.insert(schema.payments).values({ clientId: aoifeClient!.id, amountEur: 50, paymentMethod: "voucher", notes: "Voucher redemption", createdAt: new Date(now - 86_400_000) }).run();
    //  4) Desk gift voucher (€50 cash)
    tdb
      .insert(schema.giftVouchers)
      .values({
        code: "OH-2026-DESK",
        purchaserName: "Aoife Walsh",
        purchaserEmail: "aoife.walsh@example.ie",
        purchaserClientId: aoifeClient!.id,
        valueEur: 50,
        balanceEur: 50,
        purchaseDate: "2026-12-14",
        expiryDate: "2031-12-14",
        source: "staff",
        createdAt: new Date(now - 86_400_000),
      })
      .run();
    //  5) Gym session pack (€120)
    const [packPlan] = tdb
      .insert(schema.packagePlans)
      .values({ name: "10 Class Pack", priceCents: 12000, sessionsQuantity: 10 })
      .returning()
      .all();
    tdb
      .insert(schema.clientPackages)
      .values({
        packageId: packPlan!.id,
        clientId: aoifeClient!.id,
        packageName: "10 Class Pack",
        priceCents: 12000,
        sessionsTotal: 10,
        status: "active",
        startDate: "2026-12-14",
        createdAt: new Date(now - 86_400_000),
      })
      .run();
    //  6) Online offer (€60) + mirror payment row — MUST be counted ONCE (zero double-counting!)
    const [offer] = tdb
      .insert(schema.offers)
      .values({ title: "Black Friday Massage", priceCents: 6000, currency: "eur", itemsJson: "[]", useByDate: "2027-03-01", isActive: true, createdAt: now - 5 * 86_400_000, updatedAt: now })
      .returning()
      .all();
    const [mirrorPay] = tdb
      .insert(schema.payments)
      .values({ clientId: aoifeClient!.id, amountEur: 60, paymentMethod: "card", notes: "Online: Black Friday Massage (Stripe pi_1)", createdAt: new Date(now) })
      .returning()
      .all();
    tdb
      .insert(schema.offerOrders)
      .values({
        offerId: offer!.id,
        stripeAccountId: "acct_1",
        amountCents: 6000,
        currency: "eur",
        status: "paid",
        email: "aoife.walsh@example.ie",
        clientId: aoifeClient!.id,
        paymentId: mirrorPay!.id,
        arrival: JSON.stringify({ source: "facebook", medium: "paid", campaign: "120200000000101", click: "facebook" }),
        createdAt: now,
        paidAt: now,
      })
      .run();

    //  7) Untagged Meta-click voucher sale on shared /vouchers -> unassignedMeta bucket!
    tdb
      .insert(schema.voucherOrders)
      .values({
        kind: "amount",
        valueCents: 10000,
        buyerName: "Liam Byrne",
        buyerEmail: "liam@example.ie",
        recipientName: "Kate",
        fromName: "Liam",
        colourway: "{}",
        deliverTo: "buyer",
        status: "paid",
        stripeAccountId: "acct_1",
        siteUrl: "https://www.clinic.ie",
        arrival: JSON.stringify({ click: "facebook", landing: "/vouchers" }),
        createdAt: now,
        paidAt: now,
      })
      .run();

    const bundle = ownResultsDetailed(tid, bounds, index);
    const hbot = bundle.byCampaign.get("120200000000104");
    assert.equal(hbot?.leads, 1, "legacy Lead Ad counted via rawPayload fallback");
    assert.equal(hbot?.sales, 4, "desk treatment + membership + desk voucher + gym pack = 4 sales (redemption excluded)");
    assert.equal(hbot?.revenue, 349, "80 + 99 + 50 + 120 = €349 attributed to Hyperbaric Lead Ad");

    const bf = bundle.byCampaign.get("120200000000101");
    assert.equal(bf?.sales, 1, "online offer counted once (mirror payment excluded)");
    assert.equal(bf?.revenue, 60);

    assert.equal(bundle.unassignedMeta.sales, 1, "untagged Meta-click voucher sale captured in unassignedMeta");
    assert.equal(bundle.unassignedMeta.revenue, 100);

    console.log("ads attribution: ensureAdUrlTags, 6-tier matching, UTM audit, DM/WA referrals, unified revenue (0 double-counts); all passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
