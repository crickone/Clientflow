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
import { NeedsAttentionView } from "@/components/dashboard/views/NeedsAttentionView";
import { MonthStrip, type MonthFigure, type MonthFigureBreakdownRow } from "@/components/dashboard/views/MonthStrip";
import { moneyReceivedBetween } from "@/lib/money/received";
import { countWaitingLeads } from "@/lib/firstContact";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { TodaysScheduleView } from "@/components/dashboard/views/TodaysScheduleView";
import { depositStatusByAppointment } from "@/lib/appointments/lifecycle";
import { getGymDashboard } from "@/lib/dashboard";
import { db, schema } from "@/lib/db";
import { defaultPipelineId } from "@/lib/pipeline/pipelineRepo";
import {
  dashboardKpis,
  getTherapyMap,
  listAppointmentsForDate,
  prepaidOutstanding,
  recentActivity,
} from "@/lib/queries";
import { relativeTime } from "@/lib/utils";
import type { OverviewKey } from "./keys";
import { cached } from "./cache";
import { deltaPct } from "../range";
import { bucketIndex, seriesBuckets } from "../metrics/stats";
import { receivedByDay } from "../metrics/financeQueries";
import { unreadMessages } from "../metrics/communicationQueries";
import { moneyHref } from "../moneyHref";
import type { WidgetCtx, WidgetImpl } from "../types";

const kpis = (ctx: WidgetCtx) => cached(ctx, "dashboardKpis", () => dashboardKpis(ctx.now));

/**
 * Money received today (lib/money/received, as Reports' cashReport): cash,
 * card and bank transfer payments plus gift vouchers sold. Voucher and
 * package redemptions are left out, so a voucher sold and spent the same day
 * counts once.
 */
