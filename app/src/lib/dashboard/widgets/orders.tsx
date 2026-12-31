import "server-only";

import { BarListView } from "@/components/dashboard/views/BarListView";
import { DonutView } from "@/components/dashboard/views/DonutView";
import { kpi } from "@/components/dashboard/views/kpi";
import { SalesLedgerView, type SalesLedgerRowView } from "@/components/dashboard/views/SalesLedgerView";
import { SeriesChart } from "@/components/dashboard/views/SeriesChart";
import { getTenantLocale } from "@/lib/locale/regionStore";
import {
  SALE_CATEGORY_SINGULAR,
  SALE_PAYMENT_RAIL_LABELS,
  SALE_PAYMENT_TYPE_LABELS,
  itemGroupLabel,
  salesByBucket,
  salesByCategory,
  salesByPaymentRail,
  salesByPaymentType,
  summarizeSales,
  topSalesCustomers,
  type SaleCategory,
  type SalePaymentRail,
  type SalePaymentType,
} from "../metrics/salesLedger";
import { loadSalesLedger } from "../metrics/salesLedgerQueries";
import { seriesBuckets } from "../metrics/stats";
import { deltaPct } from "../range";
import { buildSalesDrillHref, salesHref } from "../salesHref";
import type { WidgetCtx, WidgetImpl } from "../types";
import { cached } from "./cache";
import type { OrdersKey } from "./keys";

