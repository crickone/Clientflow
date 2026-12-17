import Link from "next/link";
import { ArrowRight, CheckCircle2, Plus } from "lucide-react";

import { api } from "@/lib/api";
import { joinProblems } from "@/lib/activitySort";
import { fmtCents, fmtMonthShort } from "@/lib/format";
import { isReconnectAlert } from "@/lib/labels";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { ActivityTable } from "@/components/fleet/ActivityTable";
import { LineChart } from "@/components/charts/LineChart";
import { BarChart } from "@/components/charts/BarChart";
import { Sparkline } from "@/components/charts/Sparkline";
import type { ActivityResponse, AlertsResponse, PlatformAlert, PlatformAnalytics } from "@/lib/types";

/**
 * The fleet board: executive KPIs, what needs the operator right now,
 * weekly activity across every business, and revenue/platform trends.
 *
 * Each of the three fetches is fail-soft on its own while still allowing
 * Next.js redirect errors (e.g. expired session 401 -> /login) to propagate.
 */

export const dynamic = "force-dynamic";

const NEEDS_SHOWN = 8;

async function soft<T>(label: string, p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    const digest = (err as { digest?: unknown } | null)?.digest;
    if (typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest === "DYNAMIC_SERVER_USAGE")) {
      throw err;
    }
    console.error(`[dashboard] ${label} unavailable:`, err);
    return null;
  }
}

function openAlerts(all: PlatformAlert[], now: number): PlatformAlert[] {
  return all
    .filter((a) => a.resolvedAt === null && !(a.snoozedUntil != null && a.snoozedUntil > now))
    .sort((a, b) => (a.level === b.level ? b.openedAt - a.openedAt : a.level === "bad" ? -1 : 1));
}

function Readout({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="readout">
      <span className="readout-label">{label}</span>
      <span className="readout-value">{value}</span>
      {note ? <span className="readout-note">{note}</span> : null}
    </div>
  );
}

