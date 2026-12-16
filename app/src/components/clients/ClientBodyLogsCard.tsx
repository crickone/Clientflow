"use client";

import { useMemo } from "react";
import { Card, CardLabel } from "@/components/ui/Card";
import { TrendChart } from "@/components/bodyscans/TrendChart";
import {
  BODY_METRICS,
  formatBodyDelta,
  formatBodyValue,
  metricPoints,
  metricSummary,
  type BodyLogEntry,
} from "@/lib/bodyLogsModel";

function formatDay(isoDay: string): string {
  const d = new Date(`${isoDay}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDay;
  return d.toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });
}

/**
 * Coach-facing view of a client's manual weigh-ins & tape measurements logged in the client app.
 */
export function ClientBodyLogsCard({ logs }: { logs: BodyLogEntry[] }) {
  const weightPoints = useMemo(() => metricPoints(logs, "weightKg"), [logs]);
  const waistPoints = useMemo(() => metricPoints(logs, "waistCm"), [logs]);
  const summaries = useMemo(
    () =>
      BODY_METRICS.map((m) => ({ spec: m, summary: metricSummary(logs, m.key) })).filter(
        (x): x is { spec: (typeof BODY_METRICS)[number]; summary: NonNullable<ReturnType<typeof metricSummary>> } =>
          x.summary !== null,
      ),
    [logs],
  );

  if (logs.length === 0) return null;

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <CardLabel>Client weigh-ins & measurements</CardLabel>
        <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
          {logs.length} {logs.length === 1 ? "entry" : "entries"} logged in app
        </span>
      </div>

      {summaries.length > 0 && (
        <div className="bs-tiles">
          {summaries.map(({ spec, summary }) => (
            <div key={spec.key} className="bs-tile">
              <span className="bs-tile-label">{spec.label}</span>
              <span className="bs-tile-value">{formatBodyValue(spec.key, summary.latest)}</span>
              {summary.delta !== null && (
                <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                  {formatBodyDelta(spec.key, summary.delta)} since first log
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {(weightPoints.length > 1 || waistPoints.length > 1) && (
        <div style={{ display: "grid", gridTemplateColumns: weightPoints.length > 1 && waistPoints.length > 1 ? "repeat(auto-fit, minmax(260px, 1fr))" : "1fr", gap: 16 }}>
          {weightPoints.length > 1 && (
            <div style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>Weight trend</span>
              <TrendChart label="Weight" unit=" kg" points={weightPoints} height={120} />
            </div>
          )}
          {waistPoints.length > 1 && (
            <div style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>Waist trend</span>
              <TrendChart label="Waist" unit=" cm" points={waistPoints} height={120} />
            </div>
          )}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table className="ib-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Weight</th>
              <th>Waist</th>
              <th>Hips</th>
              <th>Chest</th>
              <th>Arm</th>
              <th>Thigh</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {logs.slice(0, 20).map((l) => (
              <tr key={l.id}>
                <td>{formatDay(l.day)}</td>
                <td>{l.weightKg !== null ? formatBodyValue("weightKg", l.weightKg) : "—"}</td>
                <td>{l.waistCm !== null ? formatBodyValue("waistCm", l.waistCm) : "—"}</td>
                <td>{l.hipsCm !== null ? formatBodyValue("hipsCm", l.hipsCm) : "—"}</td>
                <td>{l.chestCm !== null ? formatBodyValue("chestCm", l.chestCm) : "—"}</td>
                <td>{l.armCm !== null ? formatBodyValue("armCm", l.armCm) : "—"}</td>
                <td>{l.thighCm !== null ? formatBodyValue("thighCm", l.thighCm) : "—"}</td>
                <td style={{ color: "var(--text-tertiary)", maxWidth: 220 }}>{l.notes ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
