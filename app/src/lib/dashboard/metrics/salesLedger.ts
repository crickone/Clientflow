/**
 * Pure Sales Ledger classification, aggregation, and bucketing helpers for the
 * dashboard's Sales tab (`domain: "orders"`).
 *
 * Zero DB / server imports so every classification and aggregation invariant is
 * unit-tested directly in Node.
 */
import { bucketIndex, type Bucket } from "./stats";

export type SaleCategory =
  | "membership"
  | "package"
  | "treatment"
  | "online_offer"
  | "gift_voucher"
  | "other";

export type SalePaymentType = "recurring" | "one_off" | "deposit" | "balance";

export type SalePaymentRail =
  | "stripe_card"
  | "gocardless_dd"
  | "card"
  | "cash"
  | "bank_transfer"
  | "desk";

export type SaleState = "paid" | "partially_refunded" | "refunded";

export interface SaleRecord {
  id: string;
  atMs: number;
  clientId: number | null;
  clientName: string;
  /** Exact item bought (plan name, package name, treatment(s), offer title, voucher label, or desk note). */
  itemLabel: string;
  category: SaleCategory;
  paymentType: SalePaymentType;
  paymentRail: SalePaymentRail;
  /** Original gross amount in minor units (cents). */
  grossCents: number;
  /** Refunded amount in minor units (cents). */
  refundedCents: number;
  /** Net revenue retained in minor units (`max(0, grossCents - refundedCents)`). */
  netCents: number;
  state: SaleState;
}

export interface SalesLedgerPeriod {
  /** Sales recorded on local calendar days in [fromIso, toIso], newest first. */
  sales: SaleRecord[];
  /** Count of prepaid package or gift voucher redemptions in period (never added to sales totals). */
  redemptionCount: number;
  /** Nominal redemption value in cents (informational only). */
  redemptionCents: number;
  /** Client IDs that had any revenue sale strictly before this period (for new vs repeat buyer split). */
  priorBuyerClientIds: ReadonlySet<number>;
}

export const SALE_CATEGORY_LABELS: Record<SaleCategory, string> = {
  membership: "Memberships",
  package: "Packages",
  treatment: "Treatments",
  online_offer: "Online offers",
  gift_voucher: "Gift vouchers",
  other: "Other",
};

export const SALE_CATEGORY_SINGULAR: Record<SaleCategory, string> = {
  membership: "Membership",
  package: "Package",
  treatment: "Treatment",
  online_offer: "Online offer",
  gift_voucher: "Gift voucher",
  other: "Payment",
};

export const SALE_PAYMENT_TYPE_LABELS: Record<SalePaymentType, string> = {
  recurring: "Recurring",
  one_off: "One-off",
  deposit: "Deposit",
  balance: "Balance",
};

export const SALE_PAYMENT_RAIL_LABELS: Record<SalePaymentRail, string> = {
  stripe_card: "Card (Stripe)",
  gocardless_dd: "Direct Debit (GoCardless)",
  card: "Card (Desk)",
  cash: "Cash",
  bank_transfer: "Bank transfer",
  desk: "Desk",
};

export function railFromRawMethod(method: string | null | undefined, notes?: string | null): SalePaymentRail {
  const n = (notes ?? "").trim();
  if (/gocardless/i.test(n)) return "gocardless_dd";
  if (/stripe/i.test(n)) return "stripe_card";
  const m = (method ?? "").trim().toLowerCase();
  if (m === "online_card") return "stripe_card";
  if (m === "card") return "card";
  if (m === "cash") return "cash";
  if (m === "bank_transfer") return "bank_transfer";
  return "desk";
}

export interface ClassifyPaymentInput {
  paymentMethod: string;
  notes: string | null;
  appointmentId: number | null;
  appointmentServices: string | null;
  packageId: number | null;
  packageName: string | null;
  packagePlanType?: "prepaid_sessions" | "recurring_membership" | "drop_in" | null;
}

/**
 * Classify a revenue `payments` row into its customer-facing item label,
 * product category, payment type, and payment rail.
 */