export default async function DashboardPage() {
  const [analytics, alertsRes, activity] = await Promise.all([
    soft("analytics", api<PlatformAnalytics>("/analytics", { revalidate: 30, tags: ["fleet"] })),
    soft("alerts", api<AlertsResponse>("/alerts", { revalidate: 60, tags: ["fleet"] })),
    soft("activity", api<ActivityResponse>("/activity", { revalidate: 60, tags: ["fleet"] })),
  ]);

  const now = Date.now();
  const alertList = alertsRes?.alerts ?? [];
  const open = openAlerts(alertList, now);
  const badCount = open.filter((a) => a.level === "bad").length;
  const warnCount = open.length - badCount;
  const dateLabel = new Intl.DateTimeFormat("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Dublin",
  }).format(now);

  // With no alerts feed the problem counts are unknown (null), not zero.
  const views = activity ? joinProblems(activity.rows, alertsRes ? alertList : null, now) : null;
  const knownSales = activity ? activity.rows.filter((r) => r.salesCents7d !== null) : [];
  const salesWeek = knownSales.length > 0 ? knownSales.reduce((sum, r) => sum + (r.salesCents7d ?? 0), 0) : null;
  const growthSeries = analytics ? analytics.platform.gymsByMonth.map((p) => p.total) : [];
  const collectedSeries = analytics ? analytics.platform.collectedByMonth.map((p) => p.cents) : [];

  return (
    <div className="board">
      <PageHeader
        title="Dashboard"
        sub={dateLabel}
        actions={
          <>
            <Link href="/gyms" className="btn btn--secondary btn--md">
              All businesses
            </Link>
            <Link href="/provision" className="btn btn--primary btn--md">
              <Plus size={15} strokeWidth={2} aria-hidden />
              Provision business
            </Link>
          </>
        }
      />

      {/* Top KPI strip */}
      <div className="kpi-grid">
        <Link
          href="/inbox"
          className={`kpi-card${badCount > 0 ? " is-alert" : warnCount > 0 ? " is-warn" : ""}`}
        >
          <div className="kpi-top">
            <span className="kpi-label">Needs attention</span>
            <ArrowRight size={14} style={{ color: "var(--text-tertiary)" }} aria-hidden />
          </div>
          <div className="kpi-main">
            <span
              className="kpi-value"
              style={{ color: badCount > 0 ? "var(--danger)" : warnCount > 0 ? "var(--warning)" : "var(--text-primary)" }}
            >
              {alertsRes ? open.length : "—"}
            </span>
          </div>
          <span className="kpi-sub">
            {!alertsRes
              ? "Alerts unavailable"
              : open.length === 0
                ? "All clear across the fleet"
                : `${badCount} urgent · ${warnCount} to watch`}
          </span>
        </Link>

        <Link href="/gyms" className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Businesses</span>
            <ArrowRight size={14} style={{ color: "var(--text-tertiary)" }} aria-hidden />
          </div>
          <div className="kpi-main">
            <span className="kpi-value">{analytics ? analytics.platform.gyms.total : "—"}</span>
            {growthSeries.length >= 2 && <Sparkline values={growthSeries} width={88} height={28} />}
          </div>
          <span className="kpi-sub">
            {analytics
              ? `${analytics.platform.gyms.paying} paying · ${analytics.platform.gyms.exempt} exempt`
              : "Analytics unavailable"}
          </span>
        </Link>

        <Link href="/gyms?status=active" className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Platform MRR</span>
            <ArrowRight size={14} style={{ color: "var(--text-tertiary)" }} aria-hidden />
          </div>
          <div className="kpi-main">
            <span className="kpi-value">{analytics ? fmtCents(analytics.platform.mrrCents) : "—"}</span>
            {collectedSeries.length >= 2 && <Sparkline values={collectedSeries} width={88} height={28} />}
          </div>
          <span className="kpi-sub">
            {!analytics
              ? "Analytics unavailable"
              : analytics.platform.gyms.paying > 0
                ? `ARR ${fmtCents(analytics.platform.arrCents)}`
                : "Starts when first business pays"}
          </span>
        </Link>

        <Link href="/health" className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Client sales (7d)</span>
            <ArrowRight size={14} style={{ color: "var(--text-tertiary)" }} aria-hidden />
          </div>
          <div className="kpi-main">
            <span className="kpi-value">
              {salesWeek !== null
                ? fmtCents(salesWeek)
                : analytics
                  ? fmtCents(analytics.gyms.revenueCentsThisMonth)
                  : "—"}
            </span>
          </div>
          <span className="kpi-sub">
            {analytics
              ? `${analytics.gyms.activeMembers.toLocaleString("en-IE")} active members · ${fmtCents(analytics.gyms.gmvCentsMonthly)}/mo GMV`
              : "Stripe checkout volume"}
          </span>
        </Link>
      </div>

      {/* Needs you */}
      {!alertsRes ? (
        <Card>
          <div className="need-head">
            <h2 className="card-title">Needs you</h2>
          </div>
          <p className="inbox-empty" style={{ margin: "8px 0 0" }}>
            Couldn&apos;t load alerts. <Link href="/inbox" style={{ color: "var(--accent-ink)" }}>Open the inbox</Link>.
          </p>
        </Card>
      ) : (
        <Card>
          <div className="need-head">
            <div className="need-head-left">
              <h2 className="card-title">Needs you</h2>
              {open.length > 0 && (
                <span className={badCount > 0 ? "need-pill is-bad" : "need-pill"}>{open.length}</span>
              )}
            </div>
            <Link href="/inbox" className="fleet-count">
              Open inbox <ArrowRight size={13} aria-hidden />
            </Link>
          </div>
          {open.length === 0 ? (
            <div className="empty-state" style={{ padding: "22px 16px" }}>
              <span className="empty-state-icon is-ok" aria-hidden>
                <CheckCircle2 size={18} strokeWidth={1.85} />
              </span>
              <p className="empty-state-title">Nothing needs you</p>
              <p className="empty-state-desc">All businesses are clear. Alerts refresh automatically every hour.</p>
            </div>
          ) : (
            <ul className="need-list">
              {open.slice(0, NEEDS_SHOWN).map((a) => (
                <li key={a.id} className={`need-row is-${a.level}`}>
                  <span className="need-dot" aria-hidden />
                  {a.tenantId !== null ? (
                    <Link href={`/gyms/${a.tenantId}`} className="need-biz">
                      {a.tenantName ?? "Business"}
                    </Link>
                  ) : (
                    <span className="need-biz">{a.tenantName ?? "Platform"}</span>
                  )}
                  <span className="need-what">
                    {a.title}
                    {a.detail ? <span className="need-detail"> · {a.detail}</span> : null}
                  </span>
                  <Link
                    href={a.href ?? (a.tenantId !== null ? `/gyms/${a.tenantId}` : "/inbox")}
                    className="btn btn--secondary btn--sm"
                  >
                    {isReconnectAlert(a.key) ? "Reconnect" : "Open"}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {open.length > NEEDS_SHOWN ? (
            <p className="need-more">
              <Link href="/inbox" className="fleet-count">
                View {open.length - NEEDS_SHOWN} more in Inbox <ArrowRight size={13} aria-hidden />
              </Link>
            </p>
          ) : null}
        </Card>
      )}

      {/* This week */}
      <section>
        <div className="section-head">
          <h2 className="board-section-title">This week</h2>
          <Link href="/gyms" className="fleet-count">
            Manage directory <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
        {views ? (
          <Card style={{ padding: "18px 22px" }}>
            <ActivityTable views={views} now={now} />
          </Card>
        ) : (
          <Card>
            <p className="inbox-empty" style={{ margin: 0 }}>Couldn&apos;t load this week&apos;s activity.</p>
          </Card>
        )}
      </section>

      {/* Revenue & platform trends */}
      {analytics ? (
        <Money analytics={analytics} salesWeekCents={salesWeek} />
      ) : (
        <section>
          <div className="section-head">
            <h2 className="board-section-title">Revenue &amp; platform trends</h2>
          </div>
          <Card>
            <p className="inbox-empty" style={{ margin: 0 }}>Couldn&apos;t load analytics.</p>
          </Card>
        </section>
      )}
    </div>
  );
}

function Money({ analytics, salesWeekCents }: { analytics: PlatformAnalytics; salesWeekCents: number | null }) {
  const { platform, gyms } = analytics;
  const mrrMovements = platform.mrrMovements ?? [];
  const aiSpend = (gyms.aiSpendByMonth ?? []).map((p) => p.cents / 100);
  const emailSent = (gyms.emailByMonth ?? []).map((p) => p.sent);
  const growth = platform.gymsByMonth.map((p) => p.total);
  const growthLabels = platform.gymsByMonth.map((p) => fmtMonthShort(p.month));
  const collected = platform.collectedByMonth.map((p) => p.cents);
  const hasPaying = platform.gyms.paying > 0;
  const allExempt = platform.gyms.exempt === platform.gyms.total && platform.gyms.total > 0;

  return (
    <>
      <section>
        <div className="section-head">
          <h2 className="board-section-title">Money &amp; fleet totals</h2>
        </div>
        {!hasPaying ? (
          <Card>
            <p className="money-line">
              {allExempt
                ? `All ${platform.gyms.total} ${platform.gyms.total === 1 ? "business is" : "businesses are"} billing-exempt. Platform MRR starts when the first business pays.`
                : "No business is paying yet. Platform MRR starts when the first business pays."}
            </p>
            {salesWeekCents !== null ? (
              <p className="money-line">
                Client sales through Stripe this week: <strong>{fmtCents(salesWeekCents)}</strong>
              </p>
            ) : null}
            <div className="cluster-row">
              <Readout label="Members" value={gyms.members.toLocaleString("en-IE")} />
              <Readout label="Active members" value={gyms.activeMembers.toLocaleString("en-IE")} />
              <Readout label="Classes this week" value={gyms.classesThisWeek.toLocaleString("en-IE")} />
              <Readout label="Leads" value={gyms.leads.toLocaleString("en-IE")} />
              <Readout label="Client revenue (month)" value={fmtCents(gyms.revenueCentsThisMonth)} />
            </div>
          </Card>
        ) : (
          <Card>
            <div className="board-meters" style={{ marginTop: 0, borderTop: 0 }}>
              <Readout label="MRR" value={fmtCents(platform.mrrCents)} note={`ARR ${fmtCents(platform.arrCents)}`} />
              <Readout label="Paying" value={`${platform.gyms.paying} of ${platform.gyms.total}`} note={`${platform.gyms.exempt} exempt`} />
              <Readout
                label="Client GMV"
                value={`${fmtCents(gyms.gmvCentsMonthly)}/mo`}
                note={`est. residual ${fmtCents(gyms.estResidualCentsMonthly)}/mo`}
              />
            </div>
            <div className="cluster-row" style={{ borderTop: 0, marginTop: 4 }}>
              <Readout label="Members" value={gyms.members.toLocaleString("en-IE")} />
              <Readout label="Active members" value={gyms.activeMembers.toLocaleString("en-IE")} />
              <Readout label="Classes this week" value={gyms.classesThisWeek.toLocaleString("en-IE")} />
              <Readout label="Leads" value={gyms.leads.toLocaleString("en-IE")} />
              <Readout label="Client revenue (month)" value={fmtCents(gyms.revenueCentsThisMonth)} />
            </div>
          </Card>
        )}
      </section>

      <section className="board-twelve">
        <h2>Twelve-month trends</h2>
        <div className="chart-grid-2">
          <Card style={{ padding: "18px 20px" }}>
            <LineChart title="Businesses on the platform" labels={growthLabels} series={[{ label: "Total", values: growth, accent: true }]} />
          </Card>
          {hasPaying && (
            <Card style={{ padding: "18px 20px" }}>
              <LineChart title="Subscription revenue collected" labels={growthLabels} series={[{ label: "Collected", values: collected.map((c) => c / 100), accent: true }]} unit="eur" />
            </Card>
          )}
          <Card style={{ padding: "18px 20px" }}>
            <LineChart title="AI spend across businesses" labels={growthLabels} series={[{ label: "Spend", values: aiSpend, accent: true }]} unit="eur" />
          </Card>
          <Card style={{ padding: "18px 20px" }}>
            <LineChart title="Emails sent" labels={growthLabels} series={[{ label: "Sent", values: emailSent, accent: true }]} />
          </Card>
        </div>
        {hasPaying && mrrMovements.length > 0 && (
          <Card style={{ padding: "18px 20px", marginTop: 16 }}>
            <BarChart
              title="MRR movements"
              groups={mrrMovements.map((m) => ({
                label: fmtMonthShort(m.month),
                up: (m.newCents + m.expansionCents + m.reactivationCents) / 100,
                down: (m.churnCents + m.contractionCents) / 100,
                net: m.netCents / 100,
              }))}
              unit="eur"
            />
          </Card>
        )}
      </section>
    </>
  );
}
