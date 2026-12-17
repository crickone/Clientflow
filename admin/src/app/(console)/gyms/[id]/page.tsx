import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";

import { api, ApiError, soft } from "@/lib/api";
import { fmtCents, fmtDay } from "@/lib/format";
import { billingLabel } from "@/lib/labels";
import { Card } from "@/components/ui/Card";
import { requireAdminSession } from "@/lib/session";
import { RiskCard } from "@/components/business/RiskCard";
import { SetupProgress } from "@/components/business/SetupProgress";
import { UsagePanel } from "@/components/business/UsagePanel";
import { Notes } from "@/components/business/Notes";
import { Tasks } from "@/components/business/Tasks";
import {
  STAT_LABEL_STYLE,
  STAT_TILE_STYLE,
  fmtDateTime,
  formatAuditDetail,
  venueMembersHeading,
} from "@/components/business/formatters";
import type { AuditResponse, ModuleUsage, Note, StaffResponse, Task, TenantDetail } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The Overview tab: what you want to know in the first five seconds of
 * opening a business, with direct links into the tab that acts on each area.
 */
export default async function TenantOverviewPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();

  let data: TenantDetail;
  try {
    data = await api<TenantDetail>(`/tenants/${id}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }

  const me = await requireAdminSession();
  const [notes, tasks, usageMods, staff, recentRes] = await Promise.all([
    soft(api<{ notes: Note[] }>(`/tenants/${id}/notes`), { notes: [] }, "notes"),
    soft(api<{ tasks: Task[] }>(`/tenants/${id}/tasks`), { tasks: [] }, "tasks"),
    soft(api<{ modules: ModuleUsage[] }>(`/tenants/${id}/usage?days=30`), { modules: [] }, "usage"),
    soft(
      api<StaffResponse>("/staff", { revalidate: 30, tags: ["fleet"] }),
      { staff: [] } as unknown as StaffResponse,
      "staff",
    ),
    soft(api<AuditResponse>(`/audit?tenantId=${id}&limit=6`), { entries: [], total: 0, actions: [] }, "audit"),
  ]);

  const recent = recentRes.entries;
  const { tenant, usage, invoices, ai, voice, email, emailBalanceCents, meta } = data;
  const billing = tenant.billing;
  const effectiveStage = meta ? (meta.stage ?? meta.stageAuto) : null;
  const outstanding = invoices.filter((i) => i.status === "pending" || i.status === "failed");

  const facts: { label: string; value: string; href?: string; tone?: "warn" | "bad" | "ok" }[] = [
    {
      label: "Billing",
      value: billingLabel({
        exempt: Boolean(billing?.billingExempt),
        status: billing?.status ?? null,
        stage: effectiveStage,
      }),
      href: `/gyms/${id}/money`,
      tone:
        billing?.status === "past_due" || billing?.status === "suspended"
          ? "bad"
          : billing?.status === "active"
            ? "ok"
            : undefined,
    },
    {
      label: "Next renewal",
      value: billing?.nextRenewalAt ? fmtDay(billing.nextRenewalAt) : "—",
      href: `/gyms/${id}/money`,
    },
    {
      label: "Outstanding",
      value: outstanding.length ? `${outstanding.length} invoice${outstanding.length === 1 ? "" : "s"}` : "None",
      href: `/gyms/${id}/money`,
      tone: outstanding.length ? "warn" : undefined,
    },
    {
      label: venueMembersHeading(tenant.venueType),
      value: usage.clients.toLocaleString("en-IE"),
      href: `/gyms/${id}/data`,
    },
    {
      label: "Staff",
      value: usage.staff.toLocaleString("en-IE"),
      href: `/gyms/${id}/people`,
    },
    {
      label: "Card",
      value: billing?.cardLast4 ? `•••• ${billing.cardLast4}` : "None on file",
      href: `/gyms/${id}/money`,
    },
  ];

  const aiPct =
    ai.freeTrancheCents > 0 ? Math.min(100, Math.round((ai.monthlyUsedCents / ai.freeTrancheCents) * 100)) : 0;
  const emailPct =
    email.includedPerMonth > 0 ? Math.min(100, Math.round((email.sentThisMonth / email.includedPerMonth) * 100)) : 0;

  const credits: { label: string; value: string; note: string; suspended: boolean; pct?: number }[] = [
    {
      label: "AI credits",
      value: fmtCents(ai.balanceCents),
      note: `${fmtCents(Math.round(ai.monthlyUsedCents))} used this month of ${fmtCents(ai.freeTrancheCents)} included`,
      suspended: ai.suspended,
      pct: aiPct,
    },
    {
      label: "Email credits",
      value: fmtCents(emailBalanceCents),
      note: `${email.sentThisMonth.toLocaleString("en-IE")} sent of ${email.includedPerMonth.toLocaleString("en-IE")} included`,
      suspended: data.marketingSuspended,
      pct: emailPct,
    },
    {
      label: "Voice credits",
      value: fmtCents(voice.balanceCents),
      note: `${voice.month.billedMinutes} min this month · ${voice.includedMinutesRemaining} included left`,
      suspended: voice.suspended,
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {data.lifecycle?.archivedAt && (
        <Card
          style={{
            padding: "14px 18px",
            borderColor: "color-mix(in srgb, var(--amber) 45%, transparent)",
            background: "var(--warning-soft)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13.5, color: "var(--text-primary)" }}>
            <strong>Business archived.</strong> Logins are closed and billing is paused.{" "}
            {data.lifecycle.daysLeft === 0
              ? "Scheduled for automatic purge on the next daily run."
              : `Permanent purge in ${data.lifecycle.daysLeft} day${data.lifecycle.daysLeft === 1 ? "" : "s"}.`}
          </span>
          <Link href={`/gyms/${id}/money`} className="btn btn--secondary btn--sm">
            Manage on Money tab
          </Link>
        </Card>
      )}

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            At a glance
          </h2>
          <Link href={`/gyms/${id}/money`} style={{ fontSize: 13, color: "var(--accent-ink)" }}>
            Billing &amp; plans
          </Link>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
          {facts.map((f) => {
            const color =
              f.tone === "bad"
                ? "var(--red)"
                : f.tone === "warn"
                  ? "var(--amber)"
                  : f.tone === "ok"
                    ? "var(--green)"
                    : "var(--text-primary)";
            const inner = (
              <>
                <div style={{ ...STAT_LABEL_STYLE, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <span>{f.label}</span>
                  {f.href && <ArrowUpRight size={12} strokeWidth={1.75} style={{ opacity: 0.6 }} aria-hidden />}
                </div>
                <div
                  style={{
                    fontSize: 15.5,
                    fontWeight: 500,
                    fontVariantNumeric: "tabular-nums",
                    color,
                  }}
                >
                  {f.value}
                </div>
              </>
            );
            return f.href ? (
              <Link key={f.label} href={f.href} style={{ ...STAT_TILE_STYLE, textDecoration: "none" }}>
                {inner}
              </Link>
            ) : (
              <div key={f.label} style={STAT_TILE_STYLE}>
                {inner}
              </div>
            );
          })}
        </div>
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
          <div>
            <h2 className="card-title" style={{ margin: "0 0 3px" }}>
              Credits &amp; allowances
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
              Prepaid balances and monthly included usage.
            </p>
          </div>
          <Link href={`/gyms/${id}/money`} style={{ fontSize: 13, color: "var(--accent-ink)" }}>
            Grant or adjust on Money tab
          </Link>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          {credits.map((c) => (
            <div key={c.label} style={{ ...STAT_TILE_STYLE, gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={STAT_LABEL_STYLE}>{c.label}</span>
                {c.suspended && <span className="chip suspended">Suspended</span>}
              </div>
              <div style={{ fontSize: 20, fontWeight: 500, fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" }}>
                {c.value}
              </div>
              {c.pct !== undefined && (
                <div className="bar" style={{ background: "var(--surface-3)" }} aria-hidden>
                  <i style={{ width: `${c.pct}%` }} />
                </div>
              )}
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.4 }}>{c.note}</div>
            </div>
          ))}
        </div>
      </Card>

      <div className="chart-grid-2">
        <Card>
          <h2 className="card-title" style={{ margin: "0 0 14px" }}>Churn risk</h2>
          <RiskCard risk={data.risk} stage={effectiveStage} />
        </Card>
        <Card>
          <h2 className="card-title" style={{ margin: "0 0 14px" }}>Setup checklist</h2>
          <SetupProgress setup={data.setup} />
        </Card>
      </div>

      <Card>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <h2 className="card-title" style={{ margin: "0 0 3px" }}>Module usage</h2>
            <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
              Page opens in the last 30 days compared with the 30 days prior.
            </p>
          </div>
          <Link href={`/gyms/${id}/features`} style={{ fontSize: 13, color: "var(--accent-ink)" }}>
            Manage modules
          </Link>
        </div>
        <UsagePanel modules={usageMods.modules} />
      </Card>

      <div className="chart-grid-2">
        <Card>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 14 }}>
            <h2 className="card-title" style={{ margin: 0 }}>Team notes</h2>
            <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {notes.notes.length} {notes.notes.length === 1 ? "note" : "notes"}
            </span>
          </div>
          <Notes tenantId={id} notes={notes.notes} meId={me.userId} isOwner={me.role === "owner"} />
        </Card>
        <Card>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 14 }}>
            <h2 className="card-title" style={{ margin: 0 }}>Tasks</h2>
            <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {tasks.tasks.filter((t) => !t.doneAt).length} open
            </span>
          </div>
          <Tasks tenantId={id} tasks={tasks.tasks} staff={staff.staff} meId={me.userId} />
        </Card>
      </div>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Recent console activity
          </h2>
          <Link href={`/gyms/${id}/timeline`} style={{ fontSize: 13, color: "var(--accent-ink)", marginLeft: "auto" }}>
            Full timeline
          </Link>
        </div>
        {recent.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
            No console actions recorded for this business yet.
          </p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Action</th>
                <th>Who</th>
                <th>Reason</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((e) => (
                <tr key={e.id}>
                  <td>
                    <span style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12.5, color: e.ok ? "var(--text-primary)" : "var(--red)" }}>
                      {e.action}
                    </span>
                    {!e.ok && (
                      <span className="chip suspended" style={{ marginLeft: 8 }}>
                        Refused
                      </span>
                    )}
                  </td>
                  <td style={{ color: "var(--text-secondary)" }}>{e.actorEmail || "Platform staff"}</td>
                  <td style={{ color: "var(--text-secondary)" }}>
                    {e.error ?? e.reason ?? formatAuditDetail(e.detail) ?? "—"}
                  </td>
                  <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{fmtDateTime(e.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
