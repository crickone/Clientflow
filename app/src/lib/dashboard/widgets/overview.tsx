import "server-only";

import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { Activity, CalendarClock, Euro, Workflow } from "lucide-react";

import { RevenueBars } from "@/components/charts/RevenueBars";
import { KpiTile } from "@/components/dashboard/views/KpiTile";
import { kpi } from "@/components/dashboard/views/kpi";
import { RowList } from "@/components/dashboard/views/RowList";
import { StatList, type StatRow } from "@/components/dashboard/views/StatList";
import { DailyBrief } from "@/components/dashboard/DailyBrief";
import { StageBars } from "@/components/dashboard/views/StageBars";
import { WidgetEmpty } from "@/components/dashboard/views/WidgetEmpty";
import { TodaysClassesView } from "@/components/dashboard/views/TodaysClassesView";
import { TodaysScheduleView } from "@/components/dashboard/views/TodaysScheduleView";
import { getGymDashboard } from "@/lib/dashboard";
import { db, schema } from "@/lib/db";
import { defaultPipelineId } from "@/lib/pipeline/pipelineRepo";
import {
  dashboardKpis,
  getTherapyMap,
  listAppointmentsForDate,
  prepaidOutstanding,
  recentActivity,
  revenueSeries,
} from "@/lib/queries";
import { formatEur, relativeTime } from "@/lib/utils";
import type { OverviewKey } from "./keys";
import { cached } from "./cache";
import { deltaPct, resolveRange } from "../range";
import { fillDays } from "../series";
import { bucketIndex, dublinIso, seriesBuckets } from "../metrics/stats";
import { sumAmounts } from "../metrics/breakdown";
import { paymentLines } from "../metrics/breakdownQueries";
import { unreadMessages } from "../metrics/communicationQueries";
import { moneyHref } from "../moneyHref";
import type { WidgetCtx, WidgetImpl } from "../types";

export { fillDays };

const kpis = (ctx: WidgetCtx) => cached(ctx, "dashboardKpis", dashboardKpis);

/** Every payment and voucher sold on the day, as the Cash today breakdown lists them. */
function todayCash(ctx: WidgetCtx): number {
  const r = resolveRange("today", ctx.now);
  return sumAmounts(paymentLines(r.fromIso, r.toIso));
}
const gym = (ctx: WidgetCtx) => cached(ctx, "gymDashboard", getGymDashboard);
/** Once per dashboard render: the People row and the KPI tile both show it. */
const unread = (ctx: WidgetCtx) => cached(ctx, "unreadMessages", () => unreadMessages(ctx.tenantId));

function countLeads(fromMs: number, toMs: number): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.leads)
    .where(and(gte(schema.leads.createdAt, new Date(fromMs)), lt(schema.leads.createdAt, new Date(toMs)), eq(schema.leads.inboxOnly, false)))
    .get();
  return Number(row?.n ?? 0);
}

/** New leads per bucket across the range, for the tile's sparkline. */
function leadSpark(fromMs: number, toMs: number): number[] {
  const buckets = seriesBuckets(fromMs, toMs);
  const out = new Array<number>(buckets.length).fill(0);
  const rows = db
    .select({ at: schema.leads.createdAt })
    .from(schema.leads)
    .where(and(gte(schema.leads.createdAt, new Date(fromMs)), lt(schema.leads.createdAt, new Date(toMs)), eq(schema.leads.inboxOnly, false)))
    .all();
  for (const r of rows) {
    const i = r.at ? bucketIndex(buckets, r.at.getTime()) : -1;
    if (i >= 0) out[i]++;
  }
  return out;
}

