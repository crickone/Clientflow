import "server-only";

import { BarListView } from "@/components/dashboard/views/BarListView";
import { DonutView } from "@/components/dashboard/views/DonutView";
import { kpi } from "@/components/dashboard/views/kpi";
import { SeriesChart } from "@/components/dashboard/views/SeriesChart";
import {
  VoucherActivityView,
  type VoucherActivityRowView,
} from "@/components/dashboard/views/VoucherActivityView";
import { getTenantLocale } from "@/lib/locale/regionStore";
import {
  boughtVsRedeemedByBucket,
  mergeVoucherActivity,
  summarizeVoucherPeriod,
  summarizeVoucherStanding,
  voucherSalesByChannel,
} from "../metrics/vouchers";
import { loadVoucherPeriod, loadVoucherStanding } from "../metrics/vouchersQueries";
import { seriesBuckets } from "../metrics/stats";
import { deltaPct } from "../range";
import { buildSalesDrillHref } from "../salesHref";
import type { WidgetCtx, WidgetImpl } from "../types";
import { cached } from "./cache";
import type { VouchersKey } from "./keys";

const period = (ctx: WidgetCtx, previous = false) => {
  const r = previous ? ctx.previous : ctx.range;
  return cached(ctx, `vouchers.period:${r.fromIso}:${r.toIso}`, async () =>
    loadVoucherPeriod(r.fromIso, r.toIso),
  );
};

const standing = (ctx: WidgetCtx) =>
  cached(ctx, "vouchers.standing", async () => loadVoucherStanding());

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function formatTimeLocal(ms: number, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(ms));
}

