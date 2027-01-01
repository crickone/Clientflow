import "server-only";

import { and, desc, eq, inArray, isNull, notLike, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { getTenantDbById } from "@/lib/db/tenant";
import { giftVouchers, leads, offerOrders, payments, voucherRedemptions, type Receipt } from "@/lib/db/schema";
import { isRevenueMethod } from "@/lib/dashboard/metrics/finance";
import { queuePurchase } from "@/lib/facebook/capi";
import { externalIdFor } from "@/lib/facebook/capiModel";
import { formatEur } from "@/lib/offers/model";
import type { RefundPlan } from "@/lib/offers/refundModel";
import { currentStageRecord, onPaymentRecorded, writeStageId } from "@/lib/pipeline/stage";
import { WON_ROLES } from "@/lib/pipeline/roles";
import { resolveStageIdByRole } from "@/lib/pipeline/stageRepo";
import { logActivity } from "@/lib/queries";
import { currentTenantIdOrNull, emailReceiptsAutomatically, type ReceiptSender } from "@/lib/receipts/email";
import type { ReceiptSource } from "@/lib/receipts/model";
import { issueReceipts, voidReceiptsForPayments } from "@/lib/receipts/store";
import { toCents } from "@/lib/vouchers/model";

/**
 * Money recording: the one module every money event goes through (CONTEXT.md).
 *
 * Its interface is three functions:
 *  - recordMoney(event): money came in. It writes the record (payment rows,
 *    a voucher's redemption and new balance, all in one transaction), then
 *    runs everything that follows, in this order: the receipt is issued, the
 *    activity entry, the lead's move (won, then repeat customer: one event is
 *    one purchase, lib/money/purchases.ts) with its Meta conversion-lead
 *    stage, the Meta Purchase event for an online order, and the receipt email.
 *  - recordRefund(event, { inTransaction }): money went back (an online order
 *    refunded in Stripe). The caller's own writes join its transaction; the
 *    follow-ons run after commit.
 *  - recordBookingCancelled(appointmentId): a booking's payment is taken back.
 *
 * Callers never write, lower or delete a payment row or call those follow-ons
 * themselves (money/record.test.ts holds the structural check).
 *
 * The receipt and email rules, per event:
 *  - a payment or package sale at the desk or by Adonis: its cash, card or
 *    bank transfer rows get a receipt, emailed at once;
 *  - a booking: its rows get a receipt now, emailed when the appointment is
 *    completed (receipts/email.ts receiptsForCompletedAppointment);
 *  - an online offer order: ONE receipt, for the order, never a second one
 *    for its payment row; its PDF rides on the confirmation email;
 *  - a desk voucher sale: a receipt for the voucher, emailed at once;
 *  - an online voucher sale: a receipt for the order, its PDF on the buyer's email.
 * Voucher and package redemptions are not money received: no receipt.
 *
 * Runs on the ambient tenant db (inside a request, or runWithTenant). Every
 * follow-on is fail-soft: once the money is written, a follow-on that fails
 * is logged and never undoes it.
 */

type PaymentMethod = (typeof payments.$inferInsert)["paymentMethod"];
/** Money received: what a sale is paid with besides a voucher. */
export type ReceivedMethod = "cash" | "card" | "bank_transfer";

/** A gift voucher paying for some or all of a booking. */
export interface VoucherUse {
  voucherId: number;
  /** Taken off the balance. */
  redemptionEur: number;
  /** The "voucher" payment row's amount. */
  paymentEur: number;
  note: string | null;
  /** The rest of the price, paid another way: a second payment row. */
  remainder: { amountEur: number; method: ReceivedMethod; note: string } | null;
  /** The staff member who took it, or null. */
  userId: number | null;
  /** When it was taken (defaults to now). */
  at?: number;
}

export type MoneyEvent =
  /** A payment staff or Adonis took that is not for a booking (Adonis log_payment). */
  | { kind: "payment"; clientId: number; amountEur: number; method: PaymentMethod }
  /**
   * A clinic package sold at the desk or by Adonis (Packages > Sell package,
   * assign_package). A gift voucher may pay part of it; the rest is a payment
   * by `method`. A free package writes no payment and still moves the lead.
   */
  | {
      kind: "package_sale";
      clientId: number;
      packageId: number;
      packageName: string;
      priceEur: number;
      method: ReceivedMethod;
      voucher?: { id: number; code: string; appliedEur: number; userId: number | null } | null;
    }
  /**
   * A booking's money (lib/appointments/book.ts): a package sold with it, then
   * either a voucher use (with any rest paid another way) or one payment row
   * for the session (a €0 "package" row when a prepaid package pays).
   */
  | {
      kind: "booking";
      clientId: number;
      appointmentId: number;
      /** Send the receipt email immediately (used when settling balance on a completed/fully-paid appointment). */
      emailReceipt?: boolean;
      packageSale?: { packageId: number; name: string; amountEur: number; method: ReceivedMethod } | null;
      voucher?: VoucherUse | null;
      payment?: { amountEur: number; method: PaymentMethod; packageId: number | null; notes?: string | null } | null;
    }
  /** A paid Stripe Checkout for an offer (lib/offers/fulfil.ts). */
  | {
      kind: "online_order";
      clientId: number;
      orderId: number;
      offerTitle: string | null;
      /** The first bundle bought. */
      packageId: number | null;
      amountCents: number;
      currency: string;
      /** The Stripe payment intent (or session) id, kept on the payment's note. */
      stripeRef: string;
      /** Who bought, for the activity entry and the Meta Purchase event. */
      buyer: { label: string; email: string | null; phone: string | null; firstName: string | null; lastName: string | null };
    }
  /** A gift voucher sold at the desk. No payment row: the sale is read from gift_vouchers (lib/money/received.ts). */
  | { kind: "desk_voucher_sale"; voucherId: number; code: string; purchaserName: string }
  /** A gift voucher bought online. No payment row: the sale is read from voucher_orders. */
  | { kind: "online_voucher_sale"; orderId: number; voucherId: number; buyerName: string; recipientName: string; title: string }
  /** A recurring gym membership renewal collected on Stripe Connect or GoCardless Direct Debit. */
  | {
      kind: "membership_renewal";
      clientId: number;
      clientMembershipId: number;
      membershipName: string;
      amountCents: number;
      stripeInvoiceId: string;
      method?: "card" | "bank_transfer";
      providerLabel?: string;
    };

/**
 * What the caller does once the money is written and before what follows it:
 * a booking's own activity and lead move; finding an online buyer's lead card.
 * Return `leadId` for the card the money moves (else the client's own lead),
 * or `moveLead: false` to leave lead cards alone. If it throws, the error is
 * logged and what follows the money still runs.
 */
export type AfterWrite = (written: { paymentIds: number[] }) => void | AfterWriteResult | Promise<void | AfterWriteResult>;
export type AfterWriteResult = { leadId?: number; moveLead?: boolean };

export type MoneyRecorded =
  | {
      ok: true;
      paymentIds: number[];
      /** The receipts issued (none for a redemption). */
      receipts: Receipt[];
      /** Settles when the automatic receipt emails are done (tests await it). */
      emailing: Promise<number>;
    }
  | { ok: false; error: string };

/** The voucher no longer holds what this use takes. Thrown inside the transaction, so nothing is kept. */
class VoucherBalanceError extends Error {}

const VOUCHER_SHORT = "This voucher does not have enough balance left.";

interface Row {
  appointmentId: number | null;
  packageId: number | null;
  voucherId: number | null;
  amountEur: number;
  paymentMethod: PaymentMethod;
  notes: string | null;
}

type Conn = Parameters<Parameters<typeof db.transaction>[0]>[0];

function insertRow(tx: Conn, clientId: number, r: Row): number {
  const [row] = tx.insert(payments).values({ clientId, ...r }).returning({ id: payments.id }).all();
  return row!.id;
}

/**
 * The voucher row, any rest, the redemption and the new balance. The balance
 * update only applies while the stored balance still covers the use, so two
 * uses can never overspend; otherwise it throws and the transaction is undone.
 */
function writeVoucherUse(tx: Conn, clientId: number, appointmentId: number | null, packageId: number | null, u: VoucherUse): number[] {
  const at = u.at ?? Date.now();
  const ids = [insertRow(tx, clientId, { appointmentId, packageId, voucherId: u.voucherId, amountEur: u.paymentEur, paymentMethod: "voucher", notes: u.note })];
  if (u.remainder && toCents(u.remainder.amountEur) > 0) {
    ids.push(insertRow(tx, clientId, { appointmentId, packageId, voucherId: null, amountEur: u.remainder.amountEur, paymentMethod: u.remainder.method, notes: u.remainder.note }));
  }
  tx.insert(voucherRedemptions)
    .values({ voucherId: u.voucherId, amountEur: u.redemptionEur, appointmentId, paymentId: ids[0]!, redeemedByUserId: u.userId, createdAt: at })
    .run();
  const updated = tx
    .update(giftVouchers)
    .set({
      balanceEur: sql`max(0, round((${giftVouchers.balanceEur} - ${u.redemptionEur}) * 100) / 100.0)`,
      isRedeemed: sql`case when round((${giftVouchers.balanceEur} - ${u.redemptionEur}) * 100) <= 0 then 1 else 0 end`,
      redeemedByClientId: sql`coalesce(${giftVouchers.redeemedByClientId}, ${clientId})`,
      redeemedAt: new Date(at),
    })
    .where(and(eq(giftVouchers.id, u.voucherId), sql`round(${giftVouchers.balanceEur} * 100) >= ${toCents(u.redemptionEur)}`))
    .run();
  if (updated.changes !== 1) throw new VoucherBalanceError();
  return ids;
}

/** The event's rows, in one transaction. Returns the payment ids, in the order written. */
function writeRows(event: MoneyEvent): number[] {
  return db.transaction((tx) => {
    switch (event.kind) {
      case "payment":
        return [insertRow(tx, event.clientId, { appointmentId: null, packageId: null, voucherId: null, amountEur: event.amountEur, paymentMethod: event.method, notes: null })];
      case "package_sale": {
        const ids: number[] = [];
        const v = event.voucher && event.voucher.appliedEur > 0 ? event.voucher : null;
        if (v) {
          ids.push(
            ...writeVoucherUse(tx, event.clientId, null, event.packageId, {
              voucherId: v.id,
              redemptionEur: v.appliedEur,
              paymentEur: v.appliedEur,
              note: `Voucher ${v.code} applied to package: ${event.packageName}`,
              remainder: null,
              userId: v.userId,
            }),
          );
        }
        const rest = Math.max(0, event.priceEur - (v?.appliedEur ?? 0));
        if (rest > 0) {
          ids.push(
            insertRow(tx, event.clientId, {
              appointmentId: null,
              packageId: event.packageId,
              voucherId: null,
              amountEur: rest,
              paymentMethod: event.method,
              notes: `Package: ${event.packageName}${v ? ` (after €${v.appliedEur} voucher)` : ""}`,
            }),
          );
        }
        return ids;
      }
      case "booking": {
        const ids: number[] = [];
        const sale = event.packageSale;
        if (sale) {
          ids.push(
            insertRow(tx, event.clientId, {
              appointmentId: event.appointmentId,
              packageId: sale.packageId,
              voucherId: null,
              amountEur: sale.amountEur,
              paymentMethod: sale.method,
              notes: `Package signup at booking: ${sale.name}`,
            }),
          );
        }
        if (event.voucher) ids.push(...writeVoucherUse(tx, event.clientId, event.appointmentId, null, event.voucher));
        else if (event.payment) {
          ids.push(
            insertRow(tx, event.clientId, {
              appointmentId: event.appointmentId,
              packageId: event.payment.packageId,
              voucherId: null,
              amountEur: event.payment.amountEur,
              paymentMethod: event.payment.method,
              notes: event.payment.notes ?? null,
            }),
          );
        }
        return ids;
      }
      case "online_order":
        // One payment for the order: the lead counts payments (one = won, two =
        // repeat customer), and one purchase is one payment.
        return [
          insertRow(tx, event.clientId, {
            appointmentId: null,
            packageId: event.packageId,
            voucherId: null,
            amountEur: event.amountCents / 100,
            paymentMethod: "card",
            notes: `Online: ${event.offerTitle ?? "offer"} (Stripe ${event.stripeRef})`,
          }),
        ];
      case "desk_voucher_sale":
      case "online_voucher_sale":
        return [];
      case "membership_renewal":
        return [
          insertRow(tx, event.clientId, {
            appointmentId: null,
            packageId: null,
            voucherId: null,
            amountEur: event.amountCents / 100,
            paymentMethod: event.method ?? "card",
            notes: event.providerLabel
              ? `Membership: ${event.membershipName} (${event.providerLabel})`
              : `Membership: ${event.membershipName} (Stripe ${event.stripeInvoiceId})`,
          }),
        ];
    }
  });
}

/** The receipts the event gets. An online order's is the order's own: never one for its payment row. */
function receiptSources(event: MoneyEvent, paymentIds: number[]): ReceiptSource[] {
  switch (event.kind) {
    case "online_order":
      return [{ kind: "offer_order", id: event.orderId }];
    case "desk_voucher_sale":
      return [{ kind: "gift_voucher", id: event.voucherId }];
    case "online_voucher_sale":
      return [{ kind: "voucher_order", id: event.orderId }];
    default:
      // The receipts store gives none to a voucher or package redemption, or to nothing paid.
      return paymentIds.map((id) => ({ kind: "payment" as const, id }));
  }
}

/** Emailed at once. A booking's waits for the appointment to be completed; an online sale's rides on its confirmation. */
const EMAIL_AT_ONCE: ReadonlySet<MoneyEvent["kind"]> = new Set([
  "payment",
  "package_sale",
  "desk_voucher_sale",
  "membership_renewal",
]);
/** Moves the client's lead card (won, then repeat customer). A voucher sale is the buyer's gift, not their own purchase. */
const MOVES_LEAD: ReadonlySet<MoneyEvent["kind"]> = new Set(["payment", "package_sale", "booking", "online_order", "membership_renewal"]);

function activityFor(event: MoneyEvent): { type: string; message: string; meta: object } | null {
  switch (event.kind) {
    case "package_sale": {
      const v = event.voucher && event.voucher.appliedEur > 0 ? event.voucher : null;
      return {
        type: "package.sold",
        message: `Package sold: ${event.packageName}${v ? ` (€${v.appliedEur} voucher)` : ""}`,
        meta: { packageId: event.packageId, clientId: event.clientId, voucherId: event.voucher?.id ?? null },
      };
    }
    case "online_order":
      return {
        type: "offer_sale",
        message: `${event.buyer.label} bought ${event.offerTitle ?? "an offer"} online (${formatEur(event.amountCents)})`,
        meta: { orderId: event.orderId, clientId: event.clientId },
      };
    case "desk_voucher_sale":
      return { type: "voucher.new", message: `Voucher ${event.code} sold to ${event.purchaserName}`, meta: { code: event.code } };
    case "online_voucher_sale":
      return {
        type: "voucher_sale",
        message: `${event.buyerName} bought a gift voucher online for ${event.recipientName} (${event.title})`,
        meta: { orderId: event.orderId, voucherId: event.voucherId },
      };
    case "membership_renewal":
      return {
        type: "membership.renewed",
        message: `Membership paid: ${event.membershipName} (${formatEur(event.amountCents)})`,
        meta: {
          clientMembershipId: event.clientMembershipId,
          clientId: event.clientId,
          stripeInvoiceId: event.stripeInvoiceId,
        },
      };
    // A payment logged by Adonis and a booking's money have no entry of their own (a booking logs its own).
    case "payment":
    case "booking":
      return null;
  }
}

function softly(what: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error(`[money] ${what} failed:`, err);
  }
}

