import Link from "next/link";

import { JobsRefreshButton, TriggerJobButton, TRIGGERABLE_JOBS, type TriggerableJobKey } from "@/components/jobs/JobsControls";
import { RunStrip } from "@/components/jobs/RunStrip";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { api } from "@/lib/api";
import { fmtDuration } from "@/lib/format";
import type { JobRun, JobsResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

function when(ms: number): string {
  return new Date(ms).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const MONO = "var(--font-mono), ui-monospace, monospace";

/** Every background job: last run, outcome, duration, and its recent history. */
export default async function JobsPage(props: { searchParams: Promise<{ key?: string }> }) {
  const sp = await props.searchParams;
  const { latest } = await api<JobsResponse>("/jobs");
  const histories = await Promise.all(
    latest.map((j) =>
      api<JobsResponse>(`/jobs?key=${encodeURIComponent(j.key)}&limit=30`)
        .then((r) => [j.key, r.history] as const)
        .catch(() => [j.key, [] as JobRun[]] as const),
    ),
  );
  const byKey = new Map(histories);
  const open = sp.key ? byKey.get(sp.key) ?? [] : [];
  const selectedJob = sp.key ? latest.find((j) => j.key === sp.key) : null;

  const healthyCount = latest.filter((j) => j.ok === true).length;
  const failedCount = latest.filter((j) => j.ok === false).length;
  const runningCount = latest.filter((j) => j.ok === null).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Jobs"
        sub="Platform background schedulers and sweepers. Failed runs automatically open an alert in the inbox."
        actions={
          <>
            <TriggerJobButton jobKey="health_snapshot" label="Health snapshot" />
            <TriggerJobButton jobKey="lapse_sweep" label="Lapse sweep" />
            <JobsRefreshButton />
          </>
        }
      />

      {latest.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
          <Card style={{ padding: "16px 20px" }}>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 6 }}>Tracked jobs</div>
            <div style={{ fontSize: 22, fontWeight: 500, fontFamily: MONO }}>{latest.length}</div>
          </Card>
          <Card style={{ padding: "16px 20px" }}>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 6 }}>Healthy</div>
            <div style={{ fontSize: 22, fontWeight: 500, fontFamily: MONO, color: "var(--green)" }}>{healthyCount}</div>
          </Card>
          <Card style={{ padding: "16px 20px", borderColor: failedCount > 0 ? "color-mix(in srgb, var(--danger) 40%, transparent)" : undefined }}>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 6 }}>Failing</div>
            <div style={{ fontSize: 22, fontWeight: 500, fontFamily: MONO, color: failedCount > 0 ? "var(--red)" : "var(--text-secondary)" }}>
              {failedCount}
            </div>
          </Card>
          <Card style={{ padding: "16px 20px" }}>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 6 }}>Running / interrupted</div>
            <div style={{ fontSize: 22, fontWeight: 500, fontFamily: MONO, color: runningCount > 0 ? "var(--amber)" : "var(--text-secondary)" }}>
              {runningCount}
            </div>
          </Card>
        </div>
      )}

      <Card style={{ padding: "20px 26px 16px" }}>
        {latest.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
            No background job has run yet. You can trigger a health snapshot or lapse sweep above.
          </p>
        ) : (
          <div className="tbl-scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Last run</th>
                  <th>Outcome</th>
                  <th style={{ textAlign: "right" }}>Duration</th>
                  <th>Recent (30)</th>
                  <th style={{ width: 1 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {latest.map((j) => {
                  const isSelected = sp.key === j.key;
                  const canTrigger = TRIGGERABLE_JOBS.has(j.key);
                  return (
                    <tr key={j.key} style={isSelected ? { background: "rgba(91, 149, 255, 0.06)" } : undefined}>
                      <td>
                        <Link href={isSelected ? "/jobs" : `/jobs?key=${encodeURIComponent(j.key)}`}>
                          {j.label}
                        </Link>
                        <div style={{ fontSize: 12, color: "var(--text-tertiary)", fontFamily: MONO }}>{j.key}</div>
                      </td>
                      <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{when(j.startedAt)}</td>
                      <td>
                        {j.ok === true ? (
                          <span className="chip active">Ok</span>
                        ) : j.ok === false ? (
                          <span className="chip suspended" title={j.error ?? ""}>Failed</span>
                        ) : (
                          <span className="chip past_due" title="No finish was recorded">Running</span>
                        )}
                      </td>
                      <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {fmtDuration(j.durationMs)}
                      </td>
                      <td>
                        <RunStrip runs={byKey.get(j.key) ?? []} />
                      </td>
                      <td>
                        <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                          {canTrigger && (
                            <TriggerJobButton jobKey={j.key as TriggerableJobKey} label={j.label} />
                          )}
                          <Link
                            href={isSelected ? "/jobs" : `/jobs?key=${encodeURIComponent(j.key)}`}
                            className="btn btn--ghost btn--sm"
                          >
                            {isSelected ? "Hide" : "History"}
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {sp.key && (
        <Card style={{ padding: "20px 26px 16px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
            <h2 className="card-title" style={{ margin: 0 }}>
              {selectedJob?.label ?? sp.key} — last {open.length} {open.length === 1 ? "run" : "runs"}
            </h2>
            <Link href="/jobs" className="btn btn--ghost btn--sm">
              Close
            </Link>
          </div>
          {open.length === 0 ? (
            <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
              No run history recorded for this job key.
            </p>
          ) : (
            <div className="tbl-scroll">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Started</th>
                    <th>Outcome</th>
                    <th style={{ textAlign: "right" }}>Duration</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {open.map((r) => {
                    const detailStr = r.detail ? JSON.stringify(r.detail) : "";
                    return (
                      <tr key={r.id}>
                        <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{when(r.startedAt)}</td>
                        <td>
                          {r.ok === true ? (
                            <span className="chip active">Ok</span>
                          ) : r.ok === false ? (
                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <span className="chip suspended">Failed</span>
                              {r.error && <span style={{ color: "var(--red)", fontSize: 12.5 }}>{r.error}</span>}
                            </div>
                          ) : (
                            <span className="chip past_due">Running or interrupted</span>
                          )}
                        </td>
                        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          {fmtDuration(r.durationMs)}
                        </td>
                        <td>
                          {detailStr ? (
                            detailStr.length > 100 ? (
                              <details>
                                <summary style={{ cursor: "pointer", fontFamily: MONO, fontSize: 12, color: "var(--text-secondary)" }}>
                                  {detailStr.slice(0, 100)}…
                                </summary>
                                <pre className="audit-detail" style={{ marginTop: 6 }}>
                                  {JSON.stringify(r.detail, null, 2)}
                                </pre>
                              </details>
                            ) : (
                              <code style={{ fontFamily: MONO, fontSize: 12, color: "var(--text-secondary)" }}>
                                {detailStr}
                              </code>
                            )
                          ) : (
                            <span style={{ color: "var(--text-tertiary)" }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
