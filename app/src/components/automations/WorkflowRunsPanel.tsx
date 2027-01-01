"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw, Square } from "lucide-react";

interface StepLog {
  id: string;
  stepId: string;
  stepType: string;
  stepLabel: string;
  status: string;
  summary: string;
  body?: string | null;
  error: string | null;
  executedAt: number;
}

interface RunItem {
  id: number;
  runKey: string;
  source: "workflow" | "legacy_run" | "legacy_log";
  status: "active" | "waiting" | "finished" | "stopped" | "failed";
  contactType: string;
  leadId: number | null;
  clientId: number | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  triggerEvent: string;
  nextRunAt: number | null;
  stopReason: string | null;
  error: string | null;
  startedAt: number;
  endedAt: number | null;
  logs: StepLog[];
}

const STATUS_FILTERS = ["all", "active", "waiting", "finished", "stopped", "failed"] as const;

function fmtTime(ms: number | null): string {
  if (!ms) return "-";
  return new Date(ms).toLocaleString("en-IE", { dateStyle: "short", timeStyle: "short" });
}

function statusChipClass(status: string): string {
  if (status === "finished" || status === "ok") return "wf-chip wf-chip-green";
  if (status === "active" || status === "waiting") return "wf-chip wf-chip-blue";
  if (status === "failed") return "wf-chip wf-chip-red";
  return "wf-chip wf-chip-amber";
}

export function WorkflowRunsPanel({
  workflowId,
  isAdmin,
}: {
  workflowId: number;
  isAdmin: boolean;
}) {
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>("all");
  const [runs, setRuns] = useState<RunItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/runs?status=${status}`, { cache: "no-store" });
      const data = await res.json();
      if (data.ok) setRuns(data.runs ?? []);
    } finally {
      setLoading(false);
    }
  }, [workflowId, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function stopRun(run: RunItem) {
    const res = await fetch(`/api/workflows/${workflowId}/runs/${run.id}/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: run.source }),
    });
    if (res.ok) void load();
  }

  return (
    <div className="wf-panel-scroll">
      <div style={{ maxWidth: 960, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="wf-toolbar">
          <div className="wf-pills">
            {STATUS_FILTERS.map((s) => (
              <button
                key={s}
                type="button"
                className="wf-pill"
                data-active={status === s}
                onClick={() => setStatus(s)}
              >
                {s === "all" ? "All runs" : s.charAt(0).toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
          <div className="wf-row" style={{ gap: 10 }}>
            <span className="wf-hint">{runs.length} shown</span>
            <button type="button" className="wf-btn wf-btn-sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={13} />
              Refresh
            </button>
          </div>
        </div>

        {loading && runs.length === 0 ? (
          <div className="wf-card">
            <div className="wf-hint">Loading run history...</div>
          </div>
        ) : runs.length === 0 ? (
          <div className="wf-card">
            <div className="wf-card-title">No runs yet</div>
            <div className="wf-hint">
              Once this automation is active and its trigger fires, every person who enters will appear here with a step-by-step log.
            </div>
          </div>
        ) : (
          runs.map((run) => {
            const key = run.runKey || `${run.source}:${run.id}`;
            const open = Boolean(expanded[key]);
            const contact = run.contactName || run.contactEmail || run.contactPhone || "External webhook";
            const profileHref =
              run.leadId != null ? `/leads/${run.leadId}` : run.clientId != null ? `/clients/${run.clientId}` : null;
            return (
              <div key={key} className="wf-run-card">
                <div
                  className="wf-run-head"
                  onClick={() => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}
                >
                  <div className="wf-row" style={{ gap: 10, minWidth: 0 }}>
                    {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <div style={{ minWidth: 0 }}>
                      <div className="wf-row" style={{ gap: 7 }}>
                        <span style={{ color: "var(--text-primary)", fontWeight: 500, fontSize: 14.5 }}>
                          {contact}
                        </span>
                        {profileHref && (
                          <Link
                            href={profileHref}
                            className="wf-icon-btn"
                            style={{ width: 22, height: 22 }}
                            title="Open profile"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ExternalLink size={12} />
                          </Link>
                        )}
                      </div>
                      <div className="wf-hint">
                        Started {fmtTime(run.startedAt)}
                        {run.contactPhone ? ` · ${run.contactPhone}` : run.contactEmail ? ` · ${run.contactEmail}` : ""}
                        {run.status === "waiting" && run.nextRunAt ? ` · Next step ${fmtTime(run.nextRunAt)}` : ""}
                        {run.stopReason ? ` · ${run.stopReason}` : ""}
                        {run.error ? ` · ${run.error}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="wf-row" style={{ gap: 8, flexShrink: 0 }}>
                    <span className="wf-hint">{run.logs.length} step{run.logs.length === 1 ? "" : "s"}</span>
                    <span className={statusChipClass(run.status)}>{run.status}</span>
                    {isAdmin && (run.status === "active" || run.status === "waiting") && (
                      <button
                        type="button"
                        className="wf-btn wf-btn-sm wf-btn-danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          void stopRun(run);
                        }}
                      >
                        <Square size={11} />
                        Stop
                      </button>
                    )}
                  </div>
                </div>
                {open && (
                  <div className="wf-run-logs">
                    {run.logs.length === 0 ? (
                      <div className="wf-hint">No steps logged yet.</div>
                    ) : (
                      run.logs.map((l) => (
                        <div key={l.id} className="wf-log-row">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>{l.stepLabel}</div>
                            <div className="wf-hint">
                              {l.summary}
                              {l.error ? ` (${l.error})` : ""}
                            </div>
                            {l.body && (
                              <div
                                className="wf-preview-box"
                                style={{ marginTop: 6, padding: "8px 10px", fontSize: 13 }}
                              >
                                {l.body}
                              </div>
                            )}
                          </div>
                          <div className="wf-row" style={{ gap: 8, flexShrink: 0 }}>
                            <span className="wf-hint">{fmtTime(l.executedAt)}</span>
                            <span className={statusChipClass(l.status)}>{l.status}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