/**
 * Money came in: write it and run everything that follows (see the module
 * comment). The rows are written before this first yields, so a caller that
 * does not await still has them. Refused with nothing written only when a
 * voucher no longer covers its use.
 */
export async function recordMoney(event: MoneyEvent, opts: { afterWrite?: AfterWrite; send?: ReceiptSender } = {}): Promise<MoneyRecorded> {
  let paymentIds: number[];
  try {
    paymentIds = writeRows(event);
  } catch (err) {
    // Another use took the voucher's balance since it was read: nothing was written.
    if (err instanceof VoucherBalanceError) return { ok: false, error: VOUCHER_SHORT };
    throw err;
  }

  // The money is written: a caller's step that throws is logged, and what
  // follows the money still runs (the client's own lead card is moved).
  let after: AfterWriteResult = {};
  if (opts.afterWrite) {
    try {
      after = (await opts.afterWrite({ paymentIds })) ?? {};
    } catch (err) {
      console.error("[money] the caller's step after writing failed:", err);
    }
  }

  const tenantId = currentTenantIdOrNull();
  let receipts: Receipt[] = [];
  if (tenantId != null) softly("issuing receipts", () => (receipts = issueReceipts(getTenantDbById(tenantId), receiptSources(event, paymentIds))));

  const activity = activityFor(event);
  if (activity) {
    try {
      await logActivity(activity.type, activity.message, activity.meta);
    } catch (err) {
      console.error("[money] activity entry failed:", err);
    }
  }

  const clientId = "clientId" in event ? event.clientId : null;
  if (clientId != null && MOVES_LEAD.has(event.kind) && after.moveLead !== false) {
    softly("lead move", () => onPaymentRecorded(clientId, after.leadId));
  }

  if (event.kind === "online_order" && tenantId != null) {
    // Meta Conversions API Purchase (only if the buyer accepted advertising
    // cookies when they started checkout; same event id as the browser's).
    const leadId = after.moveLead !== false ? after.leadId : undefined;
    softly("Purchase event", () =>
      queuePurchase({
        tenantId,
        orderId: event.orderId,
        valueCents: event.amountCents,
        currency: event.currency,
        person: {
          email: event.buyer.email,
          phone: event.buyer.phone,
          firstName: event.buyer.firstName,
          lastName: event.buyer.lastName,
          externalId: leadId != null ? externalIdFor(tenantId, "lead", leadId) : externalIdFor(tenantId, "client", event.clientId),
        },
        contentName: event.offerTitle ?? "Offer",
      }),
    );
  }

  const shouldEmailReceipt =
    EMAIL_AT_ONCE.has(event.kind) || (event.kind === "booking" && event.emailReceipt === true);
  const emailing =
    tenantId != null && shouldEmailReceipt
      ? emailReceiptsAutomatically(tenantId, receipts, opts.send).catch((err) => {
          console.error("[money] automatic receipt emails failed:", err);
          return 0;
        })
      : Promise.resolve(0);
  return { ok: true, paymentIds, receipts, emailing };
}

