"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { healthAction, type HealthOp } from "@/app/(console)/gyms/[id]/health/actions";
import { notify } from "@/lib/toast";
import { bytes, fmtDate } from "@/lib/format";
import { Card } from "@/components/ui/Card";
import { LineChart } from "@/components/charts/LineChart";
import { STAT_LABEL_STYLE, STAT_TILE_STYLE, fmtDayMonth } from "@/components/business/formatters";
import type { TenantHealth } from "@/lib/types";

/**
 * The Health tab: live diagnostics, 30-day trend charts, alert history,
 * database integrity/migrations, queue depths, and safe one-click repairs.
 */
export function HealthPanel({ tenantId, data }: { tenantId: number; data: TenantHealth }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  function run(key: string, body: HealthOp) {
    setBusyKey(key);
    start(async () => {
      const r = await healthAction(tenantId, body);
      setBusyKey(null);
      if (r.ok) {
        notify.ok(r.note);
        router.refresh();
      } else {
        notify.fail(r.error);
      }
    });
  }

  function refresh() {
    setBusyKey("refresh");
    start(() => {
      router.refresh();
      setBusyKey(null);
    });
  }

  const hasBad = data.alerts.some((a) => a.level === "bad");
  const hasWarn = data.alerts.length > 0 && !hasBad;
  const migrationsBehind = data.migrations.missing.length > 0;
  const labels = data.history.map((h) => fmtDayMonth(h.at));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Card
        style={{
          padding: 24,
          borderColor: hasBad
            ? "color-mix(in srgb, var(--red) 45%, transparent)"
            : hasWarn
              ? "color-mix(in srgb, var(--amber) 45%, transparent)"
              : undefined,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2 className="card-title" style={{ margin: 0 }}>
              {data.alerts.length === 0
                ? "Healthy"
                : `${data.alerts.length} issue${data.alerts.length === 1 ? "" : "s"} detected`}
            </h2>
            <span className={`chip ${hasBad ? "suspended" : hasWarn ? "past_due" : "active"}`}>
              {hasBad ? "Needs action" : hasWarn ? "Watch" : "All checks passing"}
            </span>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={pending}
            onClick={refresh}
          >
            <RefreshCw size={13} className={busyKey === "refresh" ? "spin" : undefined} aria-hidden />
            {busyKey === "refresh" ? "Checking…" : "Re-run checks"}
          </button>
        </div>

        {data.alerts.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
            Database sound, every migration applied, and no queues stuck or failing.
          </p>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            {data.alerts.map((a, i) => (
              <li
                key={`${a.key}-${i}`}
                style={{
                  padding: "10px 12px",
                  borderRadius: "var(--radius)",
                  background: a.level === "bad" ? "var(--danger-soft)" : "var(--warning-soft)",
                  border: `1px solid color-mix(in srgb, ${a.level === "bad" ? "var(--red)" : "var(--amber)"} 30%, transparent)`,
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 500, color: a.level === "bad" ? "var(--red)" : "var(--amber)" }}>
                  {a.message}
                </div>
                {a.detail && (
                  <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 3 }}>
                    {a.detail}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>
          Database
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Live integrity check and schema migration state for this business&rsquo;s SQLite file.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
          <div style={STAT_TILE_STYLE}>
            <div style={STAT_LABEL_STYLE}>Database file</div>
            <div
              style={{
                fontSize: 17,
                fontWeight: 500,
                fontVariantNumeric: "tabular-nums",
                color: data.dbExists ? "var(--text-primary)" : "var(--red)",
              }}
            >
              {data.dbExists ? bytes(data.dbBytes) : "Missing"}
            </div>
          </div>
          <div style={STAT_TILE_STYLE}>
            <div style={STAT_LABEL_STYLE}>Write-ahead log</div>
            <div style={{ fontSize: 17, fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>
              {bytes(data.walBytes)}
            </div>
          </div>
          <div style={STAT_TILE_STYLE}>
            <div style={STAT_LABEL_STYLE}>Integrity</div>
            <div
              style={{
                fontSize: 17,
                fontWeight: 500,
                color:
                  data.integrity === "failed"
                    ? "var(--red)"
                    : data.integrity === "ok"
                      ? "var(--green)"
                      : "var(--text-secondary)",
              }}
            >
              {data.integrity === "ok" ? "Sound" : data.integrity === "failed" ? "Failed" : "Not checked"}
            </div>
            {data.integrityDetail && (
              <div style={{ fontSize: 12, color: "var(--red)" }}>{data.integrityDetail}</div>
            )}
          </div>
          <div style={STAT_TILE_STYLE}>
            <div style={STAT_LABEL_STYLE}>Migrations</div>
            <div
              style={{
                fontSize: 17,
                fontWeight: 500,
                fontVariantNumeric: "tabular-nums",
                color: migrationsBehind ? "var(--amber)" : "var(--text-primary)",
              }}
            >
              {data.migrations.applied} of {data.migrations.expected}
            </div>
            {migrationsBehind && (
              <div style={{ fontSize: 12, color: "var(--amber)" }}>
                Missing: {data.migrations.missing.join(", ")}. Applied automatically on next open.
              </div>
            )}
          </div>
        </div>
      </Card>

      <Card style={{ padding: 24 }}>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>
          Queues &amp; repairs
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Pending and failed work on the dispatch ticker, which runs every minute.
        </p>
        {data.queues.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>No queues reported.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Queue</th>
                <th>Due now</th>
                <th>Scheduled</th>
                <th>Failed</th>
                <th style={{ width: 1 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.queues.map((q) => (
                <tr key={q.key}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{q.label}</div>
                    {q.failed > 0 && q.failedReason && (
                      <div style={{ fontSize: 12, color: "var(--red)", marginTop: 2 }}>
                        Latest error: {q.failedReason}
                      </div>
                    )}
                    {q.failed > 0 && q.note && (
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>{q.note}</div>
                    )}
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{q.due.toLocaleString("en-IE")}</td>
                  <td style={{ fontVariantNumeric: "tabular-nums", color: "var(--text-secondary)" }}>
                    {q.waiting.toLocaleString("en-IE")}
                  </td>
                  <td
                    style={{
                      fontVariantNumeric: "tabular-nums",
                      fontWeight: q.failed > 0 ? 500 : undefined,
                      color: q.failed > 0 ? "var(--amber)" : "var(--text-secondary)",
                    }}
                  >
                    {q.failed.toLocaleString("en-IE")}
                  </td>
                  <td>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      {q.failed > 0 && (q.key === "nurture" || q.key === "posts") ? (
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          disabled={pending}
                          onClick={() => run(`retry-${q.key}`, { op: "retry-queue", queue: q.key as "nurture" | "posts" })}
                        >
                          {busyKey === `retry-${q.key}` ? "Re-queuing…" : "Re-queue failed"}
                        </button>
                      ) : (
                        <span style={{ color: "var(--text-tertiary)" }}>—</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {data.stuckGenerations > 0 && (
          <div
            style={{
              marginTop: 16,
              padding: "12px 14px",
              borderRadius: "var(--radius)",
              background: "var(--warning-soft)",
              border: "1px solid color-mix(in srgb, var(--amber) 35%, transparent)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <span style={{ fontSize: 13.5, color: "var(--amber)" }}>
              {data.stuckGenerations} design generation{data.stuckGenerations === 1 ? "" : "s"} stuck mid-run after a
              worker restart.
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={pending}
              onClick={() => run("clear-stuck", { op: "clear-stuck" })}
            >
              {busyKey === "clear-stuck" ? "Clearing…" : "Clear stuck runs"}
            </button>
          </div>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>
          30-day trends
        </h2>
        <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--text-secondary)" }}>
          Hourly snapshots of database growth, queued work, and open alerts.
        </p>
        {data.history.length < 2 ? (
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
            Trend charts appear once at least two hourly snapshots have been recorded.
          </p>
        ) : (
          <div className="chart-grid-2">
            <LineChart
              title="Database size"
              labels={labels}
              series={[
                { label: "Database", values: data.history.map((h) => h.dbBytes / 1048576), accent: true },
                { label: "WAL", values: data.history.map((h) => h.walBytes / 1048576) },
              ]}
              format={(v) => `${v.toFixed(1)} MB`}
            />
            <LineChart
              title="Queued work"
              labels={labels}
              series={[
                { label: "Due", values: data.history.map((h) => h.queueDue), accent: true },
                { label: "Failed", values: data.history.map((h) => h.queueFailed) },
              ]}
            />
            <LineChart
              title="Open alerts"
              labels={labels}
              series={[
                { label: "Needs action", values: data.history.map((h) => h.alertsBad), accent: true },
                { label: "Watch", values: data.history.map((h) => h.alertsWarn) },
              ]}
            />
          </div>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Alert history
          </h2>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {data.alertHistory.length} recorded
          </span>
        </div>
        {data.alertHistory.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
            No alerts recorded for this business.
          </p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Opened</th>
                <th>Alert</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.alertHistory.map((a) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{fmtDate(a.openedAt)}</td>
                  <td>
                    <div style={{ fontWeight: 500, color: a.level === "bad" ? "var(--red)" : "var(--text-primary)" }}>
                      {a.title}
                    </div>
                    {a.detail && (
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>{a.detail}</div>
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {a.resolvedAt ? (
                      <span style={{ color: "var(--text-secondary)" }}>Resolved {fmtDate(a.resolvedAt)}</span>
                    ) : (
                      <span className={`chip ${a.level === "bad" ? "suspended" : "past_due"}`}>Open</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>
          Platform schedulers
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Shared across all businesses — if one of these is stale, it affects the whole fleet.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
          {data.schedulers.map((s) => (
            <div key={s.key} style={STAT_TILE_STYLE}>
              <div style={STAT_LABEL_STYLE}>{s.label}</div>
              <div style={{ fontSize: 14.5, fontWeight: 500, color: s.lastRun ? "var(--text-primary)" : "var(--text-tertiary)" }}>
                {s.lastRun ?? "Never run"}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
