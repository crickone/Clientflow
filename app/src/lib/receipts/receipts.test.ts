// Run: npm test -- src/lib/receipts/receipts.test.ts
//
// Receipts, in two scratch businesses:
//   - numbers are sequential (R-000001, R-000002, ...) and one source always
//     gives the same receipt;
//   - a voucher or package used to pay gets no receipt (it is not money received);
//   - an online order is one receipt (never a second one for its payment row);
//     a partial refund is a credit line, a full refund marks it Refunded;
//   - the PDF parses and shows the client, the treatment, the practitioner and
//     the amount;
//   - the zip for a year holds one PDF per receipt that year;
//   - another business's receipt id finds nothing; a member only reaches their own.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";
import zlib from "node:zlib";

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

/** Every string drawn on the PDF's pages (pdf-lib writes standard-font text as WinAnsi hex). */
function pdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const s = raw.indexOf("stream", at, "latin1");
    if (s < 0) break;
    let start = s + 6;
    if (raw[start] === 0x0d) start++;
    if (raw[start] === 0x0a) start++;
    const e = raw.indexOf("endstream", start, "latin1");
    if (e < 0) break;
    let body: Buffer = raw.subarray(start, e);
    try {
      body = zlib.inflateSync(body);
    } catch {
      // not compressed
    }
    for (const m of body.toString("latin1").matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
      const hex = m[1]!;
      let t = "";
      for (let i = 0; i < hex.length; i += 2) {
        const c = parseInt(hex.slice(i, i + 2), 16);
        t += c === 0x80 ? "€" : String.fromCharCode(c);
      }
      out.push(t);
    }
    at = e + 9;
  }
  return out.join("\n");
}

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const store = requireLocal("./store") as typeof import("./store");
  const files = requireLocal("./files") as typeof import("./files");
  const { renderReceiptPdf } = requireLocal("./pdf") as typeof import("./pdf");
  const model = requireLocal("./model") as typeof import("./model");
  const { PDFDocument } = requireLocal("pdf-lib") as typeof import("pdf-lib");
  const JSZip = (requireLocal("jszip") as { default?: typeof import("jszip") }).default ?? (requireLocal("jszip") as typeof import("jszip"));

  const made: Array<{ id: number; dir: string }> = [];
  function scratchTenant(slug: string, name: string): number {
    const dir = path.join(process.cwd(), "data", "tenants", slug);
    fs.rmSync(dir, { recursive: true, force: true });
    controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
    const { id } = controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, name, `tenants/${slug}/${slug}.db`) as { id: number };
    made.push({ id, dir });
    getTenantDbById(id);
    return id;
  }

  let passed = 0;
  const ok = (cond: unknown, msg: string) => {
    assert.ok(cond, msg);
    passed++;
  };

  try {
    // ── Model ───────────────────────────────────────────────────────────────
    assert.equal(model.formatReceiptNumber(1), "R-000001");
    assert.equal(model.formatReceiptNumber(123), "R-000123");
    assert.equal(model.formatCents(123456), "€1,234.56");
    assert.equal(model.formatCents(-2000), "-€20.00");
    assert.equal(model.refundState(8000, 0, false), "paid");
    assert.equal(model.refundState(8000, 2000, false), "part_refunded");
    assert.equal(model.refundState(8000, 0, true), "refunded");
    assert.equal(model.parseYear("2026"), 2026);
    assert.equal(model.parseYear("all"), null);
    assert.equal(model.parseYear("1"), null);
    assert.equal(model.receiptFileName("R-000007"), "R-000007.pdf");
    passed += 11;

    const tid = scratchTenant("receipts-test-a", "Test Clinic A");
    const other = scratchTenant("receipts-test-b", "Test Clinic B");
    const h = getTenantDbById(tid);
    const hb = getTenantDbById(other);
    h.insert(schema.settings)
      .values({ key: "business_profile", value: JSON.stringify({ businessName: "Test Clinic A", location: "1 Test Street, Testtown", phone: "000 000 0000", email: "hello@example.com" }) })
      .run();

    const [hbot] = h.insert(schema.therapies).values({ name: "Hyperbaric oxygen", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 }).returning().all();
    const [massage] = h.insert(schema.therapies).values({ name: "Sports massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 60 }).returning().all();
    const [client] = h.insert(schema.clients).values({ firstName: "Sample", lastName: "Client", phone: "0000000000", email: "sample.client@example.com" }).returning().all();
    const [stranger] = h.insert(schema.clients).values({ firstName: "Other", lastName: "Person", phone: "0000000001" }).returning().all();
    const appt = (therapyId: number, date: string) =>
      h.insert(schema.appointments).values({ clientId: client!.id, date, startTime: "10:00", endTime: "11:00", status: "completed", therapyIds: JSON.stringify([therapyId]), totalPriceEur: 80 }).returning().all()[0]!.id;
    const pay = (v: Partial<typeof schema.payments.$inferInsert> & { amountEur: number; paymentMethod: typeof schema.payments.$inferInsert.paymentMethod }) =>
      h.insert(schema.payments).values({ clientId: client!.id, ...v }).returning().all()[0]!;

    const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
    const a1 = appt(hbot!.id, "2025-06-10");
    const p1 = pay({ appointmentId: a1, amountEur: 80, paymentMethod: "card", createdAt: at("2025-06-10") });
    const p2 = pay({ amountEur: 40, paymentMethod: "cash", notes: "Top-up", createdAt: at("2026-02-01") });
    const a3 = appt(massage!.id, "2026-03-05");
    const p3 = pay({ appointmentId: a3, amountEur: 50, paymentMethod: "voucher", createdAt: at("2026-03-05") });
    const p3b = pay({ appointmentId: a3, amountEur: 10, paymentMethod: "bank_transfer", createdAt: at("2026-03-05") });
    const p4 = pay({ amountEur: 0, paymentMethod: "package", createdAt: at("2026-03-06") });

    // ── Numbering ───────────────────────────────────────────────────────────
    const r1 = store.ensureReceipt(h, { kind: "payment", id: p1.id }, { now: Date.UTC(2026, 0, 1) });
    ok(r1 && r1.number === "R-000001", "first receipt is R-000001");
    const r1again = store.ensureReceipt(h, { kind: "payment", id: p1.id });
    ok(r1again && r1again.id === r1!.id && r1again.number === "R-000001", "the same payment gives the same receipt");
    const r2 = store.ensureReceipt(h, { kind: "payment", id: p2.id });
    ok(r2 && r2.number === "R-000002", "the next one is R-000002");
    ok(store.ensureReceipt(h, { kind: "payment", id: p3.id }) === null, "a voucher redemption gets no receipt");
    ok(store.ensureReceipt(h, { kind: "payment", id: p4.id }) === null, "a package redemption gets no receipt");
    ok(h.select().from(schema.receipts).all().length === 2, "nothing else was issued");

    // ── History is read only: it lists, it never issues ─────────────────────
    const snapshot = () => JSON.stringify(h.select().from(schema.receipts).all());
    const before = snapshot();
    const history = store.clientPaymentHistory(h, client!.id);
    store.clientReceipts(h, client!.id, null);
    store.receiptBelongsTo(h, client!.id, r1!.id);
    ok(snapshot() === before, "listing history, receipts and ownership writes nothing");
    ok(history.length === 4, "four payments listed (a €0 package use is left out)");
    const voucherRow = history.find((r) => r.key === `payment:${p3.id}`)!;
    ok(voucherRow.receipt === null && /gift voucher/i.test(voucherRow.noReceipt ?? ""), "voucher redemption: no receipt, with the reason");
    const unissued = history.find((r) => r.key === `payment:${p3b.id}`)!;
    ok(unissued.receipt === null && unissued.noReceipt === "No receipt issued", "a payment recorded with no receipt is shown as such, not issued");
    ok(unissued.issuable && !voucherRow.issuable, "staff can issue the missing one, not the voucher redemption");
    ok(!store.issueClientReceipt(h, client!.id, `payment:${p3.id}`).ok, "Issue receipt refuses a voucher redemption");
    ok(!store.issueClientReceipt(h, stranger!.id, `payment:${p3b.id}`).ok, "Issue receipt refuses another client's payment");
    const issued = store.issueClientReceipt(h, client!.id, `payment:${p3b.id}`);
    ok(issued.ok && issued.number === "R-000003", "staff Issue receipt issues the next number");
    const r3 = store.getReceipt(h, issued.ok ? issued.id : -1)!;
    ok(store.issueClientReceipt(h, client!.id, `payment:${p3b.id}`).ok && h.select().from(schema.receipts).all().length === 3, "pressing it again issues nothing new");
    const p3bRow = store.clientPaymentHistory(h, client!.id).find((r) => r.key === `payment:${p3b.id}`)!;
    ok(p3bRow.receipt?.number === "R-000003", "and the history then shows it");
    const v3b = store.receiptView(h, tid, p3bRow.receipt!.id)!;
    ok(v3b.notes.some((n) => n.includes("€50.00") && /gift voucher/.test(n)), "the voucher part of the booking is noted, not charged");
    ok(v3b.totalCents === 1000 && v3b.lines[0]!.description === "Sports massage" && v3b.lines[0]!.date === "2026-03-05", "line: treatment and its date");

    // ── Gift voucher sold at the desk: a receipt; using it later: none ──────
    const [desk] = h
      .insert(schema.giftVouchers)
      .values({ code: "TC-2026-TEST", purchaserName: "Sample Client", purchaserClientId: client!.id, recipientName: "A Friend", valueEur: 100, balanceEur: 100, purchaseDate: "2026-04-01", expiryDate: "2031-04-01", createdAt: at("2026-04-01") })
      .returning()
      .all();
    const rDesk = store.ensureReceipt(h, { kind: "gift_voucher", id: desk!.id });
    ok(rDesk && rDesk.number === "R-000004" && rDesk.totalCents === 10000, "a desk voucher sale gets a receipt");

    // ── Online offer: one receipt per order, refunds on it ──────────────────
    const now = Date.UTC(2026, 4, 1, 12);
    const [offer] = h
      .insert(schema.offers)
      .values({ title: "Spring recovery pack", priceCents: 20000, itemsJson: JSON.stringify([{ therapyId: hbot!.id, sessions: 3 }, { therapyId: massage!.id, sessions: 1 }]), useByDate: "2026-12-31", isActive: true, createdAt: now, updatedAt: now })
      .returning()
      .all();
    const orderPay = pay({ amountEur: 200, paymentMethod: "card", notes: "Online: Spring recovery pack (Stripe pi_test)", createdAt: new Date(now) });
    const [order] = h
      .insert(schema.offerOrders)
      .values({ offerId: offer!.id, stripeAccountId: "acct_test", amountCents: 20000, currency: "eur", status: "paid", clientId: client!.id, createdAt: now, paidAt: now, paymentId: orderPay.id })
      .returning()
      .all();
    ok(store.ensureReceipt(h, { kind: "payment", id: orderPay.id }) === null, "an order's own payment row gets no second receipt");
    const rOrder = store.ensureReceipt(h, { kind: "offer_order", id: order!.id })!;
    ok(rOrder.number === "R-000005", "the order's receipt");
    const hist2 = store.clientPaymentHistory(h, client!.id);
    ok(!hist2.some((r) => r.key === `payment:${orderPay.id}`) && hist2.some((r) => r.key === `offer_order:${order!.id}`), "the order shows once, as the order");
    let vOrder = store.receiptView(h, tid, rOrder.id)!;
    ok(vOrder.state === "paid" && vOrder.lines[0]!.detail === "3 x Hyperbaric oxygen, 1 x Sports massage", "the offer and its sessions");
    h.update(schema.offerOrders).set({ refundedCents: 5000 }).where(eq(schema.offerOrders.id, order!.id)).run();
    vOrder = store.receiptView(h, tid, rOrder.id)!;
    ok(vOrder.state === "part_refunded" && vOrder.credits[0]?.amountCents === 5000 && vOrder.netCents === 15000, "a partial refund is a credit line");
    h.update(schema.offerOrders).set({ status: "refunded", refundedCents: 20000, refundedAt: now }).where(eq(schema.offerOrders.id, order!.id)).run();
    h.delete(schema.payments).where(eq(schema.payments.id, orderPay.id)).run();
    vOrder = store.receiptView(h, tid, rOrder.id)!;
    ok(vOrder.state === "refunded" && vOrder.netCents === 0, "a full refund marks it refunded");
    const refundedPdf = pdfText(await renderReceiptPdf(vOrder));
    ok(refundedPdf.includes("REFUNDED") && refundedPdf.includes("Spring recovery pack"), "the PDF says Refunded");

    // ── The PDF ─────────────────────────────────────────────────────────────
    const v1 = store.receiptView(h, tid, r1!.id)!;
    ok(v1.clientName === "Sample Client" && v1.business.address === "1 Test Street, Testtown", "client and business on the receipt");
    const bytes = await renderReceiptPdf({ ...v1, lines: v1.lines.map((l) => ({ ...l, practitioner: "Therapist One" })) });
    const doc = await PDFDocument.load(bytes);
    ok(doc.getPageCount() === 1 && doc.getTitle() === "Receipt R-000001", "the PDF parses, titled with its number");
    const text = pdfText(bytes);
    for (const want of ["Sample Client", "Hyperbaric oxygen", "Therapist One", "€80.00", "R-000001", "Test Clinic A", "1 Test Street, Testtown", "Card", "10 June 2025"]) {
      ok(text.includes(want), `the PDF shows "${want}"`);
    }
    const file = await files.receiptPdf(h, tid, r1!.id);
    ok(file && file.filename === "R-000001.pdf" && file.bytes.length > 1000, "receiptPdf names the file by its number");

    // ── Zip per year ────────────────────────────────────────────────────────
    const zip2026 = await files.clientReceiptsZip(h, tid, client!.id, "Sample Client", 2026);
    const z = await JSZip.loadAsync(zip2026.bytes);
    const names = Object.keys(z.files).sort();
    ok(zip2026.count === 4 && names.length === 4, `2026 has 4 receipts (got ${names.join(", ")})`);
    ok(!names.includes("R-000001.pdf") && names.includes("R-000002.pdf"), "the 2025 receipt is not in the 2026 zip");
    ok(zip2026.filename === "receipts-sample-client-2026.zip", "zip named for the client and year");
    const zip2025 = await files.clientReceiptsZip(h, tid, client!.id, "Sample Client", 2025);
    ok(zip2025.count === 1, "2025 has 1");
    const zipAll = await files.clientReceiptsZip(h, tid, client!.id, "Sample Client", null);
    ok(zipAll.count === 5, "all years has 5");

    // ── Another business, another member ────────────────────────────────────
    ok(store.receiptView(hb, other, r1!.id) === null, "another business's DB has no such receipt");
    ok((await files.receiptPdf(hb, other, r1!.id)) === null, "so its staff get nothing");
    ok(store.receiptBelongsTo(h, client!.id, r1!.id), "the member reaches their own receipt");
    ok(!store.receiptBelongsTo(h, stranger!.id, r1!.id), "another member does not");

    // ── A removed payment: its receipt stays, marked void ───────────────────
    h.delete(schema.payments).where(eq(schema.payments.id, p2.id)).run();
    const hist3 = store.clientPaymentHistory(h, client!.id);
    const voided = hist3.find((r) => r.key === `payment:${p2.id}`);
    ok(voided && voided.state === "void" && voided.receipt?.number === "R-000002", "the receipt is kept, shown void");
    ok(store.getReceipt(h, r2!.id)!.voidedAt === null, "reading did not write voided_at");
    ok(store.receiptView(h, tid, r2!.id)!.state === "void", "its PDF says void");
    ok(model.dublinDayOf(store.receiptView(h, tid, r2!.id)!.paidAt) === "2026-02-01" && voided!.atMs === at("2026-02-01").getTime(), "a void receipt keeps the payment's date");
    ok(store.clientReceipts(h, client!.id).some((r) => r.receipt.id === r2!.id), "staff still see the void receipt");
    ok(!store.clientReceipts(h, client!.id, null, { member: true }).some((r) => r.receipt.id === r2!.id) && !store.memberMaySee(h, client!.id, r2!.id), "the member never sees a void receipt");
    const voidMail = await (requireLocal("./email") as typeof import("./email")).emailReceipt(tid, r2!.id, { send: async () => ({ ok: true as const, id: "x" }) });
    ok(!voidMail.ok && /void/.test(voidMail.error), "a void receipt is never emailed");
    ok(store.ensureReceipt(h, { kind: "payment", id: p2.id })?.number === "R-000002", "the number is never reused");
    // A cancelled booking (the write path) voids its receipts.
    const { recordBookingCancelled, recordMoney } = requireLocal("../money/record") as typeof import("../money/record");
    const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
    ok(runWithTenant(tid, () => recordBookingCancelled(a3)) === 2, "the booking's two payments are removed");
    ok(store.getReceipt(h, r3!.id)!.voidedAt != null, "cancelling the booking marked its receipt void");
    ok(store.clientPaymentHistory(h, client!.id).find((r) => r.receipt?.id === r3!.id)?.state === "void", "and the history shows it void");
    const next = pay({ amountEur: 25, paymentMethod: "cash", createdAt: at("2026-06-01") });
    ok(store.ensureReceipt(h, { kind: "payment", id: next.id })?.number === "R-000006", "numbers keep counting up");

    // ── Online voucher sale: the PDF for the buyer's email; the setting ─────
    const emailMod = requireLocal("./email") as typeof import("./email");
    const [vo] = h
      .insert(schema.voucherOrders)
      .values({ kind: "amount", valueCents: 7500, buyerName: "Sample Client", buyerEmail: "SAMPLE.client@example.com", recipientName: "A Friend", fromName: "Sample", colourway: "{}", deliverTo: "buyer", status: "paid", stripeAccountId: "acct_test", siteUrl: "https://example.com", createdAt: now, paidAt: now })
      .returning()
      .all();
    ok(emailMod.receiptsAutoEmailOn(tid), "automatic receipts are on by default");
    const att = await emailMod.receiptAttachment(tid, { kind: "voucher_order", id: vo!.id });
    ok(att && att.filename === "R-000007.pdf" && att.mime === "application/pdf" && att.content.length > 1000, "the voucher buyer's email carries the receipt PDF");
    const rVo = store.receiptForSource(h, { kind: "voucher_order", id: vo!.id })!;
    ok(rVo.clientId === client!.id, "matched to the client by email");
    ok(store.clientPaymentHistory(h, client!.id).some((r) => r.receipt?.id === rVo.id), "the online voucher shows in their history");
    h.insert(schema.settings).values({ key: "receipts_auto_email", value: "false" }).run();
    ok(!emailMod.receiptsAutoEmailOn(tid), "switched off");
    const [vo2] = h
      .insert(schema.voucherOrders)
      .values({ kind: "amount", valueCents: 2500, buyerName: "Sample Client", buyerEmail: "sample.client@example.com", recipientName: "A Friend", fromName: "Sample", colourway: "{}", deliverTo: "buyer", status: "paid", stripeAccountId: "acct_test", siteUrl: "https://example.com", createdAt: now, paidAt: now })
      .returning()
      .all();
    ok((await emailMod.receiptAttachment(tid, { kind: "voucher_order", id: vo2!.id })) === null, "with it off, no PDF on the email");
    ok(store.receiptForSource(h, { kind: "voucher_order", id: vo2!.id })?.number === "R-000008", "but the receipt is still issued");
    const sent: Array<{ to: string; files: string[] }> = [];
    const send: import("./email").ReceiptSender = async (_t, o) => {
      sent.push({ to: String(o.to), files: (o.attachments ?? []).map((a) => a.filename) });
      return { ok: true as const, id: "test" };
    };
    // Money recorded through Money recording (lib/money/record.ts), which issues and emails.
    const recorded = async (e: import("../money/record").MoneyEvent, sender: import("./email").ReceiptSender = send) => {
      const r = await runWithTenant(tid, () => recordMoney(e, { send: sender }));
      assert.ok(r.ok);
      return r as Extract<typeof r, { ok: true }>;
    };
    const recStranger = await recorded({ kind: "payment", clientId: stranger!.id, amountEur: 30, method: "cash" });
    ok(recStranger.receipts[0]?.number === "R-000009", "a recorded payment is issued its receipt at once");
    ok((await recStranger.emailing) === 0 && sent.length === 0, "with automatic receipts off, nothing is emailed");

    // ── Automatic emails: a desk payment at once; a booking on completion ───
    h.delete(schema.settings).where(eq(schema.settings.key, "receipts_auto_email")).run();
    const recDesk = await recorded({ kind: "payment", clientId: client!.id, amountEur: 45, method: "card" });
    ok(recDesk.receipts[0]?.number === "R-000010", "issued before anything is sent");
    ok((await recDesk.emailing) === 1 && sent[0]?.to === "sample.client@example.com" && sent[0]?.files.join() === "R-000010.pdf", "a payment not for a booking is emailed at once, with its PDF");
    ok(store.getReceipt(h, recDesk.receipts[0]!.id)!.emailedAt != null, "and marked emailed");
    const a5 = h.insert(schema.appointments).values({ clientId: client!.id, date: "2026-07-01", startTime: "10:00", endTime: "11:00", status: "scheduled", therapyIds: JSON.stringify([hbot!.id]), totalPriceEur: 80 }).returning().all()[0]!.id;
    const recBooking = await recorded({ kind: "booking", clientId: client!.id, appointmentId: a5, payment: { amountEur: 80, method: "card", packageId: null } });
    ok(recBooking.receipts[0]?.number === "R-000011", "a booking's payment is issued its receipt at booking");
    ok((await recBooking.emailing) === 0 && sent.length === 1, "but not emailed at booking");
    const r11 = recBooking.receipts[0]!.id;
    ok(store.clientReceipts(h, client!.id).some((r) => r.receipt.id === r11), "staff see the booking's receipt at once");
    ok(!store.memberMaySee(h, client!.id, r11) && !store.clientReceipts(h, client!.id, null, { member: true }).some((r) => r.receipt.id === r11), "the member does not, before the appointment is completed");
    h.update(schema.appointments).set({ status: "completed" }).where(eq(schema.appointments.id, a5)).run();
    ok(store.memberMaySee(h, client!.id, r11), "the member sees it once the appointment is completed");
    ok((await emailMod.receiptsForCompletedAppointment(tid, a5, { send })) === 1 && sent[1]?.files.join() === "R-000011.pdf", "it is emailed when the appointment is completed");
    ok((await emailMod.receiptsForCompletedAppointment(tid, a5, { send })) === 0 && sent.length === 2, "completing again sends nothing more");
    const manual = await emailMod.emailReceipt(tid, r11, { send });
    ok(manual.ok && sent.length === 3, "staff can still email it by hand");

    // Claimed before sending: two completions at once send one email.
    const a6 = h.insert(schema.appointments).values({ clientId: client!.id, date: "2026-07-03", startTime: "10:00", endTime: "11:00", status: "completed", therapyIds: JSON.stringify([hbot!.id]), totalPriceEur: 80 }).returning().all()[0]!.id;
    await recorded({ kind: "booking", clientId: client!.id, appointmentId: a6, payment: { amountEur: 80, method: "cash", packageId: null } });
    const both = await Promise.all([emailMod.receiptsForCompletedAppointment(tid, a6, { send }), emailMod.receiptsForCompletedAppointment(tid, a6, { send })]);
    ok(both[0] + both[1] === 1 && sent.length === 4, "two completions at once send one email");
    // A failed send is released, so a later automatic send tries again.
    const failing: import("./email").ReceiptSender = async () => ({ ok: false as const, error: "mailbox down" });
    const recFail = await recorded({ kind: "payment", clientId: client!.id, amountEur: 15, method: "cash" }, failing);
    ok((await recFail.emailing) === 0 && store.getReceipt(h, recFail.receipts[0]!.id)!.emailedAt === null, "a failed send leaves it unclaimed");
    ok((await emailMod.emailReceiptsAutomatically(tid, recFail.receipts, send)) === 1 && store.getReceipt(h, recFail.receipts[0]!.id)!.emailedAt != null, "and the next try sends it, same receipt");

    // A package paid partly by voucher gets the same note as a booking.
    const [pkgV] = h.insert(schema.packages).values({ clientId: client!.id, therapyId: hbot!.id, packageName: "HBOT 5 pack", totalSessions: 5, pricePaidEur: 80, purchaseDate: "2026-07-04", expiryDate: "2027-07-04" }).returning().all();
    pay({ packageId: pkgV!.id, amountEur: 20, paymentMethod: "voucher" });
    const pkgCard = pay({ packageId: pkgV!.id, amountEur: 60, paymentMethod: "card" });
    const rPkg = store.ensureReceipt(h, { kind: "payment", id: pkgCard.id })!;
    ok(store.receiptView(h, tid, rPkg.id)!.notes.some((n) => n.startsWith("€20.00 of this package was paid with a gift voucher")), "a package part paid by voucher is noted");

    // An online voucher whose gift voucher was cancelled: Cancelled, as money received counts it.
    const [cancelledGv] = h
      .insert(schema.giftVouchers)
      .values({ code: "TC-2026-ONLN", purchaserName: "Sample Client", valueEur: 75, balanceEur: 75, purchaseDate: "2026-05-01", expiryDate: "2031-05-01", source: "online", voucherOrderId: vo!.id, cancelledAt: Date.now() })
      .returning()
      .all();
    h.update(schema.voucherOrders).set({ giftVoucherId: cancelledGv!.id }).where(eq(schema.voucherOrders.id, vo!.id)).run();
    const vCancelled = store.receiptView(h, tid, rVo.id)!;
    ok(vCancelled.state === "cancelled" && vCancelled.netCents === 0, "the online voucher's receipt says Cancelled");
    ok(store.clientPaymentHistory(h, client!.id).find((r) => r.key === `voucher_order:${vo!.id}`)?.state === "cancelled", "and so does the history");
    ok(vCancelled.lines[0]!.detail?.includes("Voucher ending ONLN") && !vCancelled.lines[0]!.detail?.includes("TC-2026-ONLN"), "only the code's last 4 characters are printed");

    // ── Desk voucher sale paid by card: the method is on the receipt ────────
    const [deskCard] = h
      .insert(schema.giftVouchers)
      .values({ code: "TC-2026-CARD", purchaserName: "Sample Client", purchaserClientId: client!.id, valueEur: 40, balanceEur: 40, purchaseDate: "2026-07-02", expiryDate: "2031-07-02", paymentMethod: "card" })
      .returning()
      .all();
    const rCard = store.ensureReceipt(h, { kind: "gift_voucher", id: deskCard!.id })!;
    ok(store.receiptView(h, tid, rCard.id)!.method === "Card", "the desk sale's payment method is printed");
    ok(store.receiptView(h, tid, rDesk!.id)!.method === "Paid at the desk", "an older desk sale with none says Paid at the desk");

    // ── Backfill: everything paid before receipts existed, in date order ────
    const { TENANT_MIGRATIONS } = requireLocal("../db/migrations") as typeof import("../db/migrations");
    ok(TENANT_MIGRATIONS.some((m) => m.id === "0013-receipts-backfill"), "the backfill is a tenant migration");
    const { backfillReceipts } = requireLocal("./backfill") as typeof import("./backfill");
    const third = scratchTenant("receipts-test-c", "Test Clinic C");
    const hc = getTenantDbById(third);
    const Database = requireLocal("better-sqlite3") as typeof import("better-sqlite3");
    const raw = new Database(path.join(process.cwd(), "data", "tenants", "receipts-test-c", "receipts-test-c.db"));
    try {
      ok((raw.prepare("SELECT count(*) AS n FROM schema_migrations WHERE id = '0013-receipts-backfill'").get() as { n: number }).n === 1, "it ran once when the business's DB was opened");
      const [cc] = hc.insert(schema.clients).values({ firstName: "Backfill", lastName: "Client", phone: "0000000002", email: "backfill@example.com" }).returning().all();
      const cPay = (amountEur: number, paymentMethod: "cash" | "card" | "voucher", iso: string, notes: string | null = null) =>
        hc.insert(schema.payments).values({ clientId: cc!.id, amountEur, paymentMethod, notes, createdAt: at(iso) }).returning().all()[0]!;
      const cash2024 = cPay(30, "cash", "2024-05-01");
      const card2023 = cPay(60, "card", "2023-01-01");
      cPay(20, "voucher", "2023-06-01");
      const ms = (iso: string) => at(iso).getTime();
      const [o] = hc.insert(schema.offers).values({ title: "Pack", priceCents: 9000, itemsJson: "[]", useByDate: "2025-12-31", createdAt: ms("2023-12-01"), updatedAt: ms("2023-12-01") }).returning().all();
      const oPay = cPay(90, "card", "2024-01-01", "Online: Pack (Stripe pi_x)");
      const [paidOrder] = hc.insert(schema.offerOrders).values({ offerId: o!.id, stripeAccountId: "acct_c", amountCents: 9000, currency: "eur", status: "paid", clientId: cc!.id, createdAt: ms("2024-01-01"), paidAt: ms("2024-01-01"), paymentId: oPay.id }).returning().all();
      const [refundedOrder] = hc.insert(schema.offerOrders).values({ offerId: o!.id, stripeAccountId: "acct_c", amountCents: 9000, currency: "eur", status: "refunded", refundedCents: 9000, clientId: cc!.id, createdAt: ms("2024-02-01"), paidAt: ms("2024-02-01") }).returning().all();
      const [gv] = hc.insert(schema.giftVouchers).values({ code: "TC-2023-GV", purchaserName: "Backfill Client", purchaserClientId: cc!.id, valueEur: 50, balanceEur: 50, purchaseDate: "2023-09-01", expiryDate: "2028-09-01", createdAt: at("2023-09-01"), cancelledAt: ms("2023-10-01") }).returning().all();
      const [vOrder] = hc.insert(schema.voucherOrders).values({ kind: "amount", valueCents: 4000, buyerName: "Backfill Client", buyerEmail: "Backfill@example.com", recipientName: "A Friend", fromName: "B", colourway: "{}", deliverTo: "buyer", status: "paid", stripeAccountId: "acct_c", siteUrl: "https://example.com", createdAt: ms("2024-03-01"), paidAt: ms("2024-03-01") }).returning().all();
      ok(backfillReceipts(raw, ms("2026-11-30")) === 6, "six rows numbered (the voucher payment and the order's own payment are not)");
      const numberOf = (s: import("./model").ReceiptSource) => store.receiptForSource(hc, s)?.number;
      ok(numberOf({ kind: "payment", id: card2023.id }) === "R-000001", "oldest first: the 2023 card payment");
      ok(numberOf({ kind: "gift_voucher", id: gv!.id }) === "R-000002", "then the desk voucher (cancelled, still numbered)");
      ok(numberOf({ kind: "offer_order", id: paidOrder!.id }) === "R-000003", "then the online order");
      ok(numberOf({ kind: "offer_order", id: refundedOrder!.id }) === "R-000004", "then the refunded order");
      ok(numberOf({ kind: "voucher_order", id: vOrder!.id }) === "R-000005", "then the online voucher");
      ok(numberOf({ kind: "payment", id: cash2024.id }) === "R-000006", "then the 2024 cash payment");
      ok(numberOf({ kind: "payment", id: oPay.id }) === undefined, "an order's own payment row gets none");
      ok(store.receiptForSource(hc, { kind: "voucher_order", id: vOrder!.id })?.clientId === cc!.id, "the online voucher is matched by email");
      ok(backfillReceipts(raw) === 0, "a second run issues nothing");
      const { healReceipts } = requireLocal("./backfill") as typeof import("./backfill");
      const missed = cPay(25, "cash", "2024-06-01");
      ok(healReceipts(raw) === 1 && numberOf({ kind: "payment", id: missed.id }) === "R-000007", "the check on open heals a payment left without a receipt");
      ok(store.receiptForSource(hc, { kind: "payment", id: missed.id })?.paidAt === at("2024-06-01").getTime(), "backfilled receipts keep the payment date");
      ok(store.receiptView(hc, third, store.receiptForSource(hc, { kind: "offer_order", id: refundedOrder!.id })!.id)!.state === "refunded", "the refunded order's receipt says Refunded");

      // ── Business-wide ledger, summary, CSV export & issueBusinessReceipt ──
      const unissuedDesk = cPay(45, "card", "2024-07-01", "Extra session");
      const ledgerBefore = store.businessPaymentHistory(hc);
      ok(ledgerBefore.length === 9, `business ledger lists all 9 non-order-shadow rows (got ${ledgerBefore.length})`);
      ok(ledgerBefore[0]!.key === `payment:${unissuedDesk.id}`, "newest row first");
      ok(ledgerBefore[0]!.clientName === "Backfill Client" && ledgerBefore[0]!.clientId === cc!.id, "includes client identity");
      ok(ledgerBefore[0]!.issuable === true && ledgerBefore[0]!.receipt === null, "read-only ledger does not auto-issue");
      const voucherRedemption = ledgerBefore.find((r) => !r.isRevenue);
      ok(voucherRedemption != null && voucherRedemption.issuable === false, "voucher redemption flagged non-revenue");

      const sumBefore = model.ledgerSummary(ledgerBefore);
      // Revenue kept: card2023 (60) + paidOrder (90) + vOrder (40) + cash2024 (30) + missed (25) + unissuedDesk (45) = 290 EUR (29000 cents).
      // Refunded: refundedOrder (9000). Cancelled desk gv (5000) and voucher redemption (2000) excluded from gross/net.
      ok(sumBefore.netCents === 29000, `net collected excludes voucher redemptions, cancelled and refunded (got ${sumBefore.netCents})`);
      ok(sumBefore.refundedCents === 9000, `refunded cents tracked (got ${sumBefore.refundedCents})`);
      ok(sumBefore.issuedCount === 7 && sumBefore.unissuedCount === 1, `7 issued, 1 unissued (got ${sumBefore.issuedCount}/${sumBefore.unissuedCount})`);

      const issued = store.issueBusinessReceipt(hc, `payment:${unissuedDesk.id}`);
      ok(issued.ok && issued.number === "R-000008", "issueBusinessReceipt numbers eligible ledger row");
      const ledgerAfter = store.businessPaymentHistory(hc);
      ok(model.ledgerSummary(ledgerAfter).issuedCount === 8 && model.ledgerSummary(ledgerAfter).unissuedCount === 0, "summary reflects issued receipt");

      const csv = model.ledgerCsv([
        {
          date: "2 Dec 2026",
          receiptNumber: "R-000008",
          clientName: "=SUM(A1:A2)",
          clientEmail: "backfill@example.com",
          what: 'Package: "Winter, Reset"',
          method: "Card",
          amountCents: 4500,
          refundedCents: 0,
          state: "paid",
          stateLabel: "Paid",
          emailedDate: null,
        },
      ]);
      ok(csv.includes("'=SUM(A1:A2)"), "CSV neutralizes spreadsheet formula injection");
      ok(csv.includes('"Package: ""Winter, Reset"""'), "CSV escapes commas and quotes properly");
    } finally {
      raw.close();
    }

    console.log(`receipts.test.ts: all ${passed} assertions passed`);
  } finally {
    for (const t of made) {
      controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
      fs.rmSync(t.dir, { recursive: true, force: true });
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