/**
 * A booking was cancelled or deleted: the payment it recorded when it was
 * made is removed.
 *
 * A desk booking writes its payment row the moment it is made, before any
 * money changes hands. Cancelling or deleting the booking used to leave that
 * row behind, so a cancelled €80 "voucher" booking still counted as €80 spent
 * and moved the client to Repeat customer. A coded gift voucher it drew on
 * gets that amount back. Online payments (Stripe, "Online: ..." notes) are
 * never touched: that money really was taken. Their receipts stay, marked
 * void; the numbers are never reused.
 *
 * Returns how many payment rows were removed.
 */
export function recordBookingCancelled(appointmentId: number): number {
  return db.transaction((tx) => {
    const rows = tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.appointmentId, appointmentId), or(isNull(payments.notes), notLike(payments.notes, "Online:%"))))
      .all();
    if (rows.length === 0) return 0;
    const ids = rows.map((r) => r.id);
    const uses = tx.select().from(voucherRedemptions).where(inArray(voucherRedemptions.paymentId, ids)).all();
    for (const u of uses) {
      tx.update(giftVouchers)
        .set({
          balanceEur: sql`round((${giftVouchers.balanceEur} + ${u.amountEur}) * 100) / 100.0`,
          isRedeemed: false,
        })
        .where(eq(giftVouchers.id, u.voucherId))
        .run();
    }
    if (uses.length) tx.delete(voucherRedemptions).where(inArray(voucherRedemptions.paymentId, ids)).run();
    tx.delete(payments).where(inArray(payments.id, ids)).run();
    voidReceiptsForPayments(tx, ids);
    return ids.length;
  });
}

