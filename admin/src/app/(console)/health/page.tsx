import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";

import { api } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { bytes } from "@/lib/format";
import type { FleetHealth } from "@/lib/types";
import { FleetHealthTable } from "@/components/FleetHealthTable";
import { PageHeader } from "@/components/ui/PageHeader";

export const dynamic = "force-dynamic";

/**
 * Every business's alerts in one list, worst first.
 *
 * Shallow by design: no integrity check runs here, because that reads every
 * byte of every database. This page is for skimming; each business's Health
 * tab runs the deep check on demand.
 */
export default async function FleetHealthPage() {
  const { tenants, schedulers, duplicateSiteSlugs } = await api<FleetHealth>("/health", { revalidate: 30, tags: ["fleet"] });

  const rank = (t: FleetHealth["tenants"][number]) =>
    t.alerts.some((a) => a.level === "bad") ? 0 : t.alerts.length > 0 ? 1 : 2;
  const sorted = [...tenants].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const badCount = sorted.filter((t) => t.alerts.some((a) => a.level === "bad")).length;
  const warnCount = sorted.filter((t) => t.alerts.length > 0 && !t.alerts.some((a) => a.level === "bad")).length;
  const unhealthy = badCount + warnCount;
  const healthy = tenants.length - unhealthy;
  const totalBytes = tenants.reduce((n, t) => n + t.dbBytes + (t.walBytes ?? 0), 0);
  const duplicates = duplicateSiteSlugs ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Health"
        sub={
          unhealthy === 0
            ? `All ${tenants.length} ${tenants.length === 1 ? "business looks" : "businesses look"} healthy.`
            : `${unhealthy} of ${tenants.length} businesses need attention.`
        }
        actions={
          <Link href="/jobs" className="btn btn--secondary btn--md">
            Job run history
          </Link>
        }
      />

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Total businesses</span>
          </div>
          <div className="kpi-main">
            <span className="kpi-value">{tenants.length}</span>
          </div>
          <span className="kpi-sub">Active tenant databases</span>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Healthy</span>
          </div>
          <div className="kpi-main">
            <span className="kpi-value" style={{ color: healthy > 0 ? "var(--success)" : "var(--text-primary)" }}>
              {healthy}
            </span>
          </div>
          <span className="kpi-sub">No active health alerts</span>
        </div>

        <div className={`kpi-card${badCount > 0 ? " is-alert" : warnCount > 0 ? " is-warn" : ""}`}>
          <div className="kpi-top">
            <span className="kpi-label">Needs attention</span>
          </div>
          <div className="kpi-main">
            <span
              className="kpi-value"
              style={{ color: badCount > 0 ? "var(--danger)" : warnCount > 0 ? "var(--warning)" : "var(--text-primary)" }}
            >
              {unhealthy}
            </span>
          </div>
          <span className="kpi-sub">
            {unhealthy === 0 ? "All clear" : `${badCount} urgent · ${warnCount} warning`}
          </span>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Databases on disk</span>
          </div>
          <div className="kpi-main">
            <span className="kpi-value">{bytes(totalBytes)}</span>
          </div>
          <span className="kpi-sub">Includes WAL files</span>
        </div>
      </div>

      {duplicates.length > 0 && (
        <Card style={{ borderColor: "color-mix(in srgb, var(--warning) 40%, var(--hairline))" }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <AlertTriangle size={18} strokeWidth={1.85} style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }} aria-hidden />
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 className="card-title" style={{ margin: "0 0 4px" }}>
                Duplicate public site slugs ({duplicates.length})
              </h2>
              <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--text-secondary)" }}>
                Multiple businesses share a public site slug. Only the first resolved owner is served until renamed.
              </p>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                {duplicates.map((d) => (
                  <li key={d.slug} style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                    <code style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", color: "var(--text-primary)" }}>
                      /{d.slug}
                    </code>
                    {" · "}owners: {d.owners.join(", ")} · served by{" "}
                    <strong style={{ color: "var(--text-primary)", fontWeight: 500 }}>{d.servedBy}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <div className="need-head" style={{ marginBottom: 4 }}>
          <h2 className="card-title">Background schedulers</h2>
          <Link href="/jobs" className="fleet-count">
            View jobs <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Shared across the platform. A stale scheduler affects every business.
        </p>
        <div className="sched-grid">
          {schedulers.map((s) => (
            <div key={s.key} className="sched-tile">
              <div className="sched-tile-top">
                <span className="mono-label">{s.label}</span>
                <span className={s.lastRun ? "sched-dot" : "sched-dot is-idle"} aria-hidden />
              </div>
              <div className={s.lastRun ? "sched-val" : "sched-val is-idle"}>
                {s.lastRun ?? "Never run"}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card style={{ padding: "18px 24px 16px" }}>
        <FleetHealthTable tenants={sorted} />
      </Card>
    </div>
  );
}
