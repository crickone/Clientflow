import "server-only";

import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { isRevenueMethod } from "@/lib/dashboard/metrics/finance";
import {
  appointments,
  clients,
  giftVouchers,
  offerOrders,
  offers,
  packages,
  payments,
  receipts,
  therapies,
  voucherOrders,
  type Receipt,
} from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { DEFAULT_REGION, regionalDateIso } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { parseItems } from "@/lib/offers/model";
import { describeRedemption } from "@/lib/payments/redemption";
import { voucherTitle } from "@/lib/vouchers/model";
import {
  dublinDayOf,
  dublinYearOf,
  formatCents,
  formatReceiptNumber,
  methodLabel,
  netCents,
  refundState,
  sourceKey,
  voucherEnding,
  type ReceiptLine,
  type ReceiptSource,
  type ReceiptState,
  type ReceiptView,
} from "./model";

/**
 * Receipts for one business. Every function takes the business's own DB
 * (`h`), so a receipt id from one business never reads another's: staff
 * routes pass the request's tenant DB, the member app the member's own.
 *
 * A receipt is issued (gets its number) on the write paths only: when the
 * money is recorded (lib/money/record.ts, which decides which sources get
 * one), when staff press Issue receipt, and once at boot for older rows
 * (backfill.ts). Listing and reading never write. One receipt per source
 * row, however often it is asked for.
 */

const SOURCE_COLUMN = {
  payment: receipts.paymentId,
  offer_order: receipts.offerOrderId,
  voucher_order: receipts.voucherOrderId,
  gift_voucher: receipts.giftVoucherId,
} as const;

/** The payment ids that belong to an online offer order (shown as the order, not as a payment). */
function orderPaymentIds(h: TenantDb, clientId?: number): Set<number> {
  const rows = h
    .select({ id: offerOrders.paymentId })
    .from(offerOrders)
    .where(clientId != null ? and(isNotNull(offerOrders.paymentId), eq(offerOrders.clientId, clientId)) : isNotNull(offerOrders.paymentId))
    .all();
  return new Set(rows.map((r) => r.id!).filter((n) => n != null));
}

/** An "Online: ..." payment is an offer order's own payment (orders paid before the link was kept). */
function isOrderPayment(p: { id: number; notes: string | null }, linked: Set<number>): boolean {
  return linked.has(p.id) || (p.notes ?? "").startsWith("Online:");
}

/** What a source would be issued for, or null when it gets no receipt (not money received, or gone). */
function issueFacts(h: TenantDb, source: ReceiptSource): { clientId: number | null; totalCents: number; paidAt: number } | null {
  switch (source.kind) {
    case "payment": {
      const p = h.select().from(payments).where(eq(payments.id, source.id)).get();
      if (!p || !isRevenueMethod(p.paymentMethod) || p.amountEur <= 0) return null;
      // An online order is one receipt, the order's (Money recording issues it): never a second for its payment row.
      if (isOrderPayment(p, orderPaymentIds(h, p.clientId))) return null;
      return { clientId: p.clientId, totalCents: Math.round(p.amountEur * 100), paidAt: p.createdAt.getTime() };
    }
    case "offer_order": {
      const o = h.select().from(offerOrders).where(eq(offerOrders.id, source.id)).get();
      if (!o || o.status !== "paid") return null;
      return { clientId: o.clientId ?? null, totalCents: o.amountCents, paidAt: o.paidAt ?? o.createdAt };
    }
    case "voucher_order": {
      const o = h.select().from(voucherOrders).where(eq(voucherOrders.id, source.id)).get();
      if (!o || o.status !== "paid") return null;
      const email = (o.buyerEmail ?? "").trim().toLowerCase();
      const buyer = email ? h.select({ id: clients.id }).from(clients).where(sql`lower(${clients.email}) = ${email}`).all() : [];
      return { clientId: buyer.length === 1 ? buyer[0]!.id : null, totalCents: o.valueCents, paidAt: o.paidAt ?? o.createdAt };
    }
    case "gift_voucher": {
      const v = h.select().from(giftVouchers).where(eq(giftVouchers.id, source.id)).get();
      if (!v || v.source !== "staff" || v.cancelledAt != null || v.valueEur <= 0) return null;
      return { clientId: v.purchaserClientId ?? null, totalCents: Math.round(v.valueEur * 100), paidAt: v.createdAt.getTime() };
    }
  }
}

/** The receipt already issued for a source, or null. */
export function receiptForSource(h: TenantDb, source: ReceiptSource): Receipt | null {
  return h.select().from(receipts).where(eq(SOURCE_COLUMN[source.kind], source.id)).get() ?? null;
}

export function getReceipt(h: TenantDb, id: number): Receipt | null {
  return h.select().from(receipts).where(eq(receipts.id, id)).get() ?? null;
}

export function receiptByNumber(h: TenantDb, number: string): Receipt | null {
  return h.select().from(receipts).where(eq(receipts.number, number.trim().toUpperCase())).get() ?? null;
}