export function classifyPaymentSale(input: ClassifyPaymentInput): {
  category: SaleCategory;
  itemLabel: string;
  paymentType: SalePaymentType;
  paymentRail: SalePaymentRail;
} {
  const notes = (input.notes ?? "").trim();

  // 1. Recurring membership renewal (Stripe Connect or GoCardless Direct Debit)
  const memMatch = /^Membership:\s*(.+?)(?:\s*\((Stripe|GoCardless)[^)]*\))?$/i.exec(notes);
  if (memMatch) {
    const planName = memMatch[1].trim() || "Membership renewal";
    let rail = railFromRawMethod(input.paymentMethod, notes);
    if (rail === "bank_transfer") rail = "gocardless_dd";
    return {
      category: "membership",
      itemLabel: planName,
      paymentType: "recurring",
      paymentRail: rail,
    };
  }

  // 2. Online Stripe offer checkout (fallback when not linked to an offer_orders row)
  const onlineMatch = /^Online:\s*(.+?)(?:\s*\(Stripe[^)]*\))?$/i.exec(notes);
  if (onlineMatch) {
    return {
      category: "online_offer",
      itemLabel: onlineMatch[1].trim() || "Online offer",
      paymentType: "one_off",
      paymentRail: "stripe_card",
    };
  }

  const rail = railFromRawMethod(input.paymentMethod, notes);

  // 3. Session package / bundle sale
  if (input.packageId != null) {
    return {
      category: "package",
      itemLabel: input.packageName?.trim() || notes || "Session package",
      paymentType: input.packagePlanType === "recurring_membership" ? "recurring" : "one_off",
      paymentRail: rail,
    };
  }

  // 4. 1:1 treatment / appointment payment (deposit, balance, or full session)
  if (input.appointmentId != null) {
    const paymentType: SalePaymentType = /\bdeposit\b/i.test(notes)
      ? "deposit"
      : /\bbalance\b/i.test(notes)
        ? "balance"
        : "one_off";
    return {
      category: "treatment",
      itemLabel: input.appointmentServices?.trim() || notes || "Treatment session",
      paymentType,
      paymentRail: rail,
    };
  }

  // 5. Other / manual desk payment
  const paymentType: SalePaymentType = /\bdeposit\b/i.test(notes)
    ? "deposit"
    : /\bbalance\b/i.test(notes)
      ? "balance"
      : "one_off";
  return {
    category: "other",
    itemLabel: notes || "Desk payment",
    paymentType,
    paymentRail: rail,
  };
}

export interface SalesSummary {
  netSalesCents: number;
  grossSalesCents: number;
  refundedCents: number;
  /** Number of sales with retained revenue (`netCents > 0`). */
  activeSaleCount: number;
  /** Number of fully or partially refunded sales. */
  refundedCount: number;
  recurringCount: number;
  oneOffCount: number;
  avgSaleCents: number | null;
  uniqueBuyers: number;
  newBuyers: number;
  repeatBuyers: number;
}