/** Money that went back. */
export interface RefundEvent {
  /** An online offer order refunded in Stripe, fully or in part (lib/offers/fulfil.ts refundOrder). */
  kind: "online_order_refund";
  order: { id: number; clientId: number | null; paymentId: number | null; amountCents: number; refundedCents: number; paidAt: number | null };
  /** lib/offers/refundModel: "full" deletes the order's payment, "partial" lowers it to what was kept. */
  plan: RefundPlan;
  /** The board the buyer's card is on, read only after a full refund. */
  board: () => number;
}

/**
 * Money went back. In ONE transaction: the caller's own writes first
 * (`inTransaction`, e.g. claiming the order; return false to stop with nothing
 * written), then the payment: a full refund deletes the order's payment row,
 * a partial one lowers it to what was kept (and keeps the order linked to it).
 * After commit: the activity entry and, after a full refund, a buyer left with
 * no money received moves from Won to Lost. The order's receipt needs no
 * write: it reads the order's refund state (credit line or Refunded).
 * Returns whether anything changed. Synchronous; ambient tenant db.
 */
export function recordRefund(event: RefundEvent, opts: { inTransaction: (tx: Conn) => boolean }): boolean {
  const { order, plan } = event;
  if (plan.kind === "none") return false;
  const outcome = db.transaction((tx) => {
    if (!opts.inTransaction(tx)) return null;
    const payment = orderPayment(tx, order);
    if (payment) {
      if (plan.kind === "full") tx.delete(payments).where(eq(payments.id, payment.id)).run();
      else tx.update(payments).set({ amountEur: plan.paymentAmountCents / 100 }).where(eq(payments.id, payment.id)).run();
      if (order.paymentId !== payment.id && plan.kind === "partial") {
        tx.update(offerOrders).set({ paymentId: payment.id }).where(eq(offerOrders.id, order.id)).run();
      }
    }
    return { payment };
  });
  if (!outcome) return false;
  const { payment } = outcome;
  const off = formatEur(plan.refundedCents - order.refundedCents);
  const meta = { orderId: order.id, paymentId: payment?.id ?? null, refundedCents: plan.refundedCents };
  if (plan.kind === "full") {
    void logActivity(
      "offer_refund",
      payment
        ? `Online order #${order.id} was refunded in Stripe; its payment #${payment.id} (${formatEur(Math.round(payment.amountEur * 100))}) was removed and its session bundles were switched off.`
        : `Online order #${order.id} was refunded in Stripe; its session bundles were switched off. No payment row was found for it.`,
      meta,
    );
    if (order.clientId) {
      try {
        moveLostBuyerOutOfWon(order.clientId, event.board);
      } catch (err) {
        console.error("[money] lead move after refund failed", err);
      }
    }
  } else {
    void logActivity(
      "offer_refund_partial",
      payment
        ? `${off} of online order #${order.id} was refunded in Stripe; its payment #${payment.id} is now ${formatEur(plan.paymentAmountCents)}.`
        : `${off} of online order #${order.id} was refunded in Stripe. No payment row was found for it.`,
      meta,
    );
  }
  return true;
}

