"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  UserPlus,
} from "lucide-react";

import { useConfirm } from "@/components/ui/ConfirmDialog";

interface StepLog {
  id: string;
  stepId: string;
  stepType: string;
  stepLabel: string;
  status: string;
  summary: string;
  body?: string | null;
  outputJson?: Record<string, unknown> | null;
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
  currentStepId?: string | null;
  nextRunAt: number | null;
  stopReason: string | null;
  error: string | null;
  retryCount?: number;
  startedAt: number;
  endedAt: number | null;
  logs: StepLog[];
}

const STATUS_FILTERS = ["all", "active", "waiting", "finished", "stopped", "failed"] as const;
const PAGE_SIZE = 50;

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

function extractExtraOutputJson(log: StepLog): string | null {
  if (!log.outputJson || typeof log.outputJson !== "object") return null;
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(log.outputJson)) {
    // Avoid duplicating plain message body already displayed in the preview box
    if ((k === "body" || k === "message") && log.body && String(v) === log.body) continue;
    copy[k] = v;
  }
  if (Object.keys(copy).length === 0) return null;
  try {
    return JSON.stringify(copy, null, 2);
  } catch {
    return null;
  }
}

export function WorkflowRunsPanel({
  workflowId,
  workflowName,
  isAdmin,
  onSelectStep,
  onOpenEnroll,
  refreshTick = 0,
}: {
  workflowId: number;
  workflowName?: string;
  isAdmin: boolean;
  onSelectStep?: (stepId: string) => void;
  onOpenEnroll?: () => void;
  refreshTick?: number;
}) {
  const confirm = useConfirm();
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [runs, setRuns] = useState<RunItem[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyRunKey, setBusyRunKey] = useState<string | null>(null);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setAppliedQuery(searchInput.trim()), 260);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(
    async (opts?: { append?: boolean; offset?: number }) => {
      const append = Boolean(opts?.append);
      const offset = opts?.offset ?? 0;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("status", status);
        params.set("limit", String(PAGE_SIZE));
        params.set("offset", String(offset));
        if (appliedQuery) params.set("q", appliedQuery);
        const res = await fetch(`/api/workflows/${workflowId}/runs?${params.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          const nextRuns: RunItem[] = data.runs ?? [];
          setRuns((prev) => (append ? [...prev, ...nextRuns] : nextRuns));
          setTotal(typeof data.total === "number" ? data.total : null);
          setHasMore(Boolean(data.hasMore));
        } else {
          toast.error(data.error || "Could not load run history.");
        }
      } catch {
        toast.error("Network error while loading run history.");
      } finally {
        if (append) setLoadingMore(false);
        else setLoading(false);
      }
    },
    [workflowId, status, appliedQuery],
  );

  useEffect(() => {
    void load();
  }, [load, refreshTick]);

  async function stopRun(run: RunItem) {
    const contact = run.contactName || run.contactEmail || run.contactPhone || `Run #${run.id}`;
    const ok = await confirm({
      title: `Stop run for ${contact}?`,
      body: "Any remaining scheduled steps for this contact will be cancelled.",
      confirmLabel: "Stop run",
      destructive: true,
    });
    if (!ok) return;
    const key = run.runKey || `${run.source}:${run.id}`;
    setBusyRunKey(key);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/runs/${run.id}/stop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: run.source }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok !== false) {
        toast.success(`Stopped run for ${contact}`);
        void load();
      } else {
        toast.error(data.error || "Could not stop run.");
      }
    } catch {
      toast.error("Network error while stopping run.");
    } finally {
      setBusyRunKey(null);
    }
  }

  async function retryRun(run: RunItem, fromStepId?: string | null) {
    const contact = run.contactName || run.contactEmail || run.contactPhone || `Run #${run.id}`;
    const key = run.runKey || `${run.source}:${run.id}`;
    setBusyRunKey(key);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/runs/${run.id}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromStepId: fromStepId ?? run.currentStepId ?? null }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        toast.success(`Retried run for ${contact}`);
        void load();
      } else {
        toast.error(data.error || "Could not retry run.");
      }
    } catch {
      toast.error("Network error while retrying run.");
    } finally {
      setBusyRunKey(null);
    }
  }

  async function handleStopAllWaiting() {
    const ok = await confirm({
      title: `Stop all waiting runs${workflowName ? ` for "${workflowName}"` : ""}?`,
      body: "All currently active and waiting runs will be marked stopped and no further delayed messages will send.",
      confirmLabel: "Stop all waiting runs",
      destructive: true,
    });
    if (!ok) return;
    setStoppingAll(true);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/runs/stop-all`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Stopped manually by admin" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        toast.success(`Stopped ${data.stopped ?? 0} waiting run(s)`);
        void load();
      } else {
        toast.error(data.error || "Could not stop waiting runs.");
      }
    } catch {
      toast.error("Network error while stopping waiting runs.");
    } finally {
      setStoppingAll(false);
    }
  }

  const hasFilter = status !== "all" || appliedQuery.length > 0;
  const hasWaitingVisible = runs.some((r) => r.status === "waiting" || r.status === "active");

  return (
    <div className="wf-panel-scroll">
      <div style={{ maxWidth: 980, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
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

          <div className="wf-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <div className="wf-search-wrap">
              <Search size={13} className="wf-search-icon" />
              <input
                type="text"
                className="wf-search"
                style={{ width: 220 }}
                placeholder="Search contact, email, error..."
                aria-label="Search workflow runs"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>

            {isAdmin && onOpenEnroll && (
              <button type="button" className="wf-btn wf-btn-sm wf-btn-primary" onClick={onOpenEnroll}>
                <UserPlus size={13} />
                Enroll contact
              </button>
            )}
            {isAdmin && hasWaitingVisible && (
              <button
                type="button"
                className="wf-btn wf-btn-sm wf-btn-danger"
                disabled={stoppingAll}
                onClick={() => void handleStopAllWaiting()}
              >
                <Square size={11} />
                {stoppingAll ? "Stopping..." : "Stop all waiting"}
              </button>
            )}
            <button type="button" className="wf-btn wf-btn-sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={13} />
              Refresh
            </button>
          </div>
        </div>

        <div className="wf-row" style={{ justifyContent: "space-between" }}>
          <span className="wf-hint">
            Showing {runs.length}
            {total != null ? ` of ${total}` : ""} run{runs.length === 1 ? "" : "s"}
            {appliedQuery ? ` matching "${appliedQuery}"` : ""}
          </span>
          {hasFilter && (
            <button
              type="button"
              className="wf-btn wf-btn-xs"
              onClick={() => {
                setStatus("all");
                setSearchInput("");
                setAppliedQuery("");
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {loading && runs.length === 0 ? (
          <div className="wf-card">
            <div className="wf-hint">Loading run history...</div>
          </div>
        ) : runs.length === 0 ? (
          <div className="wf-card">
            <div className="wf-card-title">
              {hasFilter ? "No runs match your filter" : "No runs yet"}
            </div>
            <div className="wf-hint">
              {hasFilter
                ? "Try clearing the search query or switching to \"All runs\" to see the rest of the run history."
                : "Once this automation is active and its trigger fires (or you manually enroll a contact), every person who enters will appear here with a step-by-step log."}
            </div>
          </div>
        ) : (
          <>
            {runs.map((run) => {
              const key = run.runKey || `${run.source}:${run.id}`;
              const open = Boolean(expanded[key]);
              const contact = run.contactName || run.contactEmail || run.contactPhone || "External webhook";
              const profileHref =
                run.leadId != null ? `/leads/${run.leadId}` : run.clientId != null ? `/clients/${run.clientId}` : null;
              const isBusy = busyRunKey === key;
              const canRetry =
                isAdmin && run.source === "workflow" && (run.status === "failed" || run.status === "stopped");

              return (
                <div key={key} className="wf-run-card">
                  <div className="wf-run-head">
                    <button
                      type="button"
                      className="wf-run-toggle"
                      aria-expanded={open}
                      onClick={() => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}
                    >
                      {open ? <ChevronDown size={15} style={{ flexShrink: 0 }} /> : <ChevronRight size={15} style={{ flexShrink: 0 }} />}
                      <div style={{ minWidth: 0 }}>
                        <div className="wf-row" style={{ gap: 7 }}>
                          <span style={{ color: "var(--text-primary)", fontWeight: 500, fontSize: 14.5 }}>
                            {contact}
                          </span>
                          {run.retryCount != null && run.retryCount > 0 && (
                            <span className="wf-chip" style={{ height: 19, fontSize: 11, padding: "0 6px" }}>
                              {run.retryCount} retr{run.retryCount === 1 ? "y" : "ies"}
                            </span>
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
                    </button>

                    <div className="wf-row" style={{ gap: 8, flexShrink: 0 }}>
                      {profileHref && (
                        <Link
                          href={profileHref}
                          className="wf-icon-btn"
                          style={{ width: 24, height: 24 }}
                          title="Open contact profile"
                          aria-label={`Open profile for ${contact}`}
                        >
                          <ExternalLink size={12} />
                        </Link>
                      )}
                      {onSelectStep && run.currentStepId && (
                        <button
                          type="button"
                          className="wf-btn wf-btn-xs"
                          title="Focus current step on canvas"
                          onClick={() => onSelectStep(run.currentStepId!)}
                        >
                          <Crosshair size={11} />
                          Current step
                        </button>
                      )}
                      <span className="wf-hint">{run.logs.length} step{run.logs.length === 1 ? "" : "s"}</span>
                      <span className={statusChipClass(run.status)}>{run.status}</span>
                      {canRetry && (
                        <button
                          type="button"
                          className="wf-btn wf-btn-sm"
                          disabled={isBusy}
                          onClick={() => void retryRun(run)}
                          title="Retry from failed/stopped step"
                        >
                          <RotateCcw size={12} />
                          Retry
                        </button>
                      )}
                      {isAdmin && (run.status === "active" || run.status === "waiting") && (
                        <button
                          type="button"
                          className="wf-btn wf-btn-sm wf-btn-danger"
                          disabled={isBusy}
                          onClick={() => void stopRun(run)}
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
                        run.logs.map((l) => {
                          const extraJson = extractExtraOutputJson(l);
                          return (
                            <div key={l.id} className="wf-log-row">
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div className="wf-row" style={{ gap: 8 }}>
                                  <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{l.stepLabel}</span>
                                  {onSelectStep && l.stepId && !l.stepId.startsWith("q_") && !l.stepId.startsWith("log_") && (
                                    <button
                                      type="button"
                                      className="wf-btn wf-btn-xs"
                                      onClick={() => onSelectStep(l.stepId)}
                                      title="Jump to this step on canvas"
                                    >
                                      <Crosshair size={11} />
                                      View step
                                    </button>
                                  )}
                                  {isAdmin && run.source === "workflow" && l.status === "failed" && (
                                    <button
                                      type="button"
                                      className="wf-btn wf-btn-xs"
                                      disabled={isBusy}
                                      onClick={() => void retryRun(run, l.stepId)}
                                      title="Retry starting from this step"
                                    >
                                      <RotateCcw size={11} />
                                      Retry step
                                    </button>
                                  )}
                                </div>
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
                                {extraJson && (
                                  <div
                                    className="wf-code-box"
                                    style={{ marginTop: 6, padding: "7px 9px", fontSize: 11.5 }}
                                  >
                                    {extraJson}
                                  </div>
                                )}
                              </div>
                              <div className="wf-row" style={{ gap: 8, flexShrink: 0 }}>
                                <span className="wf-hint">{fmtTime(l.executedAt)}</span>
                                <span className={statusChipClass(l.status)}>{l.status}</span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {hasMore && (
              <div style={{ display: "flex", justifyContent: "center", paddingTop: 6 }}>
                <button
                  type="button"
                  className="wf-btn"
                  disabled={loadingMore}
                  onClick={() => void load({ append: true, offset: runs.length })}
                >
                  {loadingMore ? "Loading..." : "Load more runs"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
