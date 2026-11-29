/**
 * Money received, pure (no DB, no server imports; tested in
 * receivedModel.test.ts). The loader is received.ts.
 *
 * Money received = payments by cash, card or bank transfer, plus gift
 * vouchers sold (at the desk or online), each on its Irish (Europe/Dublin)
 * day. Voucher and package payments are redemptions of money already
 * counted when the voucher or package was sold, so they are left out. A
 * voucher sale writes no payment row, so sales come in as their own list.
 */
import { bucketByDay, dublinDay } from "@/lib/cashModel";
import { VOUCHER_SALE, isMoneyReceived, isRevenueMethod, type PaymentRow } from "@/lib/dashboard/metrics/finance";

/** One gift voucher sold. `desk` = made by staff, `online` = a paid voucher store order. */
export type VoucherSale = {
  amount: number;
  atMs: number;
  channel: "desk" | "online";
  /** The client who bought it, when staff picked one at the desk. Online sales have none. */
  buyerClientId: number | null;
  cancelled: boolean;
};

export type MoneyReceived = {
  total: number;
  /** Payments plus voucher sales. */
  count: number;
  paymentsTotal: number;
  voucherSalesTotal: number;
  onlineVoucherTotal: number;
  onlineVoucherCount: number;
  /** Every Irish day from start to end, zero-filled. */
  days: { day: string; total: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
/** True when the instant falls on an Irish day from startIso to endIso (inclusive). */
export const inDublinDays = (ms: number, startIso: string, endIso: string): boolean => {
  const d = dublinDay(ms);
  return d >= startIso && d <= endIso;
};
const inDays = inDublinDays;

/** Voucher sales as payment-shaped rows (method VOUCHER_SALE). Cancelled vouchers are dropped. */
export function voucherSaleRows(sales: VoucherSale[]): PaymentRow[] {
  return sales.filter((s) => !s.cancelled).map((s) => ({ clientId: s.buyerClientId, amount: s.amount, method: VOUCHER_SALE, atMs: s.atMs }));
}

/**
 * Rows on the Irish days from start to end, each moved to noon UTC of its
 * Irish day, so helpers that bucket by UTC day (the dashboard's series
 * buckets) put it on the same day Reports does.
 */
export function onDublinDays(rows: PaymentRow[], startIso: string, endIso: string): PaymentRow[] {
  const out: PaymentRow[] = [];
  for (const r of rows) {
    const d = dublinDay(r.atMs);
    if (d < startIso || d > endIso) continue;
    out.push({ ...r, atMs: Date.parse(`${d}T12:00:00Z`) });
  }
  return out;
}

/** Money received on the Irish days from start to end (inclusive). */
export function moneyReceived(payments: PaymentRow[], sales: VoucherSale[], startIso: string, endIso: string): MoneyReceived {
  const paid = payments.filter((p) => isRevenueMethod(p.method) && inDays(p.atMs, startIso, endIso));
  const sold = sales.filter((s) => !s.cancelled && inDays(s.atMs, startIso, endIso));
  const online = sold.filter((s) => s.channel === "online");
  const rows = [...paid, ...voucherSaleRows(sold)].filter((r) => isMoneyReceived(r.method));
  const days = bucketByDay(rows.map((r) => ({ at: r.atMs, amount: r.amount })), startIso, endIso);
  return {
    total: round2(rows.reduce((s, r) => s + r.amount, 0)),
    count: rows.length,
    paymentsTotal: round2(paid.reduce((s, p) => s + p.amount, 0)),
    voucherSalesTotal: round2(sold.reduce((s, v) => s + v.amount, 0)),
    onlineVoucherTotal: round2(online.reduce((s, v) => s + v.amount, 0)),
    onlineVoucherCount: online.length,
    days,
  };
}