export function sourceOf(r: Receipt): ReceiptSource {
  if (r.paymentId != null) return { kind: "payment", id: r.paymentId };
  if (r.offerOrderId != null) return { kind: "offer_order", id: r.offerOrderId };
  if (r.voucherOrderId != null) return { kind: "voucher_order", id: r.voucherOrderId };
  return { kind: "gift_voucher", id: r.giftVoucherId! };
}

/**
 * The source's receipt, issued now if it has none. Null when the source gets
 * no receipt (a voucher or package used to pay, a refunded order, a missing row).
 * Safe to call again and again: the same source always gives the same receipt.
 */
export function ensureReceipt(h: TenantDb, source: ReceiptSource, opts: { clientId?: number | null; now?: number } = {}): Receipt | null {
  const existing = receiptForSource(h, source);
  if (existing) return existing;
  const facts = issueFacts(h, source);
  if (!facts) return null;
  const now = opts.now ?? Date.now();
  return h.transaction((tx) => {
    const again = tx.select().from(receipts).where(eq(SOURCE_COLUMN[source.kind], source.id)).get();
    if (again) return again;
    const col =
      source.kind === "payment"
        ? { paymentId: source.id }
        : source.kind === "offer_order"
          ? { offerOrderId: source.id }
          : source.kind === "voucher_order"
            ? { voucherOrderId: source.id }
            : { giftVoucherId: source.id };
    const [row] = tx
      .insert(receipts)
      .values({
        number: `pending-${sourceKey(source)}-${now}`,
        ...col,
        clientId: facts.clientId ?? opts.clientId ?? null,
        issuedAt: now,
        totalCents: facts.totalCents,
        paidAt: facts.paidAt,
      })
      .returning()
      .all();
    const number = formatReceiptNumber(row!.id);
    tx.update(receipts).set({ number }).where(eq(receipts.id, row!.id)).run();
    return { ...row!, number };
  });
}

// ─── Payment history ─────────────────────────────────────────────────────────

export interface HistoryRow {
  key: string;
  atMs: number;
  what: string;
  method: string;
  amountCents: number;
  refundedCents: number;
  state: ReceiptState;
  receipt: { id: number; number: string } | null;
  /** Why there is no receipt, for a row that has none. */
  noReceipt: string | null;
  /** A row that should have a receipt and has none: staff can issue it. */
  issuable: boolean;
  /** A payment taken with a booking whose appointment is not completed yet (members don't see it until it is). */
  bookingPending: boolean;
  source: ReceiptSource | null;
}

function therapyNames(h: TenantDb): Map<number, string> {
  return new Map(h.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]));
}