export function summarizeSales(
  sales: readonly SaleRecord[],
  priorBuyerClientIds: ReadonlySet<number> = new Set(),
): SalesSummary {
  let netSalesCents = 0;
  let grossSalesCents = 0;
  let refundedCents = 0;
  let activeSaleCount = 0;
  let refundedCount = 0;
  let recurringCount = 0;
  let oneOffCount = 0;

  // Track purchases per buyer key (`client:<id>` or `anon:<lowercased name>`)
  const buyerCounts = new Map<string, { clientId: number | null; count: number }>();

  for (const s of sales) {
    grossSalesCents += s.grossCents;
    refundedCents += s.refundedCents;
    netSalesCents += s.netCents;
    if (s.state === "refunded" || s.state === "partially_refunded") refundedCount++;
    if (s.netCents <= 0) continue;

    activeSaleCount++;
    if (s.paymentType === "recurring") recurringCount++;
    else oneOffCount++;

    const buyerKey =
      s.clientId != null
        ? `client:${s.clientId}`
        : `anon:${(s.clientName || "buyer").trim().toLowerCase()}`;
    const existing = buyerCounts.get(buyerKey);
    if (existing) existing.count++;
    else buyerCounts.set(buyerKey, { clientId: s.clientId, count: 1 });
  }

  let newBuyers = 0;
  let repeatBuyers = 0;
  for (const b of buyerCounts.values()) {
    const isRepeat = (b.clientId != null && priorBuyerClientIds.has(b.clientId)) || b.count > 1;
    if (isRepeat) repeatBuyers++;
    else newBuyers++;
  }

  return {
    netSalesCents,
    grossSalesCents,
    refundedCents,
    activeSaleCount,
    refundedCount,
    recurringCount,
    oneOffCount,
    avgSaleCents: activeSaleCount > 0 ? Math.round(netSalesCents / activeSaleCount) : null,
    uniqueBuyers: buyerCounts.size,
    newBuyers,
    repeatBuyers,
  };
}

export interface SalesBreakdownRow {
  key: string;
  label: string;
  netCents: number;
  count: number;
}

function groupSales<K extends string>(
  sales: readonly SaleRecord[],
  keyOf: (s: SaleRecord) => K,
  labels: Record<K, string>,
): SalesBreakdownRow[] {
  const by = new Map<K, { netCents: number; count: number }>();
  for (const s of sales) {
    if (s.netCents <= 0) continue;
    const k = keyOf(s);
    const cur = by.get(k) ?? { netCents: 0, count: 0 };
    cur.netCents += s.netCents;
    cur.count++;
    by.set(k, cur);
  }
  return [...by]
    .map(([key, v]) => ({ key, label: labels[key], netCents: v.netCents, count: v.count }))
    .sort((a, b) => b.netCents - a.netCents || b.count - a.count || a.label.localeCompare(b.label));
}

export function salesByCategory(sales: readonly SaleRecord[]): SalesBreakdownRow[] {
  return groupSales(sales, (s) => s.category, SALE_CATEGORY_LABELS);
}

export function salesByPaymentRail(sales: readonly SaleRecord[]): SalesBreakdownRow[] {
  return groupSales(sales, (s) => s.paymentRail, SALE_PAYMENT_RAIL_LABELS);
}

export function salesByPaymentType(sales: readonly SaleRecord[]): SalesBreakdownRow[] {
  return groupSales(sales, (s) => s.paymentType, SALE_PAYMENT_TYPE_LABELS);
}

export interface TopSalesCustomer {
  key: string;
  clientId: number | null;
  clientName: string;
  netCents: number;
  count: number;
}

export function topSalesCustomers(
  sales: readonly SaleRecord[],
  limit = 8,
): TopSalesCustomer[] {
  const by = new Map<string, TopSalesCustomer>();
  for (const s of sales) {
    if (s.netCents <= 0) continue;
    const key =
      s.clientId != null
        ? `client:${s.clientId}`
        : `anon:${(s.clientName || "buyer").trim().toLowerCase()}`;
    const cur = by.get(key);
    if (cur) {
      cur.netCents += s.netCents;
      cur.count++;
    } else {
      by.set(key, {
        key,
        clientId: s.clientId,
        clientName: s.clientName,
        netCents: s.netCents,
        count: 1,
      });
    }
  }
  return [...by.values()]
    .sort((a, b) => b.netCents - a.netCents || b.count - a.count || a.clientName.localeCompare(b.clientName))
    .slice(0, limit);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Net sales per bucket in major currency units, matching `SeriesChart`. */
export function salesByBucket(sales: readonly SaleRecord[], buckets: readonly Bucket[]): number[] {
  const out = new Array<number>(buckets.length).fill(0);
  for (const s of sales) {
    if (s.netCents <= 0) continue;
    const idx = bucketIndex(buckets as Bucket[], s.atMs);
    if (idx >= 0) out[idx] += s.netCents / 100;
  }
  return out.map(round2);
}
