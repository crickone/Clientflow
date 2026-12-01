// Run: npm test -- src/lib/vouchers/phone.test.ts
//
// Vouchers tracked by phone, in a scratch business (mailer and WhatsApp
// stubbed, no network):
//   - an online gift with the recipient's phone only: stored as digits, sent
//     by WhatsApp when the business has it (one plain message, no gift email),
//     and to the buyer's email to pass on when it has not;
//   - a desk sale links the recipient to the client they already are by phone
//     and first name; a household member on the same phone with another first
//     name is not linked; no client is ever created for a voucher;
//   - at booking, a client's vouchers are found by their record or their phone,
//     and never one linked to someone else;
//   - the Gift vouchers search finds a phone typed in another format.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

process.env.EMAIL_TOKEN_SECRET = "voucher-test-secret";
process.env.STRIPE_SECRET_KEY = "sk_test_vouchers";
process.env.STRIPE_API_BASE = "http://stripe.test";
delete process.env.RESEND_API_KEY;

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => { throw new Error("redirect() stub called in a test"); },
      notFound: () => { throw new Error("notFound() stub called in a test"); },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);
globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;

(async () => {
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { withVoucherTenant } = requireLocal("./testSupport") as typeof import("./testSupport");
  const store = requireLocal("./store") as typeof import("./store");
  const fulfil = requireLocal("./fulfil") as typeof import("./fulfil");
  const redeem = requireLocal("./redeem") as typeof import("./redeem");
  const model = requireLocal("./model") as typeof import("./model");
  const listModel = requireLocal("./listModel") as typeof import("./listModel");

  type Sent = { to: string; subject: string; html: string };
  const sent: Sent[] = [];
  const mailer = async (_tid: number, m: Sent) => {
    sent.push(m);
    return { ok: true as const, id: "m1" };
  };
  const texts: Array<{ phone: string; text: string }> = [];
  const whatsappOn = {
    connected: () => true,
    send: async (_tid: number, phone: string, text: string) => {
      texts.push({ phone, text });
      return { ok: true as const, id: "wa1" };
    },
  };
  const whatsappOff = { ...whatsappOn, connected: () => false };

  await withVoucherTenant("voucher-phone-test", async (tid, accountId) => {
    const tdb = getTenantDbById(tid);
    const colourway = model.colourways(["#2f4a3a"])[0]!;
    const ctx = { settings: model.parseStoreSettings({ enabled: true, amounts: [50] }), treatments: [], colourwayIds: [colourway.id], today: "2026-11-30" };
    const now = Date.UTC(2026, 10, 30, 12);
    const getOrder = (id: number) => tdb.select().from(schema.voucherOrders).where(eq(schema.voucherOrders.id, id)).get()!;
    const getVoucher = (id: number) => tdb.select().from(schema.giftVouchers).where(eq(schema.giftVouchers.id, id)).get()!;
    const clientCount = () => tdb.select().from(schema.clients).all().length;

    // Existing clients: Mary, and John who shares her phone (a household).
    const [mary] = tdb.insert(schema.clients).values({ firstName: "Mary", lastName: "Example", phone: "087 000 0101" }).returning().all();
    const [john] = tdb.insert(schema.clients).values({ firstName: "John", lastName: "Example", phone: "0870000101" }).returning().all();
    const [sean] = tdb.insert(schema.clients).values({ firstName: "Sean", lastName: "Example", phone: "087 000 0202", email: "sean@example.ie" }).returning().all();
    // A walk-in made at the desk: the app's "—" for no phone, and no email.
    const [walkIn] = tdb.insert(schema.clients).values({ firstName: "Walk", lastName: "In", phone: "—" }).returning().all();
    const [ciara] = tdb.insert(schema.clients).values({ firstName: "Ciara", lastName: "Example", phone: "087 000 0404" }).returning().all();
    const clientsBefore = clientCount();

    let n = 0;
    async function buyOnline(draft: Partial<import("./model").OrderDraft>, whatsapp: typeof whatsappOn) {
      const check = model.validateOrder(
        {
          kind: "amount",
          amountEur: 50,
          therapyId: null,
          toName: "Mary",
          fromName: "Sean",
          message: "",
          colourwayId: colourway.id,
          deliverTo: "recipient",
          recipientEmail: "",
          recipientPhone: "087 000 0101",
          deliverOn: null,
          buyerName: "Sean Walsh",
          buyerEmail: "sean@example.ie",
          buyerPhone: "",
          ...draft,
        },
        ctx,
      );
      assert.ok(check.ok, check.ok ? "" : check.error);
      const row = runWithTenant(tid, () => store.createPendingVoucherOrder(check.order, { colourway, stripeAccountId: accountId, siteId: null, siteUrl: "https://www.glow.ie" }));
      n++;
      runWithTenant(tid, () => store.setVoucherOrderSession(row.id, `cs_phone_${n}`));
      const session = { id: `cs_phone_${n}`, payment_status: "paid" as const, amount_total: 5000, currency: "eur", payment_intent: `pi_phone_${n}`, client_reference_id: String(row.id) };
      const r = await fulfil.fulfilVoucherCheckout(tid, accountId, session, mailer, now, whatsapp);
      assert.equal(r.status, "fulfilled");
      return { order: getOrder(row.id), voucher: getVoucher(r.voucherId!) };
    }

    // ── an online gift with the recipient's phone only, WhatsApp connected ──
    sent.length = 0;
    const wa = await buyOnline({}, whatsappOn);
    assert.equal(wa.order.recipientEmail, null, "no email given");
    assert.equal(wa.order.recipientPhone, "353870000101", "the phone is kept as digits");
    assert.equal(wa.voucher.recipientPhone, "353870000101", "and on the voucher");
    assert.equal(wa.voucher.recipientClientId, mary.id, "Mary, by phone and first name");
    assert.equal(wa.voucher.purchaserClientId, sean.id, "the buyer, by email and first name");
    assert.equal(texts.length, 1, "one WhatsApp message");
    assert.equal(texts[0]!.phone, "353870000101");
    assert.equal(texts[0]!.text, `Sean sent you a gift voucher for Glow Clinic: https://www.glow.ie/v/${wa.voucher.viewToken}`);
    assert.deepEqual(sent.map((s) => s.to), ["sean@example.ie"], "only the receipt is emailed");
    assert.ok(sent[0]!.html.includes("by WhatsApp at 087 000 0101"), "the receipt says how it went");
    assert.equal(wa.order.deliveredVia, "whatsapp");
    assert.ok(wa.order.deliveredAt);
    assert.equal(model.deliveryStatus(wa.order).label, "Sent to the recipient by WhatsApp");

    // ── the same, WhatsApp not connected: to the buyer's email to pass on ──
    sent.length = 0;
    texts.length = 0;
    const off = await buyOnline({ toName: "Mum" }, whatsappOff);
    assert.equal(texts.length, 0, "no WhatsApp");
    assert.deepEqual(sent.map((s) => s.to), ["sean@example.ie", "sean@example.ie"], "receipt, then the gift to pass on");
    assert.equal(sent[1]!.subject, "Please pass this gift on to Mum");
    assert.ok(sent[1]!.html.includes("Please pass it on"));
    assert.equal(getOrder(off.order.id).deliveredVia, "buyer");
    assert.equal(off.voucher.recipientClientId, null, "\"Mum\" is not Mary by name: not linked");

    // ── a dated gift by WhatsApp waits for the ticker's day ──
    texts.length = 0;
    const dated = await buyOnline({ deliverOn: "2026-12-24" }, whatsappOn);
    assert.equal(texts.length, 0, "not sent yet");
    const { dispatchDueVoucherGifts } = requireLocal("./deliver") as typeof import("./deliver");
    assert.equal(await dispatchDueVoucherGifts(tid, Date.UTC(2026, 11, 23, 9, 0), mailer, whatsappOn), 0, "nothing the day before");
    assert.equal(texts.length, 0);
    assert.equal(await dispatchDueVoucherGifts(tid, Date.UTC(2026, 11, 24, 9, 0), mailer, whatsappOn), 1, "09:00 Irish time on the day");
    assert.equal(texts.length, 1);
    assert.equal(await dispatchDueVoucherGifts(tid, Date.UTC(2026, 11, 24, 9, 1), mailer, whatsappOn), 0, "a second run sends nothing");
    assert.equal(texts.length, 1, "still one message");
    assert.equal(getOrder(dated.order.id).deliveredVia, "whatsapp");

    // ── a desk sale links by phone and first name; the household member is not linked ──
    const desk = (o: Partial<import("./store").DeskVoucherInput>) =>
      runWithTenant(tid, () =>
        store.createDeskVoucher({
          prefix: "GC",
          purchaserName: "Walk-in Buyer",
          purchaserEmail: null,
          purchaserPhone: "087 000 0303",
          purchaserClientId: null,
          recipientName: null,
          recipientPhone: null,
          recipientClientId: null,
          therapyId: null,
          valueEur: 40,
          purchaseDate: "2026-11-30",
          expiryDate: "2031-11-30",
          ...o,
        }),
      );
    const forMary = desk({ recipientName: "Mary Byrne", recipientPhone: "+353 87 000 0101" });
    assert.ok(forMary.ok);
    assert.equal(forMary.voucher.recipientClientId, mary.id, "linked to Mary by phone and first name");
    assert.equal(forMary.voucher.recipientPhone, "353870000101");
    assert.equal(forMary.voucher.purchaserClientId, null, "a buyer who is no client stays unlinked");
    const forAoife = desk({ recipientName: "Aoife", recipientPhone: "087 000 0101" });
    assert.ok(forAoife.ok);
    assert.equal(forAoife.voucher.recipientClientId, null, "same phone as Mary and John, another first name: linked to neither");
    const forJohn = desk({ recipientName: "John", recipientPhone: "087 000 0101" });
    assert.ok(forJohn.ok);
    assert.equal(forJohn.voucher.recipientClientId, john.id, "the household member with his own name is linked to himself");
    const noContact = desk({ purchaserPhone: null, purchaserEmail: null });
    assert.deepEqual(noContact, { ok: false, error: "Add the buyer's email or mobile number." });
    // A buyer and a recipient picked from the client list: nothing required, unusable stored details dropped.
    const toWalkIn = desk({ purchaserName: "Walk In", purchaserClientId: walkIn.id, purchaserPhone: "—", purchaserEmail: null, recipientName: "Walk In", recipientClientId: walkIn.id, recipientPhone: "—" });
    assert.ok(toWalkIn.ok, "a walk-in client with no phone and no email can be sold a voucher");
    assert.equal(toWalkIn.voucher.purchaserPhone, null);
    assert.equal(toWalkIn.voucher.purchaserClientId, walkIn.id);
    assert.equal(toWalkIn.voucher.recipientClientId, walkIn.id);
    // Bought for themselves at the desk, under a name the rule can't tie to Ciara: found by her phone.
    const ciaraOwn = desk({ purchaserName: "C Example", purchaserPhone: "087 000 0404" });
    assert.ok(ciaraOwn.ok);
    assert.equal(ciaraOwn.voucher.purchaserClientId, null, "an initial is not a first name: not linked");
    assert.equal(clientCount(), clientsBefore, "no client was created for any voucher");

    // ── at booking: Mary's vouchers, by her record or her phone ──
    const maryCodes = runWithTenant(tid, () => redeem.vouchersForClient(mary.id, "2026-11-30"));
    const byCode = new Map(maryCodes.map((v) => [v.code, v]));
    assert.equal(byCode.get(wa.voucher.code)?.matchedBy, "client", "the online gift linked to her");
    assert.equal(byCode.get(forMary.voucher.code)?.matchedBy, "client");
    assert.equal(byCode.get(off.voucher.code)?.matchedBy, "phone", "the gift for \"Mum\" on her phone is found by phone");
    assert.equal(byCode.get(off.voucher.code)?.recipientPhone, "087 000 0101", "shown in the display format");
    assert.ok(!byCode.has(forJohn.voucher.code), "a voucher linked to someone else is never hers");
    const [appt] = tdb
      .insert(schema.appointments)
      .values({ clientId: mary.id, date: "2026-12-01", startTime: "10:00", endTime: "11:00", totalPriceEur: 50 })
      .returning()
      .all();
    const { recordMoney } = requireLocal("../money/record") as typeof import("../money/record");
    const paid = runWithTenant(tid, () =>
      redeem.voucherUseAtBooking({ code: off.voucher.code, clientId: mary.id, priceEur: 50, therapyIds: [], secondaryMethod: null, userId: null, now }),
    );
    assert.ok(paid.ok && paid.voucherEur === 50, "the voucher found by phone pays for her booking");
    const taken = await runWithTenant(tid, () => recordMoney({ kind: "booking", clientId: mary.id, appointmentId: appt!.id, voucher: paid.ok ? paid.use : null }));
    assert.ok(taken.ok && getVoucher(off.voucher.id).balanceEur === 0, "and is taken");
    const refused = runWithTenant(tid, () =>
      redeem.voucherUseAtBooking({ code: forJohn.voucher.code, clientId: mary.id, priceEur: 50, therapyIds: [], secondaryMethod: null, userId: null, now }),
    );
    assert.deepEqual(refused, { ok: false, error: "Voucher belongs to a different client." }, "John's voucher can't pay for Mary's booking");
    assert.equal(getVoucher(forJohn.voucher.id).balanceEur, 40, "nothing was taken off it");

    // No recipient: the buyer's voucher, found by the buyer's phone, with who bought it.
    const ciaraList = runWithTenant(tid, () => redeem.vouchersForClient(ciara.id, "2026-11-30"));
    assert.deepEqual(
      ciaraList.map((v) => ({ code: v.code, matchedBy: v.matchedBy, purchaserName: v.purchaserName, recipientName: v.recipientName })),
      [{ code: ciaraOwn.voucher.code, matchedBy: "phone", purchaserName: "C Example", recipientName: null }],
    );
    const { clientVoucherLines } = requireLocal("../booking/voucherModel") as typeof import("../booking/voucherModel");
    const lines = clientVoucherLines({ ...ciaraList[0]!, therapyName: null }, (n) => `€${n}`, "Ciara");
    assert.ok(lines.sub.startsWith("Bought by C Example · found by phone"), lines.sub);
    assert.equal(lines.warn, null);
    const after = runWithTenant(tid, () => redeem.vouchersForClient(mary.id, "2026-11-30"));
    assert.ok(!after.some((v) => v.code === off.voucher.code), "a used-up voucher is no longer offered");

    // ── the Gift vouchers search: a phone typed another way ──
    const rows = runWithTenant(tid, () =>
      store.listVoucherRows().map((v) => ({
        ...v,
        createdAt: v.createdAt.getTime(),
        recipientPhone: v.recipientPhone ?? v.order?.recipientPhone ?? null,
        purchaserPhone: v.purchaserPhone ?? v.order?.buyerPhone ?? null,
      })),
    );
    const found = (q: string) => listModel.filterVouchers(rows, { today: "2026-11-30", q }).map((v) => v.code).sort();
    const maryAll = [wa.voucher.code, off.voucher.code, dated.voucher.code, forMary.voucher.code, forAoife.voucher.code, forJohn.voucher.code].sort();
    assert.deepEqual(found("+353 87 000 0101"), maryAll, "international format");
    assert.deepEqual(found("0870000101"), maryAll, "no spaces");
    assert.deepEqual(found("087-000-0303"), [forMary.voucher.code, forAoife.voucher.code, forJohn.voucher.code].sort(), "the buyer's phone");
    assert.deepEqual(found("087 999 9999"), [], "another number finds nothing");

    // ── Adonis: find_gift_vouchers and get_client take a phone and show it ──
    const { executeTool } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
    const tool = async (name: string, input: Record<string, unknown>) => JSON.parse((await runWithTenant(tid, () => executeTool(name, input, { tenantId: tid }))).text);
    const fv = (await tool("find_gift_vouchers", { query: "+353 87 000 0101" })) as { vouchers: Array<{ code: string; forPhone: string | null; delivery: string | null }> };
    assert.deepEqual(fv.vouchers.map((v) => v.code).sort(), maryAll, "the tool searches phones in any format");
    const waRow = fv.vouchers.find((v) => v.code === wa.voucher.code)!;
    assert.equal(waRow.forPhone, "087 000 0101");
    assert.equal(waRow.delivery, "Sent to the recipient by WhatsApp");
    const gc = (await tool("get_client", { name: "087 000 0101" })) as { clients: Array<{ name: string; giftVouchers: Array<{ code: string; foundBy: string }> }> };
    assert.deepEqual(gc.clients.map((c) => c.name).sort(), ["John Example", "Mary Example"], "get_client finds both people on the phone");
    const maryOut = gc.clients.find((c) => c.name === "Mary Example")!;
    assert.ok(maryOut.giftVouchers.some((v) => v.code === forMary.voucher.code && v.foundBy === "their client record"), "her linked vouchers");
    assert.ok(maryOut.giftVouchers.some((v) => v.code === forAoife.voucher.code && v.foundBy === "their phone number"), "and those on her phone");
  });

  console.log("vouchers phone: stored as digits, WhatsApp or pass-on delivery, linking, booking lookup, search; all passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
