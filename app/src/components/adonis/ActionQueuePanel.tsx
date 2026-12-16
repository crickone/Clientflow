"use client";

import "./adonisWorkspace.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  formatEurWhole,
  formatGuardrailLabel,
  formatHoursSaved,
  isEditableTextAction,
  isSafeForBatchApprove,
  PROACTIVE_DOMAINS,
  proactiveDomainLabel,
  type EarnedTrustSummary,
  type ProactiveActionRecord,
  type ProactiveDomain,
  type ProactiveKpis30d,
} from "@/lib/adonis/proactiveModel";

type QueueTab = "needs_review" | "shadow" | "executed";

interface ActionsPayload {
  ok: boolean;
  actions: ProactiveActionRecord[];
  counts: { needsReview: number; held: number; shadow: number; executed: number };
  kpis30d: ProactiveKpis30d;
  trustScores: EarnedTrustSummary[];
  lastScanAt: number | null;
  canAct: boolean;
  error?: string;
}

function cleanReason(raw: string | null): string {
  if (!raw) return "";
  return raw.replace(/\s*\[ref:[^\]]+\]/g, "").trim();
}

function formatShortTime(ms: number | null): string {
  if (!ms) return "Never";
  return new Date(ms).toLocaleString("en-IE", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function statusLabel(status: ProactiveActionRecord["status"]): string {
  switch (status) {
    case "auto_executed":
      return "Auto-run";
    case "approved":
      return "Approved";
    case "edited_approved":
      return "Edited & approved";
    case "dismissed":
      return "Dismissed";
    case "held":
      return "Held for human";
    case "failed":
      return "Failed";
    case "shadow":
      return "Shadow log";
    default:
      return "Waiting";
  }
}

export function ActionQueuePanel({
  isAdmin,
  focusActionId = null,
  onCountsChange,
}: {
  isAdmin: boolean;
  focusActionId?: number | null;
  onCountsChange?: (needsReview: number, topUrgent: ProactiveActionRecord[]) => void;
}) {
  const [tab, setTab] = useState<QueueTab>("needs_review");
  const [domainFilter, setDomainFilter] = useState<"all" | ProactiveDomain>("all");
  const [data, setData] = useState<ActionsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [busyActionId, setBusyActionId] = useState<number | null>(null);
  const [dismissingId, setDismissingId] = useState<number | null>(null);
  const [promotingDomain, setPromotingDomain] = useState<ProactiveDomain | null>(null);
  const [draftEdits, setDraftEdits] = useState<Record<number, string>>({});
  const [showProofs, setShowProofs] = useState(false);
  const onCountsChangeRef = useRef(onCountsChange);
  onCountsChangeRef.current = onCountsChange;

  const load = useCallback(
    async (nextTab: QueueTab, nextDomain: "all" | ProactiveDomain, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({ tab: nextTab, domain: nextDomain });
        const res = await fetch(`/api/adonis/actions?${params.toString()}`, { cache: "no-store" });
        const json = (await res.json()) as ActionsPayload;
        if (!res.ok || !json.ok) {
          toast.error(json.error || "Could not load Action Queue.");
          return;
        }
        setData(json);
        if (nextTab === "needs_review" && nextDomain === "all") {
          onCountsChangeRef.current?.(json.counts.needsReview, json.actions.slice(0, 3));
        } else {
          onCountsChangeRef.current?.(json.counts.needsReview, []);
        }
      } catch {
        toast.error("Could not load Action Queue.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(tab, domainFilter);
  }, [tab, domainFilter, load]);

  useEffect(() => {
    if (!focusActionId || loading) return;
    const el = document.getElementById(`adonis-action-${focusActionId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusActionId, loading, data]);

  const canAct = data?.canAct ?? isAdmin;
  const actions = data?.actions ?? [];
  const counts = data?.counts ?? { needsReview: 0, held: 0, shadow: 0, executed: 0 };
  const kpis = data?.kpis30d ?? {
    verifiedValueCents: 0,
    pendingOpportunityCents: 0,
    minutesSaved: 0,
    actionsExecuted: 0,
    actionsShadowLogged: 0,
    verifiedCount: 0,
    verifiedProofs: [],
  };

  const safeBatchCount = useMemo(
    () => (tab === "needs_review" ? actions.filter((a) => isSafeForBatchApprove(a)).length : 0),
    [actions, tab],
  );

  const readyTrustBanner = useMemo(
    () => (data?.trustScores ?? []).find((t) => t.readyForAutopilot) ?? null,
    [data],
  );

  async function runScanNow() {
    if (!canAct || scanning) return;
    setScanning(true);
    try {
      const res = await fetch("/api/adonis/actions", { method: "POST" });
      const json = (await res.json()) as ActionsPayload & {
        scan?: { created: number; autoExecuted: number };
        verified?: number;
      };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Scan failed.");
        return;
      }
      setTab("needs_review");
      setDomainFilter("all");
      setData(json);
      onCountsChange?.(json.counts.needsReview, json.actions.slice(0, 3));
      const created = json.scan?.created ?? 0;
      const auto = json.scan?.autoExecuted ?? 0;
      const ver = json.verified ?? 0;
      if (created === 0 && ver === 0) {
        toast.success("Studio checked — nothing new waiting right now.");
      } else {
        const parts: string[] = [];
        if (created > 0) parts.push(`${created} new proposal${created === 1 ? "" : "s"}`);
        if (auto > 0) parts.push(`${auto} auto-run`);
        if (ver > 0) parts.push(`${ver} verified booking${ver === 1 ? "" : "s"}`);
        toast.success(`Scan complete: ${parts.join(", ")}.`);
      }
    } catch {
      toast.error("Scan failed.");
    } finally {
      setScanning(false);
    }
  }

  async function approveOne(item: ProactiveActionRecord) {
    if (!canAct || busyActionId !== null) return;
    setBusyActionId(item.id);
    try {
      const editedText = draftEdits[item.id];
      const res = await fetch("/api/adonis/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: item.status === "failed" ? "retry" : "approve",
          id: item.id,
          editedText: editedText !== undefined ? editedText : undefined,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        learnedFromEdit?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Could not run action.");
        await load(tab, domainFilter, true);
        return;
      }
      toast.success(
        json.learnedFromEdit
          ? "Sent — Adonis learned from your edit."
          : "Approved and completed.",
      );
      setDraftEdits((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
      await load(tab, domainFilter, true);
    } catch {
      toast.error("Could not run action.");
    } finally {
      setBusyActionId(null);
    }
  }

  async function dismissOne(item: ProactiveActionRecord) {
    if (!canAct || dismissingId !== null) return;
    setDismissingId(item.id);
    try {
      const res = await fetch("/api/adonis/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "dismiss", id: item.id }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Could not dismiss.");
        return;
      }
      toast.success("Dismissed.");
      await load(tab, domainFilter, true);
    } catch {
      toast.error("Could not dismiss.");
    } finally {
      setDismissingId(null);
    }
  }

  async function approveAllSafe() {
    if (!canAct || batchRunning || safeBatchCount === 0) return;
    setBatchRunning(true);
    try {
      const ids = actions.filter((a) => isSafeForBatchApprove(a)).map((a) => a.id);
      const res = await fetch("/api/adonis/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "batch_approve_safe", ids }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        batch?: { approvedCount: number; failedCount: number; skippedHeldCount: number };
        error?: string;
      };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Batch approval failed.");
        return;
      }
      const b = json.batch;
      toast.success(
        `Approved ${b?.approvedCount ?? 0} safe action${(b?.approvedCount ?? 0) === 1 ? "" : "s"}${
          b?.skippedHeldCount ? ` (${b.skippedHeldCount} held for individual review)` : ""
        }.`,
      );
      await load(tab, domainFilter, true);
    } catch {
      toast.error("Batch approval failed.");
    } finally {
      setBatchRunning(false);
    }
  }

  async function promoteRoutine(domain: ProactiveDomain) {
    if (!canAct || promotingDomain) return;
    setPromotingDomain(domain);
    try {
      const res = await fetch("/api/adonis/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "promote_autopilot", domain }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Could not switch routine to Autopilot.");
        return;
      }
      toast.success(`${proactiveDomainLabel(domain)} switched to Autopilot.`);
      await load(tab, domainFilter, true);
    } catch {
      toast.error("Could not switch routine to Autopilot.");
    } finally {
      setPromotingDomain(null);
    }
  }

  async function dismissTrustPrompt(domain: ProactiveDomain) {
    if (!canAct) return;
    try {
      await fetch("/api/adonis/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "dismiss_trust_prompt", domain }),
      });
      await load(tab, domainFilter, true);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="adonis-panel-scroll">
      <div className="adonis-panel-inner">
        <header className="adonis-panel-head">
          <div>
            <h1 className="adonis-panel-title">Action Queue</h1>
            <p className="adonis-panel-sub">
              Opportunities Adonis spotted across open slots, members, leads, reviews, and paid ads.
              Nothing sends until approved unless a routine is set to Autopilot.
            </p>
          </div>
          {canAct && (
            <div className="adonis-panel-actions">
              <Link href="/settings/notifications" className="adonis-ws-link">
                <Bell size={13} aria-hidden />
                Phone alerts
              </Link>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={scanning}
                onClick={() => void runScanNow()}
              >
                <RefreshCw size={13} aria-hidden />
                Scan now
              </Button>
              {safeBatchCount > 0 && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={batchRunning}
                  onClick={() => void approveAllSafe()}
                >
                  <CheckCheck size={14} aria-hidden />
                  Approve all safe ({safeBatchCount})
                </Button>
              )}
            </div>
          )}
        </header>

        {/* Verified Impact & ROI Strip */}
        <section className="adonis-kpi-grid" aria-label="Verified 30-day Adonis impact">
          <div className="adonis-kpi-cell">
            <div className="adonis-kpi-label">Verified revenue (30d)</div>
            <div className="adonis-kpi-val tabular">{formatEurWhole(kpis.verifiedValueCents)}</div>
            <div className="adonis-kpi-sub">
              {kpis.verifiedCount > 0 ? (
                <button
                  type="button"
                  className="adonis-proof-toggle"
                  onClick={() => setShowProofs((v) => !v)}
                >
                  {kpis.verifiedCount} confirmed {kpis.verifiedCount === 1 ? "booking/saving" : "bookings & savings"}
                  {showProofs ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
                </button>
              ) : (
                "Counts confirmed bookings & trims only"
              )}
            </div>
          </div>

          <div className="adonis-kpi-cell">
            <div className="adonis-kpi-label">Waiting opportunity</div>
            <div className="adonis-kpi-val tabular">{formatEurWhole(kpis.pendingOpportunityCents)}</div>
            <div className="adonis-kpi-sub">
              {counts.needsReview} open {counts.needsReview === 1 ? "proposal" : "proposals"}
            </div>
          </div>

          <div className="adonis-kpi-cell">
            <div className="adonis-kpi-label">Time saved (30d)</div>
            <div className="adonis-kpi-val tabular">{formatHoursSaved(kpis.minutesSaved)}</div>
            <div className="adonis-kpi-sub">
              {kpis.actionsExecuted} {kpis.actionsExecuted === 1 ? "action" : "actions"} completed
            </div>
          </div>

          <div className="adonis-kpi-cell">
            <div className="adonis-kpi-label">Last studio scan</div>
            <div className="adonis-kpi-val adonis-kpi-val--sm tabular">
              {formatShortTime(data?.lastScanAt ?? null)}
            </div>
            <div className="adonis-kpi-sub">
              {kpis.actionsShadowLogged > 0
                ? `${kpis.actionsShadowLogged} shadow runs logged`
                : "Runs automatically every 15 min"}
            </div>
          </div>
        </section>

        {/* Expandable strict DB attribution proof drawer */}
        {showProofs && kpis.verifiedProofs.length > 0 && (
          <section className="adonis-proof-box" aria-label="Verified revenue proof">
            <div className="adonis-proof-head">
              <span>Verified database proof (last 30 days)</span>
              <span>Only real bookings, payments &amp; confirmed ad trims</span>
            </div>
            <div className="adonis-proof-list">
              {kpis.verifiedProofs.map((p) => (
                <div key={p.id} className="adonis-proof-row">
                  <div>
                    <div className="adonis-proof-title">
                      {p.targetLabel} · {proactiveDomainLabel(p.domain)}
                    </div>
                    <div className="adonis-proof-reason">{cleanReason(p.verifiedReason)}</div>
                  </div>
                  <div className="adonis-proof-amt tabular">{formatEurWhole(p.verifiedValueCents)}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Earned Trust 1-click Autopilot promotion banner */}
        {canAct && readyTrustBanner && (
          <section className="adonis-trust-banner" aria-label="Earned trust autopilot recommendation">
            <div className="adonis-trust-copy">
              <div className="adonis-trust-title">
                <Sparkles size={14} aria-hidden />
                {readyTrustBanner.label} is ready for Autopilot
              </div>
              <p className="adonis-trust-sub">
                You approved {Math.round(readyTrustBanner.unchangedRate * 100)}% unchanged across{" "}
                {readyTrustBanner.totalDecided} recent reviews. Clinical flags, 1–3 star reviews, and quiet hours still hold automatically.
              </p>
            </div>
            <div className="adonis-trust-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={promotingDomain === readyTrustBanner.domain}
                onClick={() => void promoteRoutine(readyTrustBanner.domain)}
              >
                Switch to Autopilot
              </Button>
              <button
                type="button"
                className="adonis-text-btn"
                onClick={() => void dismissTrustPrompt(readyTrustBanner.domain)}
              >
                Not now
              </button>
            </div>
          </section>
        )}

        {/* Filter bar */}
        <div className="adonis-q-controls">
          <div className="adonis-tier-seg" role="tablist" aria-label="Action queue view">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "needs_review"}
              className="adonis-tier-btn"
              data-active={tab === "needs_review" ? "true" : "false"}
              onClick={() => setTab("needs_review")}
            >
              Needs review ({counts.needsReview})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "shadow"}
              className="adonis-tier-btn"
              data-active={tab === "shadow" ? "true" : "false"}
              onClick={() => setTab("shadow")}
            >
              Shadow log ({counts.shadow})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "executed"}
              className="adonis-tier-btn"
              data-active={tab === "executed" ? "true" : "false"}
              onClick={() => setTab("executed")}
            >
              Executed &amp; verified ({counts.executed})
            </button>
          </div>

          <select
            aria-label="Filter by routine"
            className="adonis-input adonis-q-select"
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value as "all" | ProactiveDomain)}
          >
            <option value="all">All routines</option>
            {PROACTIVE_DOMAINS.filter((d) => d !== "slot_fill_outreach").map((d) => (
              <option key={d} value={d}>
                {proactiveDomainLabel(d)}
              </option>
            ))}
          </select>
        </div>

        {/* Action Cards */}
        {loading ? (
          <div className="adonis-mem-empty">Loading Action Queue...</div>
        ) : actions.length === 0 ? (
          <div className="adonis-mem-empty">
            {tab === "needs_review"
              ? "All clear — no proactive proposals waiting right now. Click Scan now to check open slots, at-risk members, leads, reviews, and ads."
              : tab === "shadow"
                ? "No Shadow simulations logged yet. Switch any routine to Shadow in Routines to test what Adonis would do without sending."
                : "No completed proactive actions in the last 30 days yet."}
          </div>
        ) : (
          <div className="adonis-q-list" role="list">
            {actions.map((item) => {
              const editable = tab === "needs_review" && canAct && isEditableTextAction(item.payload);
              const draftVal = draftEdits[item.id] ?? item.editedText ?? item.previewText;
              const isEdited = draftVal.trim() !== item.previewText.trim();
              const isHeld = item.status === "held" || item.guardrailReasons.length > 0;

              return (
                <article
                  key={item.id}
                  id={`adonis-action-${item.id}`}
                  className="adonis-q-card"
                  data-held={isHeld ? "true" : "false"}
                  data-focused={focusActionId === item.id ? "true" : "false"}
                  role="listitem"
                >
                  <div className="adonis-q-top">
                    <div className="adonis-q-meta">
                      <span className="adonis-q-domain">{proactiveDomainLabel(item.domain)}</span>
                      <span className="adonis-q-target">{item.targetLabel}</span>
                      <span className="adonis-q-conf tabular">
                        {Math.round(item.confidence * 100)}% confidence
                      </span>
                    </div>
                    <div className="adonis-q-badges">
                      {item.verifiedValueCents != null && item.verifiedValueCents > 0 && (
                        <span className="adonis-q-verified tabular">
                          <ShieldCheck size={12} aria-hidden />
                          Verified {formatEurWhole(item.verifiedValueCents)}
                        </span>
                      )}
                      {tab === "needs_review" && item.expectedValueCents > 0 && (
                        <span className="adonis-q-opp tabular">
                          Est. {formatEurWhole(item.expectedValueCents)}
                        </span>
                      )}
                      {tab !== "needs_review" && (
                        <span className="adonis-q-status">{statusLabel(item.status)}</span>
                      )}
                    </div>
                  </div>

                  <h2 className="adonis-q-title">{item.title}</h2>
                  <p className="adonis-q-rationale">{item.rationale}</p>

                  {isHeld && (
                    <div className="adonis-q-guardrail">
                      <AlertTriangle size={13} aria-hidden />
                      <span>
                        {item.guardrailReasons.length > 0
                          ? item.guardrailReasons.map(formatGuardrailLabel).join(" · ")
                          : "Held for individual human review (excluded from batch approve)"}
                      </span>
                    </div>
                  )}

                  {item.outcomeError && (
                    <div className="adonis-q-error">Last run failed: {item.outcomeError}</div>
                  )}

                  {item.payload.kind === "ad_budget_shift" ? (
                    <div className="adonis-q-diff">
                      <div>
                        <span className="adonis-q-diff-k">Current daily budget</span>
                        <span className="adonis-q-diff-v tabular">
                          {formatEurWhole(item.payload.currentDailyBudgetCents)}/day
                        </span>
                      </div>
                      <span className="adonis-q-diff-arrow" aria-hidden>
                        -&gt;
                      </span>
                      <div>
                        <span className="adonis-q-diff-k">Proposed daily budget</span>
                        <span className="adonis-q-diff-v tabular">
                          {formatEurWhole(item.payload.proposedDailyBudgetCents)}/day (
                          {item.payload.deltaPct > 0 ? "+" : ""}
                          {item.payload.deltaPct}%)
                        </span>
                      </div>
                    </div>
                  ) : editable ? (
                    <div className="adonis-q-editor">
                      <textarea
                        className="adonis-q-textarea"
                        rows={3}
                        aria-label={`Edit message for ${item.targetLabel}`}
                        value={draftVal}
                        onChange={(e) =>
                          setDraftEdits((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                      />
                      {isEdited && (
                        <div className="adonis-q-edit-hint">
                          Edited — approving will send your version and teach Adonis your style.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="adonis-q-preview">{item.editedText ?? item.previewText}</div>
                  )}

                  {item.verifiedReason && (
                    <div className="adonis-q-proof-line">
                      Verified outcome: {cleanReason(item.verifiedReason)}
                    </div>
                  )}

                  <div className="adonis-q-foot">
                    <span className="adonis-q-time tabular">
                      {tab === "executed" && item.executedAt
                        ? `Completed ${formatShortTime(item.executedAt)}`
                        : `Spotted ${formatShortTime(item.createdAt)}`}
                    </span>

                    {tab === "needs_review" && canAct && (
                      <div className="adonis-q-btns">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={dismissingId === item.id}
                          onClick={() => void dismissOne(item)}
                        >
                          <X size={13} aria-hidden />
                          Dismiss
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={busyActionId === item.id}
                          onClick={() => void approveOne(item)}
                        >
                          <Check size={13} aria-hidden />
                          {item.status === "failed"
                            ? "Retry"
                            : isEdited
                              ? "Save edit & run"
                              : "Approve & run"}
                        </Button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