export const VOUCHERS_WIDGETS = {
  "vouchers.sold": {
    href: (ctx) =>
      buildSalesDrillHref({
        range: ctx.range,
        view: "categories",
        category: "gift_voucher",
      }),
    async load(ctx) {
      const tl = getTenantLocale();
      const [cur, prev] = await Promise.all([period(ctx), period(ctx, true)]);
      const s = summarizeVoucherPeriod(cur.sales, cur.redemptions);
      const p = summarizeVoucherPeriod(prev.sales, prev.redemptions);
      const parts: string[] = [];
      if (s.deskBoughtCount > 0) parts.push(`${s.deskBoughtCount} desk`);
      if (s.onlineBoughtCount > 0) parts.push(`${s.onlineBoughtCount} online`);
      const channelNote = parts.length > 0 ? ` (${parts.join(", ")})` : "";
      return {
        value: tl.formatCentsExact(s.boughtCents),
        sub: `${plural(s.boughtCount, "voucher bought", "vouchers bought")}${channelNote}`,
        delta: deltaPct(s.boughtCents, p.boughtCents),
        accent: s.boughtCents > 0,
      };
    },
    render: kpi,
  },

  "vouchers.redeemed": {
    href: "/vouchers",
    async load(ctx) {
      const tl = getTenantLocale();
      const [cur, prev] = await Promise.all([period(ctx), period(ctx, true)]);
      const s = summarizeVoucherPeriod(cur.sales, cur.redemptions);
      const p = summarizeVoucherPeriod(prev.sales, prev.redemptions);
      return {
        value: tl.formatCentsExact(s.redeemedCents),
        sub:
          s.redeemedCount > 0
            ? `${plural(s.redeemedCount, "redemption", "redemptions")} in period`
            : `No redemptions in ${ctx.range.label.toLowerCase()}`,
        delta: deltaPct(s.redeemedCents, p.redeemedCents),
      };
    },
    render: kpi,
  },

  "vouchers.outstanding": {
    href: "/dashboard/money/deferred",
    async load(ctx) {
      const tl = getTenantLocale();
      const st = summarizeVoucherStanding(await standing(ctx), tl.localDay(ctx.now.getTime()));
      return {
        value: tl.formatCentsExact(st.outstandingCents),
        sub:
          st.openCount > 0
            ? `${plural(st.openCount, "active voucher", "active vouchers")} still to redeem`
            : "No unredeemed balance",
      };
    },
    render: kpi,
  },

  "vouchers.redemptionRate": {
    href: "/vouchers",
    async load(ctx) {
      const tl = getTenantLocale();
      const st = summarizeVoucherStanding(await standing(ctx), tl.localDay(ctx.now.getTime()));
      if (st.redemptionRatePct === null) {
        return { value: "No vouchers", sub: "None issued yet" };
      }
      return {
        value: `${st.redemptionRatePct}%`,
        sub: `${tl.formatCents(st.redeemedAllTimeCents)} redeemed of ${tl.formatCents(st.issuedCents)} issued`,
      };
    },
    render: kpi,
  },

  "vouchers.boughtVsRedeemedTrend": {
    href: "/vouchers",
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await period(ctx);
      const buckets = seriesBuckets(ctx.range.fromMs, ctx.range.toMs);
      return {
        currency: tl.currency,
        data: boughtVsRedeemedByBucket(cur.sales, cur.redemptions, buckets),
      };
    },
    render: (d: { currency: string; data: { label: string; Bought: number; Redeemed: number }[] }) =>
      d.data.every((r) => r.Bought === 0 && r.Redeemed === 0) ? (
        <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 14 }}>
          No voucher purchases or redemptions in this period.
        </div>
      ) : (
        <SeriesChart
          data={d.data}
          xKey="label"
          kind="bar"
          series={[
            { key: "Bought", label: `Bought (${d.currency})` },
            { key: "Redeemed", label: `Redeemed (${d.currency})`, color: "#34D399" },
          ]}
        />
      ),
  },

  "vouchers.byChannel": {
    href: (ctx) =>
      buildSalesDrillHref({
        range: ctx.range,
        view: "categories",
        category: "gift_voucher",
      }),
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await period(ctx);
      return {
        symbol: tl.symbol,
        locale: tl.locale,
        data: voucherSalesByChannel(cur.sales).map((c) => ({
          label: `${c.label} (${c.count})`,
          value: Math.round(c.cents) / 100,
        })),
      };
    },
    render: (d: { symbol: string; locale: string; data: { label: string; value: number }[] }) => (
      <DonutView
        data={d.data}
        valuePrefix={d.symbol}
        locale={d.locale}
        empty="No gift vouchers sold in this period."
      />
    ),
  },

  "vouchers.statusMix": {
    href: "/vouchers",
    async load(ctx) {
      const tl = getTenantLocale();
      const st = summarizeVoucherStanding(await standing(ctx), tl.localDay(ctx.now.getTime()));
      return st.statusBuckets.map((b) => ({
        label: b.label,
        value: b.valueCents,
        display: `${tl.formatCentsExact(b.valueCents)} (${b.count})`,
        href: "/vouchers",
      }));
    },
    render: (rows: { label: string; value: number; display: string; href: string }[]) => (
      <BarListView rows={rows} empty="No gift vouchers issued yet." />
    ),
  },

  "vouchers.recentActivity": {
    href: "/vouchers",
    async load(ctx) {
      const tl = getTenantLocale();
      const cur = await period(ctx);
      const totalCount =
        cur.sales.filter((s) => s.amountCents > 0).length +
        cur.redemptions.filter((r) => r.amountCents > 0).length;
      const rows: VoucherActivityRowView[] = mergeVoucherActivity(cur.sales, cur.redemptions, 15).map(
        (r) => ({
          id: r.id,
          kind: r.kind,
          dateLabel: tl.formatShortDay(r.atMs),
          timeLabel: formatTimeLocal(r.atMs, tl.locale, tl.timeZone),
          code: r.code,
          personName: r.personName,
          clientId: r.clientId,
          detail: r.detail,
          amountLabel: tl.formatCentsExact(r.amountCents),
        }),
      );
      return { rows, totalCount };
    },
    render: (d: { rows: VoucherActivityRowView[]; totalCount: number }) => (
      <VoucherActivityView
        rows={d.rows}
        totalCount={d.totalCount}
        empty="No gift voucher purchases or redemptions in this period."
      />
    ),
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<VouchersKey, WidgetImpl<any>>;
