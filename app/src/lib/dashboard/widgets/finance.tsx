import "server-only";

import { BarListView } from "@/components/dashboard/views/BarListView";
import { DonutView } from "@/components/dashboard/views/DonutView";
import { kpi } from "@/components/dashboard/views/kpi";
import { RowList } from "@/components/dashboard/views/RowList";
import { SeriesChart } from "@/components/dashboard/views/SeriesChart";
import { getTenantLocale } from "@/lib/locale/regionStore";
import {
  churnPct,
  gainedLostByBucket,
  redemptionSummary,
  revenueByBucket,
  revenueMethodTotals,
  revenueSummary,
  windowEndIso,
} from "../metrics/finance";
import {
  churnCounts,
  membershipEvents,
  packageUse,
  receivedIn,
  renewalsBetween,
  revenueByService,
  topSpenders,
  voucherStats,
} from "../metrics/financeQueries";
import { seriesBuckets, shortDay } from "../metrics/stats";
import { deltaPct } from "../range";
import type { WidgetCtx, WidgetImpl } from "../types";
import { cached } from "./cache";
import type { FinanceKey } from "./keys";
import { moneyHref } from "../moneyHref";

const payments = (ctx: WidgetCtx, previous = false) => {
  const r = previous ? ctx.previous : ctx.range;
  return cached(ctx, `finance.payments:${r.fromIso}:${r.toIso}`, () => receivedIn(r.fromIso, r.toIso));
};

