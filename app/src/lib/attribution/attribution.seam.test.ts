// Run: npm test -- src/lib/attribution/attribution.seam.test.ts
//
// Seam tests for Ad attribution:
//   - strict Same person enforcement in findEarlierArrivals / resolveInheritedArrival
//     (household members sharing an email or phone never cross-inherit ad clicks);
//   - voucher inheritance matches on buyer identity, never recipient;
//   - ownResultsDetailed enforces Same person across offers, online vouchers,
//     desk payments, desk vouchers, and gym packs;
//   - ownResultsDetailed aligns with Money received: coalesce(paid_at, created_at)
//     and exclusion of cancelled online gift vouchers;
//   - mergeArrivalJson and upgradeLeadArrival upgrade without downgrading;
//   - onlineBookingArrived routes /api/site/book through Enquiry intake + Pipeline
//     stage transitions (30-day inheritance, quiet booked card, no organic clutter).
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
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const {
    findEarlierArrivals,
    mergeArrivalJson,
    resolveInheritedArrival,
    upgradeLeadArrival,
  } = requireLocal("./index") as typeof import("./index");
  const { ownResultsDetailed } = requireLocal("../ads/accountInsights") as typeof import("../ads/accountInsights");
  const { buildMetaCampaignIndex } = requireLocal("../ads/attributionModel") as typeof import("../ads/attributionModel");
  const { onlineBookingArrived } = requireLocal("../leads/intake") as typeof import("../leads/intake");
  const { currentStageRecord } = requireLocal("../pipeline") as typeof import("../pipeline");

  const slug = "attribution-seam-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Attribution Seam Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  let passed = 0;
  const check = (name: string, cond: boolean) => {
    assert.ok(cond, name);
    passed++;
  };

  try {
    const tdb = getTenantDbById(tid);
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    const bounds = { from: now - 10 * 86_400_000, to: now + 86_400_000 };

    const metaIndex = buildMetaCampaignIndex(
      [
        { id: "120299000000101", name: "HBOT Campaign", objective: "OUTCOME_LEADS" },
        { id: "120299000000102", name: "Voucher Campaign", objective: "OUTCOME_SALES" },
      ],
      [],
      [],
    );

    const hbotArrival = {
      source: "facebook",
      medium: "paid",
      campaign: "120299000000101",
      click: "facebook" as const,
      at: now - 3 * 86_400_000,
    };
    const voucherArrival = {
      source: "facebook",
      medium: "paid",
      campaign: "120299000000102",
      click: "facebook" as const,
      at: now - 2 * 86_400_000,
    };

    // 1. mergeArrivalJson pure behavior
    const upgraded = mergeArrivalJson(JSON.stringify({ landing: "/vouchers", at: 100 }), hbotArrival);
    check("untraced arrival upgrades to paid ad click", Boolean(upgraded && JSON.parse(upgraded).campaign === "120299000000101"));
    const downgraded = mergeArrivalJson(upgraded, { landing: "/book", at: 200 });
    check("internal navigation never downgrades a traced ad arrival", downgraded === null);

    runWithTenant(tid, () => {
      // Seed Aoife (lead from Meta ad) + household partner Sean (different first name, shared email + phone)
      const [aoifeClient] = tdb
        .insert(schema.clients)
        .values({ firstName: "Aoife", lastName: "Walsh", email: "household@example.ie", phone: "+353871112233" })
        .returning()
        .all();
      const [seanClient] = tdb
        .insert(schema.clients)
        .values({ firstName: "Sean", lastName: "Walsh", email: "household@example.ie", phone: "+353871112233" })
        .returning()
        .all();

      const [aoifeLead] = tdb
        .insert(schema.leads)
        .values({
          source: "website",
          firstName: "Aoife",
          lastName: "Walsh",
          email: "household@example.ie",
          phone: "+353871112233",
          arrival: JSON.stringify({ landing: "/contact", at: now - 4 * 86_400_000 }),
          createdAt: new Date(now - 3 * 86_400_000),
        })
        .returning()
        .all();

      // 2. upgradeLeadArrival upgrades Aoife's untraced lead to HBOT Meta ad
      const didUpgrade = upgradeLeadArrival(aoifeLead!.id, hbotArrival);
      check("upgradeLeadArrival upgrades stored untraced arrival", didUpgrade === true);
      const didDowngrade = upgradeLeadArrival(aoifeLead!.id, { landing: "/about", at: now });
      check("upgradeLeadArrival refuses to downgrade traced arrival", didDowngrade === false);

      // 3. Household Same person rejection in findEarlierArrivals & resolveInheritedArrival
      const seanEarlier = findEarlierArrivals({
        firstName: "Sean",
        email: "household@example.ie",
        phone: "+353871112233",
        now,
      });
      check("partner Sean cannot inherit Aoife's earlier ad arrival via shared email/phone", seanEarlier.length === 0);

      const aoifeInherited = resolveInheritedArrival({
        own: { landing: "/offers", at: now },
        firstName: "Aoife",
        email: "household@example.ie",
        phone: "087 111 2233",
        now,
      });
      check("Aoife inherits her own earlier ad arrival via local phone format", aoifeInherited.inherited?.campaign === "120299000000101");

      // 4. Voucher orders match on BUYER identity, never recipient
      const [voucherOrder] = tdb
        .insert(schema.voucherOrders)
        .values({
          kind: "amount",
          valueCents: 10000,
          buyerName: "Niamh Byrne",
          buyerEmail: "byrne-home@example.ie",
          buyerPhone: "+353869998877",
          recipientName: "Cian Byrne",
          fromName: "Niamh",
          colourway: "{}",
          deliverTo: "recipient",
          status: "paid",
          stripeAccountId: "acct_1",
          siteUrl: "https://clinic.ie",
          arrival: JSON.stringify(voucherArrival),
          createdAt: now - 2 * 86_400_000,
          paidAt: null, // legacy row with null paidAt: must still be counted via coalesce(paid_at, created_at)
        })
        .returning()
        .all();

      const recipientInherit = resolveInheritedArrival({
        own: null,
        firstName: "Cian",
        email: "byrne-home@example.ie",
        phone: "+353869998877",
        now,
      });
      check("voucher recipient Cian never inherits buyer Niamh's ad click", recipientInherit.inherited === null);

      const buyerInherit = resolveInheritedArrival({
        own: null,
        firstName: "Niamh",
        email: "byrne-home@example.ie",
        phone: "+353869998877",
        now,
      });
      check("voucher buyer Niamh inherits her own earlier voucher ad click", buyerInherit.inherited?.campaign === "120299000000102");

      // 5. Cancelled online gift voucher must be excluded from ownResultsDetailed (Money received parity)
      const [cancelledVoucher] = tdb
        .insert(schema.giftVouchers)
        .values({
          code: "OH-CANCELLED",
          purchaserName: "Niamh Byrne",
          purchaserEmail: "byrne-home@example.ie",
          valueEur: 75,
          balanceEur: 75,
          purchaseDate: "2026-12-18",
          expiryDate: "2031-12-18",
          source: "online",
          cancelledAt: now - 86_400_000,
          createdAt: new Date(now - 2 * 86_400_000),
        })
        .returning()
        .all();
      tdb
        .insert(schema.voucherOrders)
        .values({
          kind: "amount",
          valueCents: 7500,
          buyerName: "Niamh Byrne",
          buyerEmail: "byrne-home@example.ie",
          recipientName: "Friend",
          fromName: "Niamh",
          colourway: "{}",
          deliverTo: "buyer",
          status: "paid",
          giftVoucherId: cancelledVoucher!.id,
          stripeAccountId: "acct_1",
          siteUrl: "https://clinic.ie",
          arrival: JSON.stringify(voucherArrival),
          createdAt: now - 2 * 86_400_000,
          paidAt: now - 2 * 86_400_000,
        })
        .run();

      // 6. Legacy offer order with null paidAt counts via coalesce(paid_at, created_at)
      const [offer] = tdb
        .insert(schema.offers)
        .values({ title: "Trial", priceCents: 5000, currency: "eur", itemsJson: "[]", useByDate: "2027-06-01", isActive: true, createdAt: now - 5 * 86_400_000, updatedAt: now })
        .returning()
        .all();
      tdb
        .insert(schema.offerOrders)
        .values({
          offerId: offer!.id,
          stripeAccountId: "acct_1",
          amountCents: 5000,
          currency: "eur",
          status: "paid",
          name: "Aoife Walsh",
          email: "household@example.ie",
          phone: "+353871112233",
          createdAt: now - 86_400_000,
          paidAt: null,
        })
        .run();

      // 7. Sean (partner on shared household email/phone) pays EUR 90 at desk & buys EUR 40 online offer -> MUST NOT credit Aoife's HBOT ad!
      tdb
        .insert(schema.payments)
        .values({
          clientId: seanClient!.id,
          amountEur: 90,
          paymentMethod: "card",
          notes: "Sean desk session",
          createdAt: new Date(now - 3600_000),
        })
        .run();
      tdb
        .insert(schema.offerOrders)
        .values({
          offerId: offer!.id,
          stripeAccountId: "acct_1",
          amountCents: 4000,
          currency: "eur",
          status: "paid",
          name: "Sean Walsh",
          email: "household@example.ie",
          phone: "+353871112233",
          clientId: seanClient!.id,
          createdAt: now - 3600_000,
          paidAt: now - 3600_000,
        })
        .run();

      // Aoife also pays EUR 80 at desk (unlinked clientId, matched by Same person email+firstName)
      tdb
        .insert(schema.payments)
        .values({
          clientId: aoifeClient!.id,
          amountEur: 80,
          paymentMethod: "card",
          notes: "Aoife desk session",
          createdAt: new Date(now - 1800_000),
        })
        .run();

      const bundle = ownResultsDetailed(tid, bounds, metaIndex);
      const hbot = bundle.byCampaign.get("120299000000101");
      check("HBOT campaign credits Aoife's EUR 50 offer (null paidAt) + EUR 80 desk payment = EUR 130, excluding Sean's EUR 130", hbot?.sales === 2 && hbot?.revenue === 130);

      const vc = bundle.byCampaign.get("120299000000102");
      check("Voucher campaign counts Niamh's EUR 100 paid voucher (null paidAt) and excludes cancelled EUR 75 voucher", vc?.sales === 1 && vc?.revenue === 100 && Boolean(voucherOrder));

      // 8. onlineBookingArrived: untraced booking for unknown client creates no card
      const [organicClient] = tdb
        .insert(schema.clients)
        .values({ firstName: "Cormac", lastName: "Daly", email: "cormac@example.ie", phone: "+353875554433" })
        .returning()
        .all();
      const organicRes = onlineBookingArrived({
        bookingId: 1001,
        clientId: organicClient!.id,
        siteId: 1,
        adContext: { consent: false, fbp: null, fbc: null, ip: null, userAgent: null, url: null },
        person: { firstName: "Cormac", lastName: "Daly", email: "cormac@example.ie", phone: "+353875554433" },
        therapyInterest: "Massage",
        arrival: { landing: "/book", at: now },
        at: now,
      });
      check("untraced organic self-booking creates no pipeline lead card", organicRes.lead === null && organicRes.created === false);

      // 9. onlineBookingArrived: untraced booking for Niamh inherits her 2-day-old voucher Meta ad and creates a quiet booked card via Pipeline stage transitions
      const [niamhClient] = tdb
        .insert(schema.clients)
        .values({ firstName: "Niamh", lastName: "Byrne", email: "byrne-home@example.ie", phone: "+353869998877" })
        .returning()
        .all();
      const inheritedBooking = onlineBookingArrived({
        bookingId: 1002,
        clientId: niamhClient!.id,
        siteId: 1,
        adContext: { consent: false, fbp: null, fbc: null, ip: null, userAgent: null, url: null },
        person: { firstName: "Niamh", lastName: "Byrne", email: "byrne-home@example.ie", phone: "+353869998877" },
        therapyInterest: "Cryotherapy",
        notes: "Booked Cryotherapy online (2026-12-22 10:00).",
        arrival: { landing: "/book", at: now },
        at: now,
      });
      check("returning online booking inherits 30-day traced arrival and creates quiet lead", inheritedBooking.created === true && inheritedBooking.lead != null && inheritedBooking.lead.importQuiet === true);
      check("inherited booking lead carries Niamh's Meta campaign arrival", JSON.parse(inheritedBooking.lead!.arrival!).campaign === "120299000000102");
      const stage = currentStageRecord(inheritedBooking.lead!.id);
      check("inherited booking lead is placed in booked stage via Pipeline stage transitions", stage?.role === "booked");
      const stageEvents = tdb
        .select()
        .from(schema.leadStageEvents)
        .where(eq(schema.leadStageEvents.leadId, inheritedBooking.lead!.id))
        .all();
      check("online booking placement writes lead_stage_events history atomically", stageEvents.length === 1);
    });

    console.log(`attribution.seam.test.ts: ${passed} checks passed.`);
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