const ledger = (ctx: WidgetCtx, previous = false) => {
  const r = previous ? ctx.previous : ctx.range;
  return cached(ctx, `orders.ledger:${r.fromIso}:${r.toIso}`, async () =>
    loadSalesLedger(r.fromIso, r.toIso),
  );
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function formatTimeLocal(ms: number, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

export const ORDERS_WIDGETS = {
  "orders.totalSales": {
    href: salesHref(),
    async load(ctx) {
      const tl = getTenantLocale();
      const [cur, prev] = await Promise.all([ledger(ctx), ledger(ctx, true)]);
      const s = summarizeSales(cur.sales, cur.priorBuyerClientIds);
      const p = summarizeSales(prev.sales, prev.priorBuyerClientIds);
      const subParts = [plural(s.activeSaleCount, "sale", "sales")];
      if (s.refundedCount > 0) subParts.push(`${s.refundedCount} refunded`);
      return {
        value: tl.formatCentsExact(s.netSalesCents),
        sub: subParts.join(", "),
        delta: deltaPct(s.netSalesCents, p.netSalesCents),
        accent: s.netSalesCents > 0,
      };
    },
    render: kpi,
  },

  "orders.transactionCount": {
    href: salesHref(),
    async load(ctx) {
      const [cur, prev] = await Promise.all([ledger(ctx), ledger(ctx, true)]);
      const s = summarizeSales(cur.sales, cur.priorBuyerClientIds);
      const p = summarizeSales(prev.sales, prev.priorBuyerClientIds);
      const parts: string[] = [];
      if (s.recurringCount > 0) parts.push(`${s.recurringCount} recurring`);
      if (s.oneOffCount > 0) parts.push(`${s.oneOffCount} one-off`);
      return {
        value: String(s.activeSaleCount),
        sub: parts.length > 0 ? parts.join(", ") : ctx.range.label,
        delta: deltaPct(s.activeSaleCount, p.activeSaleCount),
        accent: s.activeSaleCount > 0,
      };
    },
    render: kpi,
  },

  "orders.buyers": {
    href: salesHref({ view: "buyers" }),
    async load(ctx) {
      const [cur, prev] = await Promise.all([ledger(ctx), ledger(ctx, true)]);
      const s = summarizeSales(cur.sales, cur.priorBuyerClientIds);
      const p = summarizeSales(prev.sales, prev.priorBuyerClientIds);
      const sub =
        s.uniqueBuyers === 0
          ? ctx.range.label
          : `${s.newBuyers} new, ${s.repeatBuyers} repeat`;
      return {
        value: String(s.uniqueBuyers),
        sub,
        delta: deltaPct(s.uniqueBuyers, p.uniqueBuyers),
      };
    },
    render: kpi,
  },

  "orders.avgSale": {
    href: salesHref(),
    async load(ctx) {
      const tl = getTenantLocale();
      const [cur, prev] = await Promise.all([ledger(ctx), ledger(ctx, true)]);
      const s = summarizeSales(cur.sales, cur.priorBuyerClientIds);
      const p = summarizeSales(prev.sales, prev.priorBuyerClientIds);
      if (s.avgSaleCents === null) {
        return { value: "No sales", sub: ctx.range.label };
      }
      return {
        value: tl.formatCentsExact(s.avgSaleCents),
        sub: `across ${plural(s.activeSaleCount, "sale", "sales")}`,
        delta: p.avgSaleCents !== null ? deltaPct(s.avgSaleCents, p.avgSaleCents) : null,
      };
    },
    render: kpi,
  },

  "orders.trend": {
    href: salesHref(),
    async load(ctx) {
      const tl = getTenantLocale();
      const [cur, prev] = await Promise.all([ledger(ctx), ledger(ctx, true)]);
      const buckets = seriesBuckets(ctx.range.fromMs, ctx.range.toMs);
      const prevBuckets = seriesBuckets(ctx.previous.fromMs, ctx.previous.toMs);
      const nowVals = salesByBucket(cur.sales, buckets);
      const prevVals = salesByBucket(prev.sales, prevBuckets);
      return {
        currency: tl.currency,
        data: buckets.map((b, i) => ({
          label: b.label,
          Sales: nowVals[i],
          Previous: prevVals[i] ?? 0,
        })),
      };
    },
    render: (d: { currency: string; data: { label: string; Sales: number; Previous: number }[] }) =>
      d.data.every((r) => r.Sales === 0 && r.Previous === 0) ? (
        <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 14 }}>
          No sales recorded in this period.
        </div>
      ) : (
        <SeriesChart
          data={d.data}
          xKey="label"
          kind="bar"
          series={[
            { key: "Sales", label: `Sales (${d.currency})` },
            { key: "Previous", label: `Previous period (${d.currency})`, color: "var(--text-tertiary)" },
          ]}
        />
      ),
  },

  "orders.byCategory": {
    href: salesHref({ view: "categories" }),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await ledger(ctx);
      return salesByCategory(cur.sales).map((r) => ({
        label: r.label,
        value: r.netCents,
        display: `${tl.formatCentsExact(r.netCents)} (${r.count})`,
        href: buildSalesDrillHref({
          range: ctx.range,
          tab: ctx.tabIndex,
          view: "categories",
          category: r.key as SaleCategory,
        }),
      }));
    },
    render: (rows: { label: string; value: number; display: string; href: string }[]) => (
      <BarListView rows={rows} empty="No sales in this period." />
    ),
  },

  "orders.byMethod": {
    href: salesHref({ view: "methods" }),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await ledger(ctx);
      return salesByPaymentRail(cur.sales).map((r) => ({
        label: r.label,
        value: r.netCents,
        display: `${tl.formatCentsExact(r.netCents)} (${r.count})`,
        href: buildSalesDrillHref({
          range: ctx.range,
          tab: ctx.tabIndex,
          view: "methods",
          method: r.key as SalePaymentRail,
        }),
      }));
    },
    render: (rows: { label: string; value: number; display: string; href: string }[]) => (
      <BarListView rows={rows} empty="No sales in this period." />
    ),
  },

  "orders.byPaymentType": {
    href: salesHref({ view: "types" }),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await ledger(ctx);
      const rows = salesByPaymentType(cur.sales);
      return {
        symbol: tl.symbol,
        locale: tl.locale,
        donut: rows.map((r) => ({
          label: r.label,
          value: Math.round(r.netCents) / 100,
          href: buildSalesDrillHref({
            range: ctx.range,
            tab: ctx.tabIndex,
            view: "types",
            type: r.key as SalePaymentType,
          }),
        })),
        redemptionNote:
          cur.redemptionCount > 0
            ? `${plural(cur.redemptionCount, "prepaid or voucher redemption", "prepaid and voucher redemptions")} (${tl.formatCentsExact(cur.redemptionCents)}) excluded from new sales`
            : null,
      };
    },
    render: (d: {
      symbol: string;
      locale: string;
      donut: { label: string; value: number; href?: string }[];
      redemptionNote: string | null;
    }) => (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <DonutView data={d.donut} valuePrefix={d.symbol} locale={d.locale} empty="No sales in this period." />
        {d.redemptionNote && (
          <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{d.redemptionNote}</div>
        )}
      </div>
    ),
  },

  "orders.topCustomers": {
    href: salesHref({ view: "buyers" }),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await ledger(ctx);
      const fallbackHref = buildSalesDrillHref({
        range: ctx.range,
        tab: ctx.tabIndex,
        view: "buyers",
      });
      return topSalesCustomers(cur.sales, 8).map((c) => ({
        label: c.clientName,
        value: c.netCents,
        display: `${tl.formatCentsExact(c.netCents)} (${c.count})`,
        href: c.clientId != null ? `/clients/${c.clientId}` : fallbackHref,
      }));
    },
    render: (rows: { label: string; value: number; display: string; href: string }[]) => (
      <BarListView rows={rows} empty="No customer sales in this period." />
    ),
  },

  "orders.recentSales": {
    href: salesHref(),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await ledger(ctx);
      const rows: SalesLedgerRowView[] = cur.sales.slice(0, 15).map((s) => ({
        id: s.id,
        dateLabel: tl.formatShortDay(s.atMs),
        timeLabel: formatTimeLocal(s.atMs, tl.locale, tl.timeZone),
        clientId: s.clientId,
        clientName: s.clientName,
        itemLabel: s.itemLabel,
        itemHref: buildSalesDrillHref({
          range: ctx.range,
          tab: ctx.tabIndex,
          category: s.category,
          item: itemGroupLabel(s),
        }),
        categoryLabel: SALE_CATEGORY_SINGULAR[s.category],
        paymentTypeLabel: SALE_PAYMENT_TYPE_LABELS[s.paymentType],
        isRecurring: s.paymentType === "recurring",
        paymentRailLabel: SALE_PAYMENT_RAIL_LABELS[s.paymentRail],
        amountLabel:
          s.state === "refunded"
            ? tl.formatCentsExact(s.grossCents)
            : tl.formatCentsExact(s.netCents),
        refundNote:
          s.state === "refunded"
            ? "Refunded"
            : s.state === "partially_refunded"
              ? `Refunded ${tl.formatCentsExact(s.refundedCents)}`
              : null,
        state: s.state,
      }));
      return {
        rows,
        totalCount: cur.sales.length,
        moreHref: buildSalesDrillHref({ range: ctx.range, tab: ctx.tabIndex }),
      };
    },
    render: (d: { rows: SalesLedgerRowView[]; totalCount: number; moreHref: string }) => (
      <SalesLedgerView
        rows={d.rows}
        totalCount={d.totalCount}
        moreHref={d.moreHref}
        moreLabel="Open full sales drill-down"
        empty="No customer sales recorded in this period."
      />
    ),
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<OrdersKey, WidgetImpl<any>>;