const noData = (text: string) => (
  <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 14 }}>{text}</div>
);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const FINANCE_WIDGETS = {
  "finance.revenue": {
    href: moneyHref("payments"),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = revenueSummary(await payments(ctx));
      const prev = revenueSummary(await payments(ctx, true));
      return {
        value: tl.formatMajor(cur.total),
        sub: `${plural(cur.count, "payment or voucher sale", "payments and voucher sales")}, excluding redemptions`,
        delta: deltaPct(cur.total, prev.total),
        accent: cur.total > 0,
      };
    },
    render: kpi,
  },
  "finance.avgSpend": {
    href: moneyHref("clients"),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = revenueSummary(await payments(ctx));
      const prev = revenueSummary(await payments(ctx, true));
      if (cur.clients === 0) return { value: "No payments", sub: ctx.range.label };
      const avg = cur.clientTotal / cur.clients;
      const prevAvg = prev.clients > 0 ? prev.clientTotal / prev.clients : 0;
      return {
        value: tl.formatMajor(avg),
        sub: `across ${plural(cur.clients, "client", "clients")}`,
        delta: deltaPct(avg, prevAvg),
      };
    },
    render: kpi,
  },
  "finance.revenueTrend": {
    href: moneyHref("payments"),
    async load(ctx) {
      const tl = getTenantLocale();
      const [cur, prev] = await Promise.all([payments(ctx), payments(ctx, true)]);
      const buckets = seriesBuckets(ctx.range.fromMs, ctx.range.toMs);
      const prevBuckets = seriesBuckets(ctx.previous.fromMs, ctx.previous.toMs);
      const now = revenueByBucket(cur, buckets);
      const before = revenueByBucket(prev, prevBuckets);
      return {
        currency: tl.currency,
        data: buckets.map((b, i) => ({ label: b.label, Payments: now[i], Previous: before[i] ?? 0 })),
      };
    },
    render: (d: { currency: string; data: { label: string; Payments: number; Previous: number }[] }) =>
      d.data.every((r) => r.Payments === 0 && r.Previous === 0) ? (
        noData("No payments in this period.")
      ) : (
        <SeriesChart
          data={d.data}
          xKey="label"
          kind="bar"
          series={[
            { key: "Payments", label: `Payments (${d.currency})` },
            { key: "Previous", label: `Previous period (${d.currency})`, color: "var(--text-tertiary)" },
          ]}
        />
      ),
  },
  "finance.byMethod": {
    href: moneyHref("payments"),
    async load(ctx) {
      const tl = getTenantLocale();
      const rows = await payments(ctx);
      const redemptions = redemptionSummary(rows);
      return {
        symbol: tl.symbol,
        locale: tl.locale,
        data: revenueMethodTotals(rows),
        redemptionNote:
          redemptions.count > 0
            ? `${plural(redemptions.count, "voucher or package redemption", "voucher and package redemptions")} (${tl.formatMajor(redemptions.total)}) excluded from total`
            : null,
      };
    },
    render: (d: { symbol: string; locale: string; data: { label: string; value: number }[]; redemptionNote: string | null }) => (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <DonutView data={d.data} valuePrefix={d.symbol} locale={d.locale} empty="No payments in this period." />
        {d.redemptionNote && (
          <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{d.redemptionNote}</div>
        )}
      </div>
    ),
  },
  "finance.topClients": {
    href: moneyHref("clients"),
    async load(ctx) {
      const tl = getTenantLocale();
      const rows = await topSpenders(await payments(ctx), 8);
      return rows.map((r) => ({ label: r.name, value: r.total, display: tl.formatMajor(r.total), href: `/clients/${r.clientId}` }));
    },
    render: (rows: { label: string; value: number; display: string; href: string }[]) => (
      <BarListView rows={rows} empty="No payments in this period." />
    ),
  },
  "finance.vouchers": {
    href: "/vouchers",
    async load(ctx) {
      const tl = getTenantLocale();
      const v = await voucherStats(ctx.range.fromIso, ctx.range.toIso, tl.localDay(ctx.now.getTime()));
      if (v.outstanding === 0 && v.soldCount === 0 && v.redeemedCount === 0) return [];
      return [
        { label: "Outstanding balance", value: v.outstanding, display: tl.formatMajor(v.outstanding) },
        { label: `Sold (${v.soldCount})`, value: v.soldValue, display: tl.formatMajor(v.soldValue) },
        { label: `Redeemed (${v.redeemedCount})`, value: v.redeemedValue, display: tl.formatMajor(v.redeemedValue) },
      ];
    },
    render: (rows: { label: string; value: number; display: string }[]) =>
      rows.length === 0 ? (
        noData("No gift vouchers outstanding, sold or redeemed.")
      ) : (
        <BarListView rows={rows} empty="No gift vouchers outstanding, sold or redeemed." />
      ),
  },
  "finance.byService": {
    href: moneyHref("services"),
    async load(ctx) {
      const tl = getTenantLocale();
      const rows = await revenueByService(ctx.range.fromIso, ctx.range.toIso, 8);
      return rows.map((r) => ({ ...r, display: tl.formatMajor(r.value) }));
    },
    render: (rows: { label: string; value: number; display: string }[]) => (
      <BarListView rows={rows} empty="No completed appointments with a price in this period." />
    ),
  },
  "finance.packages": {
    href: moneyHref("packages"),
    async load(ctx) {
      const u = await packageUse();
      const base = moneyHref("packages")(ctx);
      return { ...u, baseHref: base };
    },
    render: (u: Awaited<ReturnType<typeof packageUse>> & { baseHref: string }) =>
      u.activeCount === 0 ? (
        noData("No active packages.")
      ) : (
        <BarListView
          rows={[
            { label: "Average use", value: u.avgPct, display: `${u.avgPct}%`, href: u.baseHref },
            { label: "Sessions used", value: u.used, display: `${u.used} of ${u.sold} sold`, href: `${u.baseHref}&filter=used` },
            { label: "Stalled packages", value: u.stalled, display: String(u.stalled), href: `${u.baseHref}&filter=stalled` },
          ]}
          empty="No active packages."
        />
      ),
  },
  "finance.churn": {
    href: "/memberships",
    async load(ctx) {
      const cur = churnCounts(ctx.range.fromMs, ctx.range.toMs);
      const prev = churnCounts(ctx.previous.fromMs, ctx.previous.toMs);
      const p = churnPct(cur.ended, cur.activeAtStart);
      const pp = churnPct(prev.ended, prev.activeAtStart);
      return {
        value: p === null ? "No members at the start" : `${p}%`,
        sub: `${cur.ended} ended of ${cur.activeAtStart} active at the start`,
        delta: p !== null && pp !== null ? deltaPct(p, pp) : null,
        goodWhen: "down" as const,
      };
    },
    render: kpi,
  },
  "finance.membersGainedLost": {
    href: "/memberships",
    async load(ctx) {
      const ev = membershipEvents(ctx.range.fromMs, ctx.range.toMs);
      return gainedLostByBucket(ev.created, ev.ended, seriesBuckets(ctx.range.fromMs, ctx.range.toMs));
    },
    render: (data: { label: string; Gained: number; Lost: number }[]) =>
      data.every((r) => r.Gained === 0 && r.Lost === 0) ? (
        noData("No memberships started or ended in this period.")
      ) : (
        <SeriesChart
          data={data}
          xKey="label"
          kind="bar"
          series={[
            { key: "Gained", label: "Gained" },
            { key: "Lost", label: "Lost", color: "var(--text-tertiary)" },
          ]}
        />
      ),
  },
  "finance.renewals": {
    href: "/memberships",
    async load(ctx) {
      const tl = getTenantLocale();
      const from = tl.localDay(ctx.now.getTime());
      const list = await renewalsBetween(from, windowEndIso(from, 14), 10);
      return list.map((r) => ({
        id: r.id,
        primary: r.client,
        secondary: `${r.plan}, ${tl.formatCents(r.amountCents)}`,
        meta: shortDay(r.date),
        href: `/clients/${r.clientId}`,
      }));
    },
    render: (rows) => <RowList rows={rows} empty="No renewals due in the next 14 days." />,
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<FinanceKey, WidgetImpl<any>>;
