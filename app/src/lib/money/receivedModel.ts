/**
 * Money received, pure (no DB, no server imports; tested in
 * receivedModel.test.ts). The loader is received.ts.
 *
 * Money received = payments by cash, card or bank transfer, plus gift
 * vouchers sold (at the desk or online), each on its tenant-local calendar
 * day (defaulting to Europe/Dublin). Voucher and package payments are
 * redemptions of money already counted when the voucher or package was sold,
 * so they are left out. A voucher sale writes no payment row, so sales come
 * in as their own list.
 */
import { bucketByDay, localDay } from "@/lib/cashModel";
import { VOUCHER_SALE, isMoneyReceived, isRevenueMethod, type PaymentRow } from "@/lib/dashboard/metrics/finance";
import { DEFAULT_REGION } from "@/lib/locale/region";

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
  /** Every local calendar day from start to end, zero-filled. */
  days: { day: string; total: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** True when the instant falls on a local calendar day from startIso to endIso (inclusive). */
export const inLocalDays = (
  ms: number,
  startIso: string,
  endIso: string,
  timeZone: string = DEFAULT_REGION.timeZone,
): boolean => {
  const d = localDay(ms, timeZone);
  return d >= startIso && d <= endIso;
};

/** True when the instant falls on an Irish day from startIso to endIso (inclusive). */
export const inDublinDays = (ms: number, startIso: string, endIso: string): boolean =>
  inLocalDays(ms, startIso, endIso, DEFAULT_REGION.timeZone);

/** Voucher sales as payment-shaped rows (method VOUCHER_SALE). Cancelled vouchers are dropped. */
export function voucherSaleRows(sales: VoucherSale[]): PaymentRow[] {
  return sales.filter((s) => !s.cancelled).map((s) => ({ clientId: s.buyerClientId, amount: s.amount, method: VOUCHER_SALE, atMs: s.atMs }));
}

/**
 * Rows on the tenant-local calendar days from start to end, each moved to noon
 * UTC of its local day, so helpers that bucket by UTC day (the dashboard's
 * series buckets and CSV exports) put it on the same day Reports does.
 */
export function onLocalDays(
  rows: PaymentRow[],
  startIso: string,
  endIso: string,
  timeZone: string = DEFAULT_REGION.timeZone,
): PaymentRow[] {
  const out: PaymentRow[] = [];
  for (const r of rows) {
    const d = localDay(r.atMs, timeZone);
    if (d < startIso || d > endIso) continue;
    out.push({ ...r, atMs: Date.parse(`${d}T12:00:00Z`) });
  }
  return out;
}

/** Rows on the Irish days from start to end, each moved to noon UTC of its Irish day. */
export function onDublinDays(rows: PaymentRow[], startIso: string, endIso: string): PaymentRow[] {
  return onLocalDays(rows, startIso, endIso, DEFAULT_REGION.timeZone);
}

/** Money received on the tenant-local days from start to end (inclusive). */
export function moneyReceived(
  payments: PaymentRow[],
  sales: VoucherSale[],
  startIso: string,
  endIso: string,
  timeZone: string = DEFAULT_REGION.timeZone,
): MoneyReceived {
  const paid = payments.filter((p) => isRevenueMethod(p.method) && inLocalDays(p.atMs, startIso, endIso, timeZone));
  const sold = sales.filter((s) => !s.cancelled && inLocalDays(s.atMs, startIso, endIso, timeZone));
  const online = sold.filter((s) => s.channel === "online");
  const rows = [...paid, ...voucherSaleRows(sold)].filter((r) => isMoneyReceived(r.method));
  const days = bucketByDay(rows.map((r) => ({ at: r.atMs, amount: r.amount })), startIso, endIso, timeZone);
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