function parseIds(json: string | null | undefined): number[] {
  try {
    const raw = JSON.parse(json ?? "[]");
    return Array.isArray(raw) ? raw.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

/** One line of words for a payment: the treatment(s), the package, or the note. */
function paymentWhat(
  h: TenantDb,
  p: { appointmentId: number | null; packageId: number | null; notes: string | null },
  names: Map<number, string>,
): string {
  if (p.packageId != null) {
    const pkg = h.select({ name: packages.packageName }).from(packages).where(eq(packages.id, p.packageId)).get();
    if (pkg) return `Package: ${pkg.name}`;
  }
  if (p.appointmentId != null) {
    const a = h.select({ therapyIds: appointments.therapyIds }).from(appointments).where(eq(appointments.id, p.appointmentId)).get();
    const list = a ? parseIds(a.therapyIds).map((id) => names.get(id)).filter(Boolean) : [];
    if (list.length) return list.join(", ");
  }
  return p.notes?.trim() || "Payment";
}

function clientEmail(h: TenantDb, clientId: number): string | null {
  const c = h.select({ email: clients.email }).from(clients).where(eq(clients.id, clientId)).get();
  const e = (c?.email ?? "").trim().toLowerCase();
  return e || null;
}

/**
 * Every payment, online order and voucher sale for one client, newest first,
 * with its receipt. Read only: receipts are issued when the money is recorded
 * (and once at boot for older rows, backfill.ts), never here. Vouchers and
 * packages used to pay are listed with no receipt: that money was received
 * when the voucher or package was sold.
 */
export function clientPaymentHistory(h: TenantDb, clientId: number): HistoryRow[] {
  const names = therapyNames(h);
  type Item = Omit<HistoryRow, "receipt" | "issuable" | "bookingPending"> & { eligible: boolean; bookingPending?: boolean };
  const items: Item[] = [];

  const linked = orderPaymentIds(h, clientId);
  const apptStatus = new Map(
    h.select({ id: appointments.id, status: appointments.status }).from(appointments).where(eq(appointments.clientId, clientId)).all().map((a) => [a.id, a.status]),
  );
  for (const p of h.select().from(payments).where(eq(payments.clientId, clientId)).all()) {
    if (isOrderPayment(p, linked)) continue;
    const revenue = isRevenueMethod(p.paymentMethod);
    const cents = Math.round(p.amountEur * 100);
    if (!revenue && cents <= 0) continue;
    const redemption = revenue ? null : describeRedemption(h, p);
    items.push({
      key: `payment:${p.id}`,
      atMs: p.createdAt.getTime(),
      what: redemption?.detail ? redemption.detail : paymentWhat(h, p, names),
      method: redemption ? redemption.method : methodLabel(p.paymentMethod),
      amountCents: cents,
      refundedCents: 0,
      state: "paid",
      bookingPending: p.appointmentId != null && apptStatus.get(p.appointmentId) !== "completed",
      source: { kind: "payment", id: p.id },
      eligible: revenue && cents > 0,
      noReceipt: revenue
        ? cents > 0
          ? null
          : "Nothing paid"
        : p.paymentMethod === "voucher"
          ? "Paid with a gift voucher. The receipt is the voucher sale."
          : "Paid from a prepaid package. The receipt is the package sale.",
    });
  }

  const orders = h
    .select({ o: offerOrders, title: offers.title })
    .from(offerOrders)
    .leftJoin(offers, eq(offers.id, offerOrders.offerId))
    .where(and(eq(offerOrders.clientId, clientId), inArray(offerOrders.status, ["paid", "refunded"])))
    .all();
  for (const { o, title } of orders) {
    const state = refundState(o.amountCents, o.refundedCents, o.status === "refunded");
    items.push({
      key: `offer_order:${o.id}`,
      atMs: o.paidAt ?? o.createdAt,
      what: `Online: ${title ?? "offer"}`,
      method: methodLabel("online_card"),
      amountCents: o.amountCents,
      refundedCents: o.status === "refunded" ? o.refundedCents || o.amountCents : o.refundedCents,
      state,
      source: { kind: "offer_order", id: o.id },
      eligible: o.status === "paid",
      noReceipt: o.status === "refunded" ? "Refunded before a receipt was issued" : null,
    });
  }

  for (const v of h
    .select()
    .from(giftVouchers)
    .where(and(eq(giftVouchers.purchaserClientId, clientId), eq(giftVouchers.source, "staff")))
    .all()) {
    items.push({
      key: `gift_voucher:${v.id}`,
      atMs: v.createdAt.getTime(),
      what: `Gift voucher ${voucherTitle({ kind: v.kind, valueEur: v.valueEur, therapyName: names.get(v.therapyId ?? -1) ?? null })}${v.recipientName ? ` for ${v.recipientName}` : ""}`,
      method: methodLabel(v.paymentMethod || "desk"),
      amountCents: Math.round(v.valueEur * 100),
      refundedCents: 0,
      state: v.cancelledAt != null ? "cancelled" : "paid",
      source: { kind: "gift_voucher", id: v.id },
      eligible: v.cancelledAt == null && v.valueEur > 0,
      noReceipt: v.cancelledAt != null ? "Cancelled before a receipt was issued" : null,
    });
  }

  const email = clientEmail(h, clientId);
  if (email) {
    for (const { o, cancelledAt } of h
      .select({ o: voucherOrders, cancelledAt: giftVouchers.cancelledAt })
      .from(voucherOrders)
      .leftJoin(giftVouchers, eq(giftVouchers.id, voucherOrders.giftVoucherId))
      .where(and(sql`lower(${voucherOrders.buyerEmail}) = ${email}`, inArray(voucherOrders.status, ["paid", "refunded"])))
      .all()) {
      const refunded = o.status === "refunded";
      items.push({
        key: `voucher_order:${o.id}`,
        atMs: o.paidAt ?? o.createdAt,
        what: `Gift voucher ${voucherTitle({ kind: o.kind, valueEur: o.valueCents / 100, therapyName: names.get(o.therapyId ?? -1) ?? null })} for ${o.recipientName} (online)`,
        method: methodLabel("online_card"),
        amountCents: o.valueCents,
        refundedCents: refunded ? o.valueCents : 0,
        // As in lib/money/received.ts: a cancelled voucher on a paid order is not money kept.
        state: refunded ? "refunded" : cancelledAt != null ? "cancelled" : "paid",
        source: { kind: "voucher_order", id: o.id },
        eligible: !refunded,
        noReceipt: refunded ? "Refunded before a receipt was issued" : null,
      });
    }
  }

  // Receipts for payments since removed (a cancelled booking): still listed, void.
  const live = new Set(items.map((i) => i.key));
  const orphans = h.select().from(receipts).where(and(eq(receipts.clientId, clientId), isNotNull(receipts.paymentId))).all();
  for (const r of orphans) {
    if (live.has(`payment:${r.paymentId}`)) continue;
    if (h.select({ id: payments.id }).from(payments).where(eq(payments.id, r.paymentId!)).get()) continue;
    items.push({
      key: `payment:${r.paymentId}`,
      atMs: r.paidAt ?? r.issuedAt,
      what: "Payment removed",
      method: "",
      amountCents: r.totalCents,
      refundedCents: 0,
      state: "void",
      source: { kind: "payment", id: r.paymentId! },
      eligible: false,
      noReceipt: null,
    });
  }

  const out: HistoryRow[] = [];
  for (const item of [...items].sort((a, b) => a.atMs - b.atMs || a.key.localeCompare(b.key))) {
    const r = item.source ? receiptForSource(h, item.source) : null;
    const { eligible, ...row } = item;
    out.push({
      ...row,
      state: r?.voidedAt != null ? "void" : row.state,
      receipt: r ? { id: r.id, number: r.number } : null,
      noReceipt: r ? null : row.noReceipt ?? (eligible ? "No receipt issued" : null),
      issuable: !r && eligible,
      bookingPending: row.bookingPending ?? false,
    });
  }
  return out.reverse();
}

type WithReceipt = HistoryRow & { receipt: { id: number; number: string } };

/**
 * The client's receipts, newest first, for one Irish calendar year or all.
 * Read only. `member` is what the member app shows: no void receipts, and a
 * booking's receipt only once its appointment is completed.
 */
export function clientReceipts(h: TenantDb, clientId: number, year: number | null = null, opts: { member?: boolean } = {}): WithReceipt[] {
  return clientPaymentHistory(h, clientId)
    .filter((r): r is WithReceipt => r.receipt != null)
    .filter((r) => !opts.member || (r.state !== "void" && !r.bookingPending))
    .filter((r) => year == null || dublinYearOf(r.atMs) === year);
}

/** True when the receipt is one of this client's own (staff checks, Adonis). */
export function receiptBelongsTo(h: TenantDb, clientId: number, receiptId: number): boolean {
  return clientPaymentHistory(h, clientId).some((r) => r.receipt?.id === receiptId);
}

/**
 * Staff "Issue receipt" for one history row (by its key, e.g. "payment:12")
 * that should have a receipt and has none. Only a row in this client's own
 * history, in this business's DB, can be issued.
 */
export function issueClientReceipt(h: TenantDb, clientId: number, key: string): { ok: true; id: number; number: string } | { ok: false; error: string } {
  const row = clientPaymentHistory(h, clientId).find((r) => r.key === key);
  if (!row || !row.source) return { ok: false, error: "That payment was not found for this client." };
  if (row.receipt) return { ok: true, id: row.receipt.id, number: row.receipt.number };
  if (!row.issuable) return { ok: false, error: row.noReceipt ?? "This payment does not get a receipt." };
  const r = ensureReceipt(h, row.source, { clientId });
  return r ? { ok: true, id: r.id, number: r.number } : { ok: false, error: "This payment does not get a receipt." };
}

export interface BusinessPaymentRow extends HistoryRow {
  clientId: number | null;
  clientName: string;
  clientEmail: string | null;
  /** True for cash/card/transfer/online/voucher sales; false for voucher/package redemptions. */
  isRevenue: boolean;
  emailedAt: number | null;
}

/**
 * Every payment, online order, gift voucher sale and voided receipt across the
 * entire business, newest first. Read-only: never issues receipts on read.
 */
export function businessPaymentHistory(h: TenantDb): BusinessPaymentRow[] {
  const names = therapyNames(h);
  const allClients = h
    .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName, email: clients.email })
    .from(clients)
    .all();
  const clientById = new Map(allClients.map((c) => [c.id, c]));
  const clientByEmail = new Map<string, { id: number; firstName: string; lastName: string; email: string | null } | "ambiguous">();
  for (const c of allClients) {
    const e = (c.email ?? "").trim().toLowerCase();
    if (!e) continue;
    clientByEmail.set(e, clientByEmail.has(e) ? "ambiguous" : c);
  }
  const pkgNameById = new Map(h.select({ id: packages.id, name: packages.packageName }).from(packages).all().map((p) => [p.id, p.name]));
  const apptById = new Map(
    h
      .select({ id: appointments.id, status: appointments.status, therapyIds: appointments.therapyIds })
      .from(appointments)
      .all()
      .map((a) => [a.id, a]),
  );

  const receiptByKey = new Map<string, Receipt>();
  const allReceipts = h.select().from(receipts).all();
  for (const r of allReceipts) {
    receiptByKey.set(sourceKey(sourceOf(r)), r);
  }

  type Item = Omit<BusinessPaymentRow, "receipt" | "issuable" | "bookingPending" | "emailedAt"> & {
    eligible: boolean;
    bookingPending?: boolean;
  };
  const items: Item[] = [];

  const linked = orderPaymentIds(h);
  const allPayments = h.select().from(payments).all();
  const livePaymentIds = new Set(allPayments.map((p) => p.id));

  for (const p of allPayments) {
    if (isOrderPayment(p, linked)) continue;
    const revenue = isRevenueMethod(p.paymentMethod);
    const cents = Math.round(p.amountEur * 100);
    if (!revenue && cents <= 0) continue;
    const redemption = revenue ? null : describeRedemption(h, p);
    const c = clientById.get(p.clientId);
    const appt = p.appointmentId != null ? apptById.get(p.appointmentId) : undefined;
    let what: string;
    if (redemption?.detail) {
      what = redemption.detail;
    } else if (p.packageId != null && pkgNameById.has(p.packageId)) {
      what = `Package: ${pkgNameById.get(p.packageId)!}`;
    } else if (appt) {
      const list = parseIds(appt.therapyIds).map((id) => names.get(id)).filter(Boolean);
      what = list.length ? list.join(", ") : p.notes?.trim() || "Payment";
    } else {
      what = p.notes?.trim() || "Payment";
    }
    items.push({
      key: `payment:${p.id}`,
      atMs: p.createdAt.getTime(),
      clientId: c ? c.id : p.clientId,
      clientName: fullName(c) || "Client",
      clientEmail: c?.email?.trim() || null,
      what,
      method: redemption ? redemption.method : methodLabel(p.paymentMethod),
      amountCents: cents,
      refundedCents: 0,
      state: "paid",
      isRevenue: revenue,
      bookingPending: p.appointmentId != null && appt?.status !== "completed",
      source: { kind: "payment", id: p.id },
      eligible: revenue && cents > 0,
      noReceipt: revenue
        ? cents > 0
          ? null
          : "Nothing paid"
        : p.paymentMethod === "voucher"
          ? "Paid with a gift voucher. The receipt is the voucher sale."
          : "Paid from a prepaid package. The receipt is the package sale.",
    });
  }

  const orders = h
    .select({ o: offerOrders, title: offers.title })
    .from(offerOrders)
    .leftJoin(offers, eq(offers.id, offerOrders.offerId))
    .where(inArray(offerOrders.status, ["paid", "refunded"]))
    .all();
  for (const { o, title } of orders) {
    const c = o.clientId != null ? clientById.get(o.clientId) : undefined;
    const state = refundState(o.amountCents, o.refundedCents, o.status === "refunded");
    items.push({
      key: `offer_order:${o.id}`,
      atMs: o.paidAt ?? o.createdAt,
      clientId: c?.id ?? null,
      clientName: fullName(c) || o.name?.trim() || o.email?.trim() || "Online buyer",
      clientEmail: c?.email?.trim() || o.email?.trim() || null,
      what: `Online: ${title ?? "offer"}`,
      method: methodLabel("online_card"),
      amountCents: o.amountCents,
      refundedCents: o.status === "refunded" ? o.refundedCents || o.amountCents : o.refundedCents,
      state,
      isRevenue: true,
      source: { kind: "offer_order", id: o.id },
      eligible: o.status === "paid",
      noReceipt: o.status === "refunded" ? "Refunded before a receipt was issued" : null,
    });
  }

  for (const v of h.select().from(giftVouchers).where(eq(giftVouchers.source, "staff")).all()) {
    const c = v.purchaserClientId != null ? clientById.get(v.purchaserClientId) : undefined;
    items.push({
      key: `gift_voucher:${v.id}`,
      atMs: v.createdAt.getTime(),
      clientId: c?.id ?? null,
      clientName: fullName(c) || v.purchaserName?.trim() || "Desk buyer",
      clientEmail: c?.email?.trim() || v.purchaserEmail?.trim() || null,
      what: `Gift voucher ${voucherTitle({ kind: v.kind, valueEur: v.valueEur, therapyName: names.get(v.therapyId ?? -1) ?? null })}${v.recipientName ? ` for ${v.recipientName}` : ""}`,
      method: methodLabel(v.paymentMethod || "desk"),
      amountCents: Math.round(v.valueEur * 100),
      refundedCents: 0,
      state: v.cancelledAt != null ? "cancelled" : "paid",
      isRevenue: true,
      source: { kind: "gift_voucher", id: v.id },
      eligible: v.cancelledAt == null && v.valueEur > 0,
      noReceipt: v.cancelledAt != null ? "Cancelled before a receipt was issued" : null,
    });
  }

  for (const { o, cancelledAt } of h
    .select({ o: voucherOrders, cancelledAt: giftVouchers.cancelledAt })
    .from(voucherOrders)
    .leftJoin(giftVouchers, eq(giftVouchers.id, voucherOrders.giftVoucherId))
    .where(inArray(voucherOrders.status, ["paid", "refunded"]))
    .all()) {
    const emailKey = (o.buyerEmail ?? "").trim().toLowerCase();
    const matched = emailKey ? clientByEmail.get(emailKey) : undefined;
    const c = matched && matched !== "ambiguous" ? matched : undefined;
    const refunded = o.status === "refunded";
    items.push({
      key: `voucher_order:${o.id}`,
      atMs: o.paidAt ?? o.createdAt,
      clientId: c?.id ?? null,
      clientName: fullName(c) || o.buyerName?.trim() || o.buyerEmail?.trim() || "Online buyer",
      clientEmail: c?.email?.trim() || o.buyerEmail?.trim() || null,
      what: `Gift voucher ${voucherTitle({ kind: o.kind, valueEur: o.valueCents / 100, therapyName: names.get(o.therapyId ?? -1) ?? null })} for ${o.recipientName} (online)`,
      method: methodLabel("online_card"),
      amountCents: o.valueCents,
      refundedCents: refunded ? o.valueCents : 0,
      state: refunded ? "refunded" : cancelledAt != null ? "cancelled" : "paid",
      isRevenue: true,
      source: { kind: "voucher_order", id: o.id },
      eligible: !refunded,
      noReceipt: refunded ? "Refunded before a receipt was issued" : null,
    });
  }

  // Receipts whose payment row was deleted (cancelled booking or deleted client): keep visible as void.
  const liveKeys = new Set(items.map((i) => i.key));
  for (const r of allReceipts) {
    if (r.paymentId == null) continue;
    const k = `payment:${r.paymentId}`;
    if (liveKeys.has(k) || livePaymentIds.has(r.paymentId)) continue;
    const c = r.clientId != null ? clientById.get(r.clientId) : undefined;
    items.push({
      key: k,
      atMs: r.paidAt ?? r.issuedAt,
      clientId: c?.id ?? null,
      clientName: fullName(c) || "Removed client",
      clientEmail: c?.email?.trim() || null,
      what: "Payment removed",
      method: "",
      amountCents: r.totalCents,
      refundedCents: 0,
      state: "void",
      isRevenue: true,
      source: { kind: "payment", id: r.paymentId },
      eligible: false,
      noReceipt: null,
    });
  }

  const out: BusinessPaymentRow[] = [];
  for (const item of [...items].sort((a, b) => a.atMs - b.atMs || a.key.localeCompare(b.key))) {
    const r = receiptByKey.get(item.key) ?? null;
    const { eligible, ...row } = item;
    out.push({
      ...row,
      state: r?.voidedAt != null ? "void" : row.state,
      receipt: r ? { id: r.id, number: r.number } : null,
      emailedAt: r?.emailedAt ?? null,
      noReceipt: r ? null : row.noReceipt ?? (eligible ? "No receipt issued" : null),
      issuable: !r && eligible,
      bookingPending: row.bookingPending ?? false,
    });
  }
  return out.reverse();
}