async function todayCash(ctx: WidgetCtx): Promise<number> {
  return (await kpis(ctx)).todaysCash;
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

function localHHMM(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const h = parts.find((p) => p.type === "hour")?.value ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${h === "24" ? "00" : h}:${m}`;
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
      const tl = getTenantLocale();
      const k = await kpis(ctx);
      return { value: tl.formatMajor(k.todaysEarnings), sub: "From sessions completed today" };
    },
    render: kpi,
  },
  "overview.cashToday": {
    href: moneyHref("cash"),
    async load(ctx) {
      const tl = getTenantLocale();
      return { value: tl.formatMajor(await todayCash(ctx)), sub: "Cash, card and bank transfer today, plus gift vouchers sold" };
    },
    render: kpi,
  },
  "overview.deferredRevenue": {
    href: moneyHref("deferred"),
    async load(ctx) {
      const tl = getTenantLocale();
      return { value: tl.formatMajor(prepaidOutstanding(tl.localDay(ctx.now.getTime()))), sub: "Unused credits and open vouchers" };
    },
    render: kpi,
  },
  "overview.activeClients": {
    label: (ctx) => `Active ${ctx.vocab.members.toLowerCase()}`,
    href: "/clients",
    async load(ctx) {
      const k = await kpis(ctx);
      return { value: String(k.activeClients), sub: "Active in the last 90 days" };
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
      const tl = getTenantLocale();
      const today = tl.localDay(ctx.now.getTime());
      const [todays, therapyMap] = await Promise.all([listAppointmentsForDate(today), getTherapyMap()]);
      const ids = [...new Set(todays.map((a) => a.clientId))];
      const depositMap = depositStatusByAppointment(todays);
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
      return {
        nowHHMM: localHHMM(ctx.now, tl.timeZone),
        items: todays.map((a) => {
          const therapyIds: number[] = JSON.parse(a.therapyIds || "[]");
          const therapies = therapyIds.map((id) => therapyMap.get(id)).filter((t) => !!t);
          const dep = depositMap.get(a.id) ?? { isPartial: false, totalEur: a.totalPriceEur, paidEur: 0, balanceDueEur: a.totalPriceEur };
          return {
            id: a.id,
            startTime: a.startTime,
            endTime: a.endTime ?? "",
            // Only used when the row has no end time: the treatments' lengths added up.
            durationMinutes: therapies.reduce((n, t) => n + (t.defaultDurationMinutes ?? 0), 0),
            status: a.status,
            clientName: clients.get(a.clientId) ?? "Unknown client",
            therapies: therapies.map((t) => ({ id: t.id, name: t.name, colourHex: t.colourHex })),
            depositBalanceDueEur: dep.isPartial ? dep.balanceDueEur : 0,
          };
        }),
      };
    },
    label: (ctx) => `${ctx.vocab.bookings} today`,
    render: (d, ctx) => (
      <TodaysScheduleView
        items={d.items}
        nowHHMM={d.nowHHMM}
        words={{ bookings: ctx.vocab.bookings, service: ctx.vocab.service }}
      />
    ),
  },
  "overview.moneyToday": {
    async load(ctx): Promise<MonthFigure[]> {
      // The money tile's three figures and links, in one row. The catalog
      // marks it financial, so staff see it only when money figures are
      // shown to them (as the money tile).
      const tl = getTenantLocale();
      const today = tl.localDay(ctx.now.getTime());
      const [k, todaysAppts, therapyMap] = await Promise.all([
        kpis(ctx),
        listAppointmentsForDate(today),
        getTherapyMap(),
      ]);

      const completed = todaysAppts.filter((a) => a.status === "completed");
      const clientIds = [...new Set(completed.map((a) => a.clientId))];
      const clientNames = new Map(
        clientIds.length
          ? db
              .select({ id: schema.clients.id, firstName: schema.clients.firstName, lastName: schema.clients.lastName })
              .from(schema.clients)
              .where(inArray(schema.clients.id, clientIds))
              .all()
              .map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()] as const)
          : [],
      );

      const MAX_HOVER_ROWS = 8;
      const deliveredRows: MonthFigureBreakdownRow[] = completed.slice(0, MAX_HOVER_ROWS).map((a) => {
        const tids: number[] = JSON.parse(a.therapyIds || "[]");
        const tNames = tids
          .map((id) => therapyMap.get(id)?.name)
          .filter(Boolean)
          .join(", ");
        return {
          label: `${a.startTime} · ${clientNames.get(a.clientId) ?? "Client"}`,
          meta: tNames || undefined,
          value: tl.formatMajor(a.totalPriceEur),
        };
      });
      if (completed.length > MAX_HOVER_ROWS) {
        const extra = completed.length - MAX_HOVER_ROWS;
        const extraSum = completed.slice(MAX_HOVER_ROWS).reduce((sum, a) => sum + a.totalPriceEur, 0);
        deliveredRows.push({
          label: `+${extra} more completed`,
          meta: "Click to view full breakdown",
          value: tl.formatMajor(extraSum),
        });
      }

      const cashToday = moneyReceivedBetween(today, today);
      const cashRows: MonthFigureBreakdownRow[] = [];
      if (cashToday.paymentsTotal > 0) {
        cashRows.push({
          label: "Desk & treatment payments",
          meta: "Cash, card & bank transfer",
          value: tl.formatMajor(cashToday.paymentsTotal),
        });
      }
      if (cashToday.voucherSalesTotal > 0) {
        const deskVouchers = Math.round((cashToday.voucherSalesTotal - cashToday.onlineVoucherTotal) * 100) / 100;
        if (deskVouchers > 0) {
          cashRows.push({
            label: "Gift vouchers sold at desk",
            value: tl.formatMajor(deskVouchers),
          });
        }
        if (cashToday.onlineVoucherTotal > 0) {
          cashRows.push({
            label: "Gift vouchers sold online",
            value: tl.formatMajor(cashToday.onlineVoucherTotal),
          });
        }
      }

      return [
        {
          label: "Treatments delivered",
          value: tl.formatMajor(k.todaysEarnings),
          sub: "Sessions completed today",
          href: "/dashboard/money/services?range=today",
          breakdown: {
            title: "Completed today",
            rows: deliveredRows,
            empty: "No appointments marked completed yet today.",
            footer: "Value of completed sessions today, whether paid today, prepaid earlier, or via a package.",
          },
        },
        {
          label: "Cash taken",
          value: tl.formatMajor(cashToday.total),
          sub: "Cash, card, transfer and vouchers sold today",
          href: "/dashboard/money/payments?range=today",
          breakdown: {
            title: "Money received today",
            rows: cashRows,
            empty: "No payments or voucher sales recorded yet today.",
            footer: "Actual money taken today. Excludes prepaid package and voucher redemptions.",
          },
        },
        {
          label: "Deferred revenue",
          value: tl.formatMajor(prepaidOutstanding(today)),
          sub: "Unused credits and open vouchers",
          href: "/dashboard/money/deferred",
        },
      ];
    },
    render: (figures) => <MonthStrip figures={figures} label="Today" />,
  },
  "overview.money": {
    href: "/reports",
    async load(ctx): Promise<StatRow[]> {
      const tl = getTenantLocale();
      const k = await kpis(ctx);
      return [
        { label: "Treatments delivered", sub: "Sessions completed today", value: tl.formatMajor(k.todaysEarnings), href: "/dashboard/money/services?range=today" },
        { label: "Cash taken", sub: "Cash, card, transfer and vouchers sold today", value: tl.formatMajor(await todayCash(ctx)), href: "/dashboard/money/payments?range=today" },
        { label: "Deferred revenue", sub: "Unused credits and open vouchers", value: tl.formatMajor(prepaidOutstanding(tl.localDay(ctx.now.getTime()))), href: "/dashboard/money/deferred" },
      ];
    },
    render: (rows) => <StatList rows={rows} />,
  },
  "overview.people": {
    async load(ctx): Promise<StatRow[]> {
      const [k, u] = await Promise.all([kpis(ctx), unread(ctx)]);
      return [
        { label: "New leads", sub: ctx.range.label, value: String(countLeads(ctx.range.fromMs, ctx.range.toMs)), href: "/leads" },
        { label: `Active ${ctx.vocab.members.toLowerCase()}`, sub: "Active in the last 90 days", value: String(k.activeClients), href: "/clients" },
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
      const tl = getTenantLocale();
      const g = await gym(ctx);
      return { value: tl.formatCents(g.mrrCents), sub: "From active memberships" };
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
      const tl = getTenantLocale();
      return {
        classes: (await gym(ctx)).todayClasses,
        dateIso: tl.localDay(ctx.now.getTime()),
        nowHHMM: localHHMM(ctx.now, tl.timeZone),
      };
    },
    render: (d) => (
      <TodaysClassesView classes={d.classes} dateIso={d.dateIso} nowHHMM={d.nowHHMM} />
    ),
  },
  "overview.attention": {
    async load(ctx) {
      // Leads: the board's and the sidebar badge's "waiting" (entry stage,
      // nobody has messaged them, never inbox-only). Messages: the Inbox's
      // unread count, as the Unread messages tile.
      return { leadsWaiting: countWaitingLeads(), unread: (await unread(ctx)).total, tenantId: ctx.tenantId };
    },
    render: (d) => <NeedsAttentionView leadsWaiting={d.leadsWaiting} unread={d.unread} tenantId={d.tenantId} />,
  },
  "overview.thisMonth": {
    async load(ctx): Promise<MonthFigure[]> {
      const g = await gym(ctx);
      const figures: MonthFigure[] = [
        { label: `Active ${ctx.vocab.members.toLowerCase()}`, value: String(g.activeMembers), sub: "On active memberships", href: "/memberships" },
      ];
      // Recurring revenue is a money figure: only for people who may see the Monthly recurring tile.
      if (ctx.canSeeKey?.("overview.mrr")) {
        const tl = getTenantLocale();
        figures.push({ label: "Recurring revenue", value: tl.formatCents(g.mrrCents), sub: "A month, from active memberships", href: "/memberships" });
      }
      figures.push({
        label: "Attendance",
        value: g.attendanceRatePct === null ? "None yet" : `${g.attendanceRatePct}%`,
        sub: "Of bookings attended, last 30 days",
        href: "/attendance",
      });
      return figures;
    },
    render: (figures) => <MonthStrip figures={figures} />,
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
      const tl = getTenantLocale();
      // Money received (lib/money/received), as the finance widgets count it.
      const cur = receivedByDay(ctx.range.fromIso, ctx.range.toIso);
      const prev = receivedByDay(ctx.previous.fromIso, ctx.previous.toIso);
      // For a single-day window ("Today"), fetch the trailing 7-day trend so the
      // chart shows a real week of context with the selected day highlighted.
      let chartSeries = cur.series;
      let highlightDay: string | undefined;
      if (cur.series.length === 1) {
        const endMs = Date.parse(`${ctx.range.toIso}T12:00:00Z`);
        if (Number.isFinite(endMs)) {
          const startIso = new Date(endMs - 6 * 86_400_000).toISOString().slice(0, 10);
          chartSeries = receivedByDay(startIso, ctx.range.toIso).series;
          highlightDay = ctx.range.toIso;
        }
      }
      return {
        series: chartSeries,
        highlightDay,
        total: cur.total,
        totalFormatted: tl.formatMajor(cur.total),
        symbol: tl.symbol,
        locale: tl.locale,
        delta: deltaPct(cur.total, prev.total),
      };
    },
    render: (d, ctx) =>
      d.total === 0 && !d.series.some((p: { total: number }) => p.total > 0) ? (
        <WidgetEmpty text="No money received in this period." icon={Euro} />
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <KpiTile value={d.totalFormatted} sub={ctx.range.label} delta={d.delta} />
            {d.highlightDay && (
              <span
                style={{
                  fontFamily: "var(--font-mono), monospace",
                  fontSize: 10.5,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  color: "var(--text-tertiary)",
                }}
              >
                7-day context
              </span>
            )}
          </div>
          <div style={{ marginTop: 12 }}>
            <RevenueBars data={d.series} highlightDay={d.highlightDay} currencySymbol={d.symbol} locale={d.locale} />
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
      const tl = getTenantLocale();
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
        meta: r.when.toLocaleString(tl.locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tl.timeZone }),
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
