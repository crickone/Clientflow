/**
 * The payment lines for a prepaid session or a gift voucher spent on a
 * booking: which package or voucher, what it cost and how it was paid for.
 * Used by the appointment page and the client's Payments tab (lib/receipts).
 */
import { and, eq, gt, inArray } from "drizzle-orm";
import { giftVouchers, offerOrders, packages, payments, voucherRedemptions, voucherOrders } from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { packageRedemption, voucherRedemption, type PaidHow, type RedemptionLine } from "./redemptionModel";

const DESK_METHODS = ["cash", "card", "bank_transfer"] as const;

function deskMethod(m: string | null | undefined): PaidHow {
  return (DESK_METHODS as readonly string[]).includes(m ?? "") ? (m as PaidHow) : null;
}

/** How a package was paid for: an online offer order, else the desk sale payment on it, else unknown. */
function packagePaidHow(h: TenantDb, pkg: { id: number; clientId: number }): PaidHow {
  const orders = h
    .select({ ids: offerOrders.packageIdsJson })
    .from(offerOrders)
    .where(and(eq(offerOrders.clientId, pkg.clientId), inArray(offerOrders.status, ["paid", "refunded"])))
    .all();
  for (const o of orders) {
    try {
      const ids: unknown = JSON.parse(o.ids ?? "[]");
      if (Array.isArray(ids) && ids.map(Number).includes(pkg.id)) return "online";
    } catch {
      // A malformed list is not a match.
    }
  }
  const sale = h
    .select({ method: payments.paymentMethod })
    .from(payments)
    .where(and(eq(payments.packageId, pkg.id), gt(payments.amountEur, 0), inArray(payments.paymentMethod, [...DESK_METHODS])))
    .orderBy(payments.id)
    .get();
  return deskMethod(sale?.method);
}

/** How a voucher was paid for: bought in the voucher store, else the method on the desk sale. */
function voucherPaidHow(v: { source: string; voucherOrderId: number | null; paymentMethod: string | null }, h: TenantDb): PaidHow {
  if (v.source === "online" || v.voucherOrderId != null) {
    if (v.voucherOrderId == null || h.select({ id: voucherOrders.id }).from(voucherOrders).where(eq(voucherOrders.id, v.voucherOrderId)).get()) return "online";
  }
  return deskMethod(v.paymentMethod);
}

/**
 * The words for a payment that spent a package session or a voucher, or null
 * for any other payment (cash, card, bank transfer): those keep their plain method.
 */
export function describeRedemption(
  h: TenantDb,
  p: { id: number; paymentMethod: string; packageId: number | null; voucherId: number | null },
): RedemptionLine | null {
  if (p.paymentMethod === "package") {
    const pkg = p.packageId == null ? null : h.select().from(packages).where(eq(packages.id, p.packageId)).get();
    return packageRedemption(
      pkg ? { name: pkg.packageName, pricePaidEur: pkg.pricePaidEur, purchaseDate: pkg.purchaseDate, how: packagePaidHow(h, pkg) } : null,
    );
  }
  if (p.paymentMethod === "voucher") {
    let voucherId = p.voucherId;
    if (voucherId == null) {
      voucherId = h.select({ id: voucherRedemptions.voucherId }).from(voucherRedemptions).where(eq(voucherRedemptions.paymentId, p.id)).get()?.id ?? null;
    }
    const v = voucherId == null ? null : h.select().from(giftVouchers).where(eq(giftVouchers.id, voucherId)).get();
    return voucherRedemption(v ? { code: v.code, valueEur: v.valueEur, purchaseDate: v.purchaseDate, how: voucherPaidHow(v, h) } : null);
  }
  return null;
}