/** Staff "Issue receipt" from the business-wide ledger for any eligible row. */
export function issueBusinessReceipt(h: TenantDb, key: string): { ok: true; id: number; number: string } | { ok: false; error: string } {
  const row = businessPaymentHistory(h).find((r) => r.key === key);
  if (!row || !row.source) return { ok: false, error: "That payment was not found." };
  if (row.receipt) return { ok: true, id: row.receipt.id, number: row.receipt.number };
  if (!row.issuable) return { ok: false, error: row.noReceipt ?? "This payment does not get a receipt." };
  const r = ensureReceipt(h, row.source, { clientId: row.clientId });
  return r ? { ok: true, id: r.id, number: r.number } : { ok: false, error: "This payment does not get a receipt." };
}

/** True when the member app may show this receipt to this member (clientReceipts with `member`). */
export function memberMaySee(h: TenantDb, clientId: number, receiptId: number): boolean {
  return clientReceipts(h, clientId, null, { member: true }).some((r) => r.receipt.id === receiptId);
}

/** Issue the receipt for each source that should have one (write paths only). */
export function issueReceipts(h: TenantDb, sources: ReceiptSource[], now?: number): Receipt[] {
  const out: Receipt[] = [];
  for (const s of sources) {
    const r = ensureReceipt(h, s, { now });
    if (r) out.push(r);
  }
  return out;
}