export const OVERVIEW_WIDGETS = {
  "overview.todaysBookings": {
    label: (ctx) => `Today's ${ctx.vocab.bookings.toLowerCase()}`,
    href: "/appointments",
    async load(ctx) {
      const k = await kpis(ctx);
      return { value: String(k.todaysCount), sub: `${k.confirmed} confirmed, ${k.pending} pending` };
    },
    render: kpi,
  },
  "overview.todaysEarnings": {
    href: moneyHref("services"),
    async load(ctx) {
      const k = await kpis(ctx);
      return { value: formatEur(k.todaysEarnings), sub: "From sessions completed today" };
    },
    render: kpi,
  },
  "overview.cashToday": {
    href: moneyHref("cash"),
    async load(ctx) {
      return { value: formatEur(todayCash(ctx)), sub: "All payments today, including vouchers and packages, and gift vouchers sold" };
    },
    render: kpi,
  },
  "overview.deferredRevenue": {
    href: moneyHref("deferred"),
    async load(ctx) {
      return { value: formatEur(prepaidOutstanding(dublinIso(ctx.now.getTime()))), sub: "Unused credits and open vouchers" };
    },
    render: kpi,
  },
  "overview.activeClients": {
    label: (ctx) => `Active ${ctx.vocab.members.toLowerCase()}`,
    href: "/clients",
    async load(ctx) {
      const k = await kpis(ctx);
      return { value: String(k.activeClients), sub: "Visited in the last 90 days" };
    },
    render: kpi,
  },
  "overview.plansExpiring": {
    label: (ctx) => `${ctx.vocab.plans} expiring`,
    href: "/packages",
    async load(ctx) {
      const k = await kpis(ctx);
      return { value: String(k.expiringSoon), sub: "In the next 30 days", accent: k.expiringSoon > 0 };
    },
    render: kpi,
  },
  "overview.todaysSchedule": {
    href: "/appointments/new",
    async load(ctx) {
      const today = ctx.now.toISOString().slice(0, 10);
      const [todays, therapyMap] = await Promise.all([listAppointmentsForDate(today), getTherapyMap()]);
      const ids = [...new Set(todays.map((a) => a.clientId))];
      const clients = new Map(
        ids.length
          ? db
              .select({ id: schema.clients.id, firstName: schema.clients.firstName, lastName: schema.clients.lastName })
              .from(schema.clients)
              .where(inArray(schema.clients.id, ids))
              .all()
              .map((c) => [c.id, `${c.firstName} ${c.lastName}`] as const)
          : [],
      );
      return todays.map((a) => {
        const therapyIds: number[] = JSON.parse(a.therapyIds || "[]");
        return {
          id: a.id,
          startTime: a.startTime,
          status: a.status,
          clientName: clients.get(a.clientId) ?? "Unknown client",
          therapies: therapyIds
            .map((id) => therapyMap.get(id))
            .filter(Boolean)
            .map((t) => ({ id: t!.id, name: t!.name, colourHex: t!.colourHex })),
        };
      });
    },
    render: (items, ctx) => (
      <TodaysScheduleView
        items={items}
        empty="Nothing booked today"
        nowHHMM={new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Dublin" }).format(ctx.now)}
        book={{ href: "/appointments/new", label: ctx.vocab.bookCta }}
      />
    ),
  },
  "overview.money": {
    href: "/reports",
    async load(ctx): Promise<StatRow[]> {
      const k = await kpis(ctx);
      return [
        { label: "Earnings", sub: "Sessions completed today", value: formatEur(k.todaysEarnings), href: "/dashboard/money/services?range=today" },
        { label: "Cash taken", sub: "Today, incl. vouchers, packages and vouchers sold", value: formatEur(todayCash(ctx)), href: "/dashboard/money/cash?range=today" },
        { label: "Deferred revenue", sub: "Unused credits and open vouchers", value: formatEur(prepaidOutstanding(dublinIso(ctx.now.getTime()))), href: "/dashboard/money/deferred" },
      ];
    },
    render: (rows) => <StatList rows={rows} />,
  },
  "overview.people": {
    async load(ctx): Promise<StatRow[]> {
      const [k, u] = await Promise.all([kpis(ctx), unread(ctx)]);
      return [
        { label: "New leads", sub: ctx.range.label, value: String(countLeads(ctx.range.fromMs, ctx.range.toMs)), href: "/leads" },
        { label: `Active ${ctx.vocab.members.toLowerCase()}`, sub: "Visited in the last 90 days", value: String(k.activeClients), href: "/clients" },
        { label: "Unread messages", sub: "Email and chats", value: String(u.total), href: "/communication" },
        { label: `${ctx.vocab.plans} expiring`, sub: "Next 30 days", value: String(k.expiringSoon), href: "/packages" },
      ];
    },
    render: (rows) => <StatList rows={rows} />,
  },
  "overview.needsYou": {
    async load(ctx) {
      return ctx.tenantId;
    },
    render: (tenantId) => <DailyBrief tenantId={tenantId} bare />,
  },
  "overview.activeMembers": {
    href: "/memberships",
    async load(ctx) {
      const g = await gym(ctx);
      return { value: String(g.activeMembers), sub: "On active memberships" };
    },
    render: kpi,
  },
  "overview.mrr": {
    href: "/memberships",
    async load(ctx) {
      const g = await gym(ctx);
      return { value: formatEur(g.mrrCents / 100), sub: "From active memberships" };
    },
    render: kpi,
  },
  "overview.classesThisWeek": {
    href: "/timetable",
    async load(ctx) {
      const g = await gym(ctx);
      return { value: String(g.classesThisWeek), sub: "Scheduled" };
    },
    render: kpi,
  },
  "overview.attendance": {
    href: "/attendance",
    async load(ctx) {
      const g = await gym(ctx);
      return { value: g.attendanceRatePct === null ? "None yet" : `${g.attendanceRatePct}%`, sub: "Last 30 days" };
    },
    render: kpi,
  },
  "overview.todaysClasses": {
    href: "/timetable",
    async load(ctx) {
      return (await gym(ctx)).todayClasses;
    },
    render: (classes) => <TodaysClassesView classes={classes} />,
  },
  "overview.newLeads": {
    href: "/leads",
    async load(ctx) {
      const cur = countLeads(ctx.range.fromMs, ctx.range.toMs);
      const prev = countLeads(ctx.previous.fromMs, ctx.previous.toMs);
      return {
        value: String(cur),
        sub: ctx.range.label,
        delta: deltaPct(cur, prev),
        accent: cur > 0,
        spark: leadSpark(ctx.range.fromMs, ctx.range.toMs),
      };
    },
    render: kpi,
  },
  "overview.unreadMessages": {
    href: "/communication",
    async load(ctx) {
      const n = (await unread(ctx)).total;
      return { value: String(n), sub: n === 1 ? "Unread email or chat" : "Unread emails and chats", accent: n > 0 };
    },
    render: kpi,
  },
  "overview.recentActivity": {
    async load() {
      const rows = await recentActivity(10);
      return rows.map((a) => ({ id: a.id, primary: a.message, meta: relativeTime(a.createdAt) }));
    },
    render: (rows) => <RowList rows={rows} empty="No activity yet." emptyIcon={Activity} />,
  },
  "overview.revenueTrend": {
    href: "/reports",
    async load(ctx) {
      const [cur, prev] = await Promise.all([
        revenueSeries(ctx.range.fromIso, ctx.range.toIso),
        revenueSeries(ctx.previous.fromIso, ctx.previous.toIso),
      ]);
      const series = fillDays(cur, ctx.range.fromIso, ctx.range.days);
      const total = series.reduce((s, d) => s + d.total, 0);
      const prevTotal = prev.reduce((s, d) => s + Number(d.total || 0), 0);
      return { series, total, delta: deltaPct(total, prevTotal) };
    },
    render: (d, ctx) =>
      d.total === 0 ? (
        <WidgetEmpty text="No revenue recorded in this period." icon={Euro} />
      ) : (
        <>
          <KpiTile value={formatEur(d.total)} sub={ctx.range.label} delta={d.delta} />
          <div style={{ marginTop: 12 }}>
            <RevenueBars data={d.series} />
          </div>
        </>
      ),
  },
  "overview.pipelineSnapshot": {
    href: "/leads",
    async load() {
      const pid = defaultPipelineId();
      const stages = db
        .select({ id: schema.pipelineStages.id, name: schema.pipelineStages.name })
        .from(schema.pipelineStages)
        .where(eq(schema.pipelineStages.pipelineId, pid))
        .orderBy(asc(schema.pipelineStages.position))
        .all();
      const counts = db
        .select({ stageId: schema.leads.stageId, n: sql<number>`count(*)` })
        .from(schema.leads)
        .where(and(eq(schema.leads.pipelineId, pid), eq(schema.leads.inboxOnly, false)))
        .groupBy(schema.leads.stageId)
        .all();
      const byStage = new Map(counts.map((c) => [c.stageId, Number(c.n)]));
      return stages.map((s) => ({ id: s.id, name: s.name, count: byStage.get(s.id) ?? 0 }));
    },
    render: (stages) => (
      <StageBars
        stages={stages}
        empty="No leads in the pipeline yet."
        emptyIcon={Workflow}
        emptyAction={{ href: "/leads", label: "Open the pipeline" }}
      />
    ),
  },
  "overview.upcomingPosts": {
    href: "/content-studio",
    async load(ctx) {
      const rows = db
        .select({
          id: schema.scheduledPosts.id,
          when: schema.scheduledPosts.scheduledFor,
          name: schema.carouselSets.name,
        })
        .from(schema.scheduledPosts)
        .leftJoin(schema.carouselSets, eq(schema.carouselSets.id, schema.scheduledPosts.carouselSetId))
        .where(and(eq(schema.scheduledPosts.status, "scheduled"), gte(schema.scheduledPosts.scheduledFor, ctx.now)))
        .orderBy(asc(schema.scheduledPosts.scheduledFor))
        .limit(5)
        .all();
      return rows.map((r) => ({
        id: r.id,
        primary: r.name ?? "Untitled post",
        meta: r.when.toLocaleString("en-IE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" }),
      }));
    },
    render: (rows) => (
      <RowList
        rows={rows}
        empty="Nothing scheduled."
        emptyIcon={CalendarClock}
        emptyAction={{ href: "/content-studio", label: "Plan a post" }}
      />
    ),
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<OverviewKey, WidgetImpl<any>>;
