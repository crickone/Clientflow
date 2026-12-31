import "server-only";

import { BarListView } from "@/components/dashboard/views/BarListView";
import { kpi } from "@/components/dashboard/views/kpi";
import { SeriesChart } from "@/components/dashboard/views/SeriesChart";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { agentLabel, dailySpendSeries, mediaBreakdown, projectedMonthEnd, shortModel, topPairs } from "../metrics/ai";
import {
  agentRunCounts,
  capCents,
  monthKeyAt,
  overAllowance,
  spentThisMonth,
  usageByAgent,
  usageByModel,
  usageRows,
} from "../metrics/aiQueries";
import { deltaPct } from "../range";
import type { WidgetCtx, WidgetImpl } from "../types";
import { cached } from "./cache";
import type { AiKey } from "./keys";

const month = (ctx: WidgetCtx) => monthKeyAt(ctx.now.getTime());
const rows = (ctx: WidgetCtx) => cached(ctx, "ai.rows", () => usageRows(ctx.tenantId, month(ctx)));
const empty = "No AI spend recorded this month.";

export const AI_WIDGETS = {
  "ai.spendVsCap": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      const spent = spentThisMonth(ctx.tenantId, month(ctx));
      const cap = capCents(ctx.tenantId);
      return { spent, cap, over: overAllowance(ctx.tenantId), display: `${tl.formatCents(spent)} of ${tl.formatCents(cap)}` };
    },
    render: (d: { spent: number; cap: number; over: boolean; display: string }) => (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <BarListView rows={[{ label: "AI spend", value: d.spent, display: d.display }]} max={d.cap} empty="" />
        {d.over && <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Over the free allowance</div>}
      </div>
    ),
  },
  "ai.projected": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      const spent = spentThisMonth(ctx.tenantId, month(ctx));
      const projected = projectedMonthEnd(spent, ctx.now.getTime());
      const cap = capCents(ctx.tenantId);
      return { value: tl.formatCents(projected), sub: `of ${tl.formatCents(cap)} allowance`, accent: projected > cap };
    },
    render: kpi,
  },
  "ai.agentRuns": {
    href: "/adonis",
    async load(ctx) {
      const cur = agentRunCounts(ctx.range.fromMs, ctx.range.toMs);
      const prev = agentRunCounts(ctx.previous.fromMs, ctx.previous.toMs);
      return {
        value: String(cur.total),
        sub: `${ctx.range.label}, ${cur.errors} ${cur.errors === 1 ? "error" : "errors"}`,
        delta: deltaPct(cur.total, prev.total),
      };
    },
    render: kpi,
  },
  "ai.byAgent": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      return Object.entries(usageByAgent(ctx.tenantId, month(ctx)))
        .map(([k, cents]) => ({ label: agentLabel(k), value: cents, display: tl.formatCents(cents) }))
        .sort((a, b) => b.value - a.value);
    },
    render: (r: { label: string; value: number; display: string }[]) => <BarListView rows={r} empty={empty} />,
  },
  "ai.byModel": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      return usageByModel(ctx.tenantId, month(ctx)).map((m) => ({ label: shortModel(m.model), value: m.cents, display: tl.formatCents(m.cents) }));
    },
    render: (r: { label: string; value: number; display: string }[]) => <BarListView rows={r} empty={empty} />,
  },
  "ai.dailySpend": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      const days = dailySpendSeries(await rows(ctx), month(ctx));
      const total = days.reduce((s, d) => s + d.cents, 0);
      return { currency: tl.currency, total, data: days.map((d) => ({ label: d.label, Spend: Math.round(d.cents) / 100 })) };
    },
    render: (d: { currency: string; total: number; data: Record<string, string | number>[] }) =>
      d.total === 0 ? (
        <div style={{ padding: "16px 0", color: "var(--text-tertiary)", fontSize: 14 }}>{empty}</div>
      ) : (
        <SeriesChart data={d.data} xKey="label" kind="bar" series={[{ key: "Spend", label: `Spend (${d.currency})` }]} />
      ),
  },
  "ai.topDrivers": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      return topPairs(await rows(ctx), 5).map((p) => ({ ...p, display: tl.formatCents(p.value) }));
    },
    render: (r: { label: string; sub: string; value: number; display: string }[]) => <BarListView rows={r} empty={empty} />,
  },
  "ai.mediaSpend": {
    href: "/agents",
    async load(ctx) {
      const tl = getTenantLocale();
      return mediaBreakdown(await rows(ctx)).map((m) => ({ ...m, display: tl.formatCents(m.value) }));
    },
    render: (r: { label: string; value: number; display: string }[]) => (
      <BarListView rows={r} empty="No image, video or audio spend this month." />
    ),
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<AiKey, WidgetImpl<any>>;