type WriteConn = Pick<TenantDb, "update">;

/** The payments were removed (a cancelled or deleted booking): their receipts are void. Numbers are kept. */
export function voidReceiptsForPayments(conn: WriteConn, paymentIds: number[], now = Date.now()): void {
  if (paymentIds.length === 0) return;
  conn.update(receipts).set({ voidedAt: now }).where(and(inArray(receipts.paymentId, paymentIds), isNull(receipts.voidedAt))).run();
}

/** A client was deleted (their payments go with them): their payment receipts are void. */
export function voidReceiptsForClient(conn: WriteConn, clientId: number, now = Date.now()): void {
  conn.update(receipts).set({ voidedAt: now }).where(and(eq(receipts.clientId, clientId), isNotNull(receipts.paymentId), isNull(receipts.voidedAt))).run();
}

export function markReceiptEmailed(h: TenantDb, receiptId: number, now = Date.now()): void {
  h.update(receipts).set({ emailedAt: now }).where(eq(receipts.id, receiptId)).run();
}

/** Claim an automatic send: true for the one caller that sets emailed_at from empty (never on a void receipt). */
export function claimReceiptEmail(h: TenantDb, receiptId: number, now = Date.now()): boolean {
  return (
    h
      .update(receipts)
      .set({ emailedAt: now })
      .where(and(eq(receipts.id, receiptId), isNull(receipts.emailedAt), isNull(receipts.voidedAt)))
      .run().changes === 1
  );
}

