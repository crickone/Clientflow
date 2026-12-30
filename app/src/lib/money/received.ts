import "server-only";

import { and, eq, gte, isNull, lt, sql } from "drizzle-orm";

import { rangeBoundsMs } from "@/lib/cashModel";
import { isRevenueMethod, type PaymentRow } from "@/lib/dashboard/metrics/finance";
import { db as ambientDb } from "@/lib/db";
import { giftVouchers, payments, voucherOrders } from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { getTenantRegionFromDb } from "@/lib/locale/regionStore";
import { moneyReceived, onLocalDays, voucherSaleRows, type MoneyReceived, type VoucherSale } from "./receivedModel";

/**
 * The one "money received" loader (rules in receivedModel.ts). Every figure
 * that says money taken, cash, revenue received or spend reads it, so the
 * dashboard, Reports and Adonis agree for the same days.
 *
 * Each voucher sale is read once: desk sales from gift_vouchers
 * (source 'staff', not cancelled, dated created_at) and online sales from
 * voucher_orders (status 'paid', dated paid_at). An online sale also has a
 * gift_vouchers row (source 'online'), which is not read as a sale.
 *
 * `h` is the tenant DB; it defaults to the request's own (ambient) DB.
 */

/** A voucher sale with what a list of payments shows for it. */
export type VoucherSaleLine = VoucherSale & {
  /** Unique per sale: the gift voucher id for a desk sale, the voucher order id negated for an online sale. */
  id: number;
  voucherId: number | null;
  code: string | null;
  buyerName: string;
};

/** Every gift voucher sold in [fromMs, toMs): desk sales, then paid online orders. */
export function voucherSalesIn(fromMs: number, toMs: number, h: TenantDb = ambientDb): VoucherSaleLine[] {
  const desk = h
    .select({
      id: giftVouchers.id,
      code: giftVouchers.code,
      name: giftVouchers.purchaserName,
      amount: giftVouchers.valueEur,
      at: giftVouchers.createdAt,
      buyer: giftVouchers.purchaserClientId,
      cancelledAt: giftVouchers.cancelledAt,
    })
    .from(giftVouchers)
    .where(
      and(
        eq(giftVouchers.source, "staff"),
        isNull(giftVouchers.cancelledAt),
        gte(giftVouchers.createdAt, new Date(fromMs)),
        lt(giftVouchers.createdAt, new Date(toMs)),
      ),
    )
    .all()
    .map(
      (v): VoucherSaleLine => ({
        amount: v.amount,
        atMs: v.at.getTime(),
        channel: "desk",
        buyerClientId: v.buyer ?? null,
        cancelled: v.cancelledAt != null,
        id: v.id,
        voucherId: v.id,
        code: v.code,
        buyerName: v.name,
      }),
    );
  const paidAt = sql<number>`coalesce(${voucherOrders.paidAt}, ${voucherOrders.createdAt})`;
  const online = h
    .select({
      orderId: voucherOrders.id,
      cents: voucherOrders.valueCents,
      at: paidAt,
      name: voucherOrders.buyerName,
      voucherId: voucherOrders.giftVoucherId,
      code: giftVouchers.code,
      cancelledAt: giftVouchers.cancelledAt,
    })
    .from(voucherOrders)
    .leftJoin(giftVouchers, eq(giftVouchers.id, voucherOrders.giftVoucherId))
    .where(and(eq(voucherOrders.status, "paid"), gte(paidAt, fromMs), lt(paidAt, toMs)))
    .all()
    // A cancelled voucher on an order still marked paid is not money kept.
    .map(
      (o): VoucherSaleLine => ({
        amount: o.cents / 100,
        atMs: Number(o.at),
        channel: "online",
        buyerClientId: null,
        cancelled: o.cancelledAt != null,
        id: -o.orderId,
        voucherId: o.voucherId ?? null,
        code: o.code ?? null,
        buyerName: o.name,
      }),
    );
  return [...desk, ...online];
}

/** Every payment (all methods) and every voucher sale in [fromMs, toMs). */
export function loadReceived(fromMs: number, toMs: number, h: TenantDb = ambientDb): { payments: PaymentRow[]; sales: VoucherSale[] } {
  const pays = h
    .select({ clientId: payments.clientId, amount: payments.amountEur, method: payments.paymentMethod, at: payments.createdAt })
    .from(payments)
    .where(and(gte(payments.createdAt, new Date(fromMs)), lt(payments.createdAt, new Date(toMs))))
    .all()
    .map((r) => ({ clientId: r.clientId, amount: r.amount, method: r.method, atMs: r.at.getTime() }));
  return { payments: pays, sales: voucherSalesIn(fromMs, toMs, h) };
}

/** Money received on the tenant's local calendar days from start to end (inclusive). */
export function moneyReceivedBetween(startIso: string, endIso: string, h: TenantDb = ambientDb): MoneyReceived {
  const { from, to } = rangeBoundsMs(startIso, endIso);
  const { payments: pays, sales } = loadReceived(from, to + 1, h);
  const timeZone = getTenantRegionFromDb(h).timeZone;
  return moneyReceived(pays, sales, startIso, endIso, timeZone);
}

/**
 * Every payment (all methods, so redemptions can still be shown by method)
 * plus voucher sales as VOUCHER_SALE rows, on the tenant's local calendar
 * days from start to end, each dated noon UTC of its local day. Sum the money
 * received with isMoneyReceived (the finance.ts helpers do).
 */
export function receivedRowsForDays(startIso: string, endIso: string, h: TenantDb = ambientDb): PaymentRow[] {
  const { from, to } = rangeBoundsMs(startIso, endIso);
  const { payments: pays, sales } = loadReceived(from, to + 1, h);
  const timeZone = getTenantRegionFromDb(h).timeZone;
  return onLocalDays([...pays, ...voucherSaleRows(sales)], startIso, endIso, timeZone);
}

/** All-time money received from one client: their revenue-method payments plus vouchers they bought at the desk. */
export function clientMoneyReceived(clientId: number, h: TenantDb = ambientDb): number {
  const pays = h
    .select({ amount: payments.amountEur, method: payments.paymentMethod })
    .from(payments)
    .where(eq(payments.clientId, clientId))
    .all()
    .filter((p) => isRevenueMethod(p.method))
    .reduce((s, p) => s + p.amount, 0);
  const bought = h
    .select({ s: sql<number>`coalesce(sum(${giftVouchers.valueEur}), 0)` })
    .from(giftVouchers)
    .where(and(eq(giftVouchers.purchaserClientId, clientId), eq(giftVouchers.source, "staff"), isNull(giftVouchers.cancelledAt)))
    .get();
  return Math.round((pays + Number(bought?.s ?? 0)) * 100) / 100;
}
