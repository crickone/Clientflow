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

export const SALE_CATEGORIES: readonly SaleCategory[] = [
  "treatment",
  "membership",
  "package",
  "online_offer",
  "gift_voucher",
  "other",
];

export const SALE_PAYMENT_TYPES: readonly SalePaymentType[] = [
  "one_off",
  "recurring",
  "deposit",
  "balance",
];

export const SALE_PAYMENT_RAILS: readonly SalePaymentRail[] = [
  "stripe_card",
  "gocardless_dd",
  "card",
  "cash",
  "bank_transfer",
  "desk",
];

export const SALES_DRILL_VIEWS = ["all", "categories", "methods", "types", "buyers"] as const;
export type SalesDrillView = (typeof SALES_DRILL_VIEWS)[number];

export function parseSaleCategory(raw: string | undefined): SaleCategory | null {
  return raw && (SALE_CATEGORIES as readonly string[]).includes(raw) ? (raw as SaleCategory) : null;
}

export function parseSalePaymentType(raw: string | undefined): SalePaymentType | null {
  return raw && (SALE_PAYMENT_TYPES as readonly string[]).includes(raw) ? (raw as SalePaymentType) : null;
}

export function parseSalePaymentRail(raw: string | undefined): SalePaymentRail | null {
  return raw && (SALE_PAYMENT_RAILS as readonly string[]).includes(raw) ? (raw as SalePaymentRail) : null;
}

export function parseSalesDrillView(raw: string | undefined): SalesDrillView {
  return raw && (SALES_DRILL_VIEWS as readonly string[]).includes(raw) ? (raw as SalesDrillView) : "all";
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

/**
 * Normalised grouping label for an item bought, stripping unique voucher codes
 * like ` (OH-1234)` so voucher sales roll up cleanly by treatment or amount
 * while keeping full voucher codes visible in the itemised ledger rows.
 */
export function itemGroupLabel(sale: Pick<SaleRecord, "category" | "itemLabel">): string {
  const raw = sale.itemLabel.trim();
  if (!raw) return SALE_CATEGORY_SINGULAR[sale.category];
  if (sale.category === "gift_voucher") {
    const stripped = raw.replace(/\s*\([A-Za-z0-9_-]{3,}\)\s*$/, "").trim();
    return stripped || "Gift voucher";
  }
  return raw;
}

export interface SalesDrillFilters {
  category?: SaleCategory | null;
  method?: SalePaymentRail | null;
  type?: SalePaymentType | null;
  item?: string | null;
}

/** Filter sales records by category, payment rail, payment type, and exact item group. */
export function filterSales(
  sales: readonly SaleRecord[],
  filters: SalesDrillFilters,
): SaleRecord[] {
  const needle = filters.item?.trim().toLowerCase() || null;
  return sales.filter((s) => {
    if (filters.category && s.category !== filters.category) return false;
    if (filters.method && s.paymentRail !== filters.method) return false;
    if (filters.type && s.paymentType !== filters.type) return false;
    if (needle) {
      const grouped = itemGroupLabel(s).toLowerCase();
      const raw = s.itemLabel.trim().toLowerCase();
      if (grouped !== needle && raw !== needle) return false;
    }
    return true;
  });
}

export interface SalesItemBreakdownRow {
  item: string;
  category: SaleCategory;
  count: number;
  uniqueBuyers: number;
  netCents: number;
  lastAtMs: number;
}

/** Breakdown of net sales by exact treatment, package, membership, offer, or voucher bought. */
export function salesByItem(sales: readonly SaleRecord[]): SalesItemBreakdownRow[] {
  const by = new Map<
    string,
    {
      item: string;
      category: SaleCategory;
      count: number;
      buyers: Set<string>;
      netCents: number;
      lastAtMs: number;
    }
  >();

  for (const s of sales) {
    if (s.netCents <= 0) continue;
    const item = itemGroupLabel(s);
    const key = `${s.category}:${item.toLowerCase()}`;
    const buyerKey =
      s.clientId != null
        ? `client:${s.clientId}`
        : `anon:${(s.clientName || "buyer").trim().toLowerCase()}`;
    const cur = by.get(key);
    if (cur) {
      cur.count++;
      cur.netCents += s.netCents;
      cur.buyers.add(buyerKey);
      if (s.atMs > cur.lastAtMs) cur.lastAtMs = s.atMs;
    } else {
      by.set(key, {
        item,
        category: s.category,
        count: 1,
        buyers: new Set([buyerKey]),
        netCents: s.netCents,
        lastAtMs: s.atMs,
      });
    }
  }

  return [...by.values()]
    .map((v) => ({
      item: v.item,
      category: v.category,
      count: v.count,
      uniqueBuyers: v.buyers.size,
      netCents: v.netCents,
      lastAtMs: v.lastAtMs,
    }))
    .sort((a, b) => b.netCents - a.netCents || b.count - a.count || a.item.localeCompare(b.item));
}

export interface SalesCustomerDetailRow {
  key: string;
  clientId: number | null;
  clientName: string;
  count: number;
  netCents: number;
  isRepeat: boolean;
  lastAtMs: number;
  itemsSummary: string;
}

/** Full buyer breakdown for the Sales drill-down buyers view. */
export function salesByCustomerDetail(
  sales: readonly SaleRecord[],
  priorBuyerClientIds: ReadonlySet<number> = new Set(),
): SalesCustomerDetailRow[] {
  const by = new Map<
    string,
    {
      key: string;
      clientId: number | null;
      clientName: string;
      count: number;
      netCents: number;
      lastAtMs: number;
      items: Map<string, number>;
    }
  >();

  for (const s of sales) {
    if (s.netCents <= 0) continue;
    const key =
      s.clientId != null
        ? `client:${s.clientId}`
        : `anon:${(s.clientName || "buyer").trim().toLowerCase()}`;
    const label = itemGroupLabel(s);
    const cur = by.get(key);
    if (cur) {
      cur.count++;
      cur.netCents += s.netCents;
      if (s.atMs > cur.lastAtMs) cur.lastAtMs = s.atMs;
      cur.items.set(label, (cur.items.get(label) ?? 0) + 1);
    } else {
      by.set(key, {
        key,
        clientId: s.clientId,
        clientName: s.clientName,
        count: 1,
        netCents: s.netCents,
        lastAtMs: s.atMs,
        items: new Map([[label, 1]]),
      });
    }
  }

  return [...by.values()]
    .map((v) => {
      const sortedItems = [...v.items.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([name, qty]) => (qty > 1 ? `${name} ×${qty}` : name));
      const itemsSummary =
        sortedItems.length <= 3
          ? sortedItems.join(", ")
          : `${sortedItems.slice(0, 3).join(", ")} +${sortedItems.length - 3} more`;
      return {
        key: v.key,
        clientId: v.clientId,
        clientName: v.clientName,
        count: v.count,
        netCents: v.netCents,
        isRepeat: (v.clientId != null && priorBuyerClientIds.has(v.clientId)) || v.count > 1,
        lastAtMs: v.lastAtMs,
        itemsSummary,
      };
    })
    .sort((a, b) => b.netCents - a.netCents || b.count - a.count || a.clientName.localeCompare(b.clientName));
}