/**
 * After a full refund: a buyer left with no money received (cash, card or bank
 * transfer) leaves Won for Lost on the board. Only a card sitting in a won
 * role moves; a client who still has another payment stays where they are. A
 * board with no Lost column is left alone.
 */
function moveLostBuyerOutOfWon(clientId: number, board: () => number): void {
  const left = db
    .select({ method: payments.paymentMethod })
    .from(payments)
    .where(and(eq(payments.clientId, clientId), sql`${payments.amountEur} > 0`))
    .all();
  if (left.some((p) => isRevenueMethod(p.method))) return;
  const pipelineId = board();
  const lead = db
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.pipelineId, pipelineId), eq(leads.clientId, clientId)))
    .orderBy(desc(leads.id))
    .get();
  if (!lead) return;
  const cur = currentStageRecord(lead.id);
  if (!cur?.role || !WON_ROLES.has(cur.role)) return;
  const lostId = resolveStageIdByRole("lost", pipelineId);
  if (lostId == null) return;
  writeStageId(lead.id, lostId, "Lead moved to Lost: the online order was refunded", "system");
}

/**
 * The payments row an order wrote: by its kept id, else (orders paid before
 * the id was kept) the buyer's "Online:" payment for the order amount, the
 * one nearest the time the order was paid.
 */
function orderPayment(conn: Pick<typeof db, "select">, order: RefundEvent["order"]) {
  if (order.paymentId) {
    const byId = conn.select().from(payments).where(eq(payments.id, order.paymentId)).get();
    if (byId) return byId;
  }
  if (!order.clientId) return null;
  // An older order has never had a refund recorded against it, so its payment is still the full amount.
  const amountCents = order.amountCents - order.refundedCents;
  const candidates = conn
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.clientId, order.clientId),
        sql`${payments.notes} like 'Online:%'`,
        sql`round(${payments.amountEur} * 100) = ${amountCents}`,
        // Never another order's own payment.
        sql`not exists (select 1 from offer_orders o where o.payment_id = ${payments.id} and o.id <> ${order.id})`,
      ),
    )
    .all();
  if (candidates.length === 0) return null;
  const at = order.paidAt ?? 0;
  return candidates.reduce((best, p) => (Math.abs(p.createdAt.getTime() - at) < Math.abs(best.createdAt.getTime() - at) ? p : best));
}