/** The claimed send failed: let a later automatic send try again. */
export function releaseReceiptEmail(h: TenantDb, receiptId: number): void {
  h.update(receipts).set({ emailedAt: null }).where(eq(receipts.id, receiptId)).run();
}

// ─── The receipt itself ──────────────────────────────────────────────────────

function fullName(c: { firstName: string; lastName: string } | undefined | null): string {
  return c ? `${c.firstName} ${c.lastName}`.trim() : "";
}

/**
 * Everything a receipt shows, read fresh from its source so a refund made
 * after it was issued shows on it. Null when there is no such receipt in this
 * business's DB.
 */
export function receiptView(h: TenantDb, tenantId: number, receiptId: number): ReceiptView | null {
  const r = getReceipt(h, receiptId);
  if (!r) return null;
  const profile = getBusinessProfileForTenant(tenantId);
  let region = DEFAULT_REGION;
  try {
    region = getTenantRegionFor(tenantId);
  } catch {
    region = DEFAULT_REGION;
  }
  const business = { name: profile.businessName, address: profile.location, phone: profile.phone, email: profile.email, website: profile.website };
  const names = therapyNames(h);
  const source = sourceOf(r);
  const base = {
    id: r.id,
    number: r.number,
    issuedAt: r.issuedAt,
    business,
    source,
    clientId: r.clientId,
    currency: region.currency,
    locale: region.locale,
    timeZone: region.timeZone,
  };
  const clientRow = (id: number | null | undefined) =>
    id != null ? h.select({ firstName: clients.firstName, lastName: clients.lastName }).from(clients).where(eq(clients.id, id)).get() : undefined;

  if (source.kind === "payment") {
    const p = h.select().from(payments).where(eq(payments.id, source.id)).get();
    if (!p) {
      const paidAt = r.paidAt ?? r.issuedAt;
      return {
        ...base,
        paidAt,
        clientName: fullName(clientRow(r.clientId)) || "Client",
        lines: [{ description: "Payment", detail: null, date: regionalDateIso(paidAt, region), practitioner: null, amountCents: r.totalCents }],
        credits: [],
        notes: ["This payment was removed after the receipt was issued."],
        method: "",
        totalCents: r.totalCents,
        netCents: 0,
        state: "void",
      };
    }
    const lines: ReceiptLine[] = [];
    const amountCents = Math.round(p.amountEur * 100);
    const paidDay = regionalDateIso(p.createdAt.getTime(), region);
    const pkg = p.packageId != null ? h.select().from(packages).where(eq(packages.id, p.packageId)).get() : undefined;
    const appt = p.appointmentId != null ? h.select().from(appointments).where(eq(appointments.id, p.appointmentId)).get() : undefined;
    if (pkg) {
      lines.push({
        description: pkg.packageName,
        detail: `${pkg.totalSessions} session${pkg.totalSessions === 1 ? "" : "s"} of ${names.get(pkg.therapyId) ?? "treatment"}`,
        date: pkg.purchaseDate || paidDay,
        practitioner: null,
        amountCents,
      });
    } else if (appt) {
      const list = parseIds(appt.therapyIds).map((id) => names.get(id)).filter((n): n is string => !!n);
      lines.push({ description: list.join(", ") || "Treatment", detail: `Appointment at ${appt.startTime}`, date: appt.date, practitioner: null, amountCents });
    } else {
      lines.push({ description: p.notes?.trim() || "Payment", detail: null, date: paidDay, practitioner: null, amountCents });
    }
    // Part paid by gift voucher (the same package, or else the same booking): noted, not charged.
    const notes: string[] = [];
    const sameSale = pkg ? eq(payments.packageId, pkg.id) : appt ? eq(payments.appointmentId, appt.id) : null;
    if (sameSale) {
      const byVoucher = h
        .select({ amount: payments.amountEur })
        .from(payments)
        .where(and(sameSale, eq(payments.paymentMethod, "voucher")))
        .all()
        .reduce((s, x) => s + x.amount, 0);
      if (byVoucher > 0) notes.push(`${formatCents(Math.round(byVoucher * 100), region.currency, region.locale)} of this ${pkg ? "package" : "booking"} was paid with a gift voucher. That amount is not on this receipt.`);
    }
    return {
      ...base,
      paidAt: p.createdAt.getTime(),
      clientName: fullName(clientRow(p.clientId)) || "Client",
      lines,
      credits: [],
      notes,
      method: methodLabel(p.paymentMethod),
      totalCents: amountCents,
      netCents: r.voidedAt != null ? 0 : amountCents,
      state: r.voidedAt != null ? "void" : "paid",
    };
  }

  if (source.kind === "offer_order") {
    const o = h.select().from(offerOrders).where(eq(offerOrders.id, source.id)).get();
    if (!o) return null;
    const offer = h.select().from(offers).where(eq(offers.id, o.offerId)).get();
    const items = parseItems(offer?.itemsJson);
    const paidAt = o.paidAt ?? o.createdAt;
    const refunded = o.status === "refunded" ? o.refundedCents || o.amountCents : o.refundedCents;
    const state = refundState(o.amountCents, refunded, o.status === "refunded");
    const detail = items.map((i) => `${i.sessions} x ${names.get(i.therapyId) ?? "treatment"}`).join(", ") || null;
    return {
      ...base,
      paidAt,
      clientName: fullName(clientRow(o.clientId)) || o.name || "Client",
      lines: [{ description: offer?.title ?? "Online offer", detail, date: regionalDateIso(paidAt, region), practitioner: null, amountCents: o.amountCents }],
      credits: refunded > 0 ? [{ description: state === "refunded" ? "Refunded" : "Part refund", amountCents: refunded }] : [],
      notes: items.length ? ["Bought online. Sessions are booked separately."] : [],
      method: methodLabel("online_card"),
      totalCents: o.amountCents,
      netCents: netCents(o.amountCents, refunded, state),
      state,
    };
  }

  if (source.kind === "voucher_order") {
    const o = h.select().from(voucherOrders).where(eq(voucherOrders.id, source.id)).get();
    if (!o) return null;
    const v = o.giftVoucherId != null ? h.select().from(giftVouchers).where(eq(giftVouchers.id, o.giftVoucherId)).get() : undefined;
    const paidAt = o.paidAt ?? o.createdAt;
    // As in lib/money/received.ts: a cancelled voucher on a paid order is not money kept.
    const state: ReceiptState = o.status === "refunded" ? "refunded" : v?.cancelledAt != null ? "cancelled" : "paid";
    const title = voucherTitle({ kind: o.kind, valueEur: o.valueCents / 100, therapyName: names.get(o.therapyId ?? -1) ?? null });
    return {
      ...base,
      paidAt,
      clientName: fullName(clientRow(r.clientId)) || o.buyerName,
      lines: [{ description: `Gift voucher: ${title}`, detail: [`For ${o.recipientName}`, v ? voucherEnding(v.code) : ""].filter(Boolean).join(", "), date: regionalDateIso(paidAt, region), practitioner: null, amountCents: o.valueCents }],
      credits: state === "refunded" ? [{ description: "Refunded", amountCents: o.valueCents }] : [],
      notes: ["A gift voucher sale. Treatments paid with the voucher get no separate receipt."],
      method: methodLabel("online_card"),
      totalCents: o.valueCents,
      netCents: netCents(o.valueCents, state === "refunded" ? o.valueCents : 0, state),
      state,
    };
  }

  const v = h.select().from(giftVouchers).where(eq(giftVouchers.id, source.id)).get();
  if (!v) return null;
  const cents = Math.round(v.valueEur * 100);
  const state: ReceiptState = v.cancelledAt != null ? "cancelled" : "paid";
  const title = voucherTitle({ kind: v.kind, valueEur: v.valueEur, therapyName: names.get(v.therapyId ?? -1) ?? null });
  return {
    ...base,
    paidAt: v.createdAt.getTime(),
    clientName: fullName(clientRow(v.purchaserClientId)) || v.purchaserName,
    lines: [{ description: `Gift voucher: ${title}`, detail: [v.recipientName ? `For ${v.recipientName}` : "", voucherEnding(v.code)].filter(Boolean).join(", "), date: v.purchaseDate, practitioner: null, amountCents: cents }],
    credits: [],
    notes: ["A gift voucher sale. Treatments paid with the voucher get no separate receipt."],
    method: methodLabel(v.paymentMethod || "desk"),
    totalCents: cents,
    netCents: netCents(cents, 0, state),
    state,
  };
}

/** Where a receipt is emailed: the client's email, else the buyer's on the order or voucher. */
export function receiptEmailTo(h: TenantDb, r: Receipt): string | null {
  const fromClient = r.clientId != null ? clientEmail(h, r.clientId) : null;
  if (fromClient) return fromClient;
  const s = sourceOf(r);
  if (s.kind === "offer_order") return h.select({ e: offerOrders.email }).from(offerOrders).where(eq(offerOrders.id, s.id)).get()?.e ?? null;
  if (s.kind === "voucher_order") return h.select({ e: voucherOrders.buyerEmail }).from(voucherOrders).where(eq(voucherOrders.id, s.id)).get()?.e ?? null;
  if (s.kind === "gift_voucher") return h.select({ e: giftVouchers.purchaserEmail }).from(giftVouchers).where(eq(giftVouchers.id, s.id)).get()?.e ?? null;
  return null;
}
