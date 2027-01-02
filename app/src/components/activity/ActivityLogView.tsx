"use client";

import { Fragment, useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  User,
  X,
  Zap,
} from "lucide-react";

import type {
  ActivityActor,
  ActivityCategory,
  ActivityFeedCounts,
  ActivityLogEntry,
} from "@/lib/activity/feed";

import "./activity.css";

type CategoryFilter = "all" | ActivityCategory;
type ActorFilter = "all" | ActivityActor;

function fmtWhen(ms: number): string {
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60_000) return "Just now";
  if (diff >= 0 && diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff >= 0 && diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleString("en-IE", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtExact(ms: number): string {
  return new Date(ms).toLocaleString("en-IE", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function ActorChip({ actor }: { actor: ActivityActor }) {
  if (actor === "ai") {
    return (
      <span className="act-chip act-chip-ai">
        <Sparkles size={11} />
        AI
      </span>
    );
  }
  if (actor === "automation") {
    return (
      <span className="act-chip act-chip-auto">
        <Zap size={11} />
        Automation
      </span>
    );
  }
  if (actor === "staff") {
    return (
      <span className="act-chip">
        <User size={11} />
        Staff
      </span>
    );
  }
  return (
    <span className="act-chip">
      <Cpu size={11} />
      System
    </span>
  );
}

function statusChipClass(tone: ActivityLogEntry["statusTone"]): string {
  if (tone === "success") return "act-chip act-chip-success";
  if (tone === "warning") return "act-chip act-chip-warning";
  if (tone === "danger") return "act-chip act-chip-danger";
  if (tone === "info") return "act-chip act-chip-ai";
  return "act-chip";
}

export function ActivityLogView({
  entries,
  counts,
  hasMore,
  currentLimit,
  initialCategory = "all",
  initialActor = "all",
  initialQuery = "",
}: {
  entries: ActivityLogEntry[];
  counts: ActivityFeedCounts;
  hasMore: boolean;
  currentLimit: number;
  initialCategory?: string;
  initialActor?: string;
  initialQuery?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const normalizedCat = (
    ["all", "pipeline", "ai", "automation", "messages", "sales", "system"].includes(initialCategory)
      ? initialCategory
      : "all"
  ) as CategoryFilter;
  const normalizedActor = (
    ["all", "ai", "automation", "staff", "system"].includes(initialActor) ? initialActor : "all"
  ) as ActorFilter;

  const [category, setCategory] = useState<CategoryFilter>(normalizedCat);
  const [actor, setActor] = useState<ActorFilter>(normalizedActor);
  const [q, setQ] = useState(initialQuery);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setCategory(normalizedCat);
  }, [normalizedCat]);

  useEffect(() => {
    setActor(normalizedActor);
  }, [normalizedActor]);

  useEffect(() => {
    setQ(initialQuery);
  }, [initialQuery]);

  const buildUrl = useCallback(
    (next: { category?: CategoryFilter; actor?: ActorFilter; q?: string; limit?: number }) => {
      const c = next.category ?? category;
      const a = next.actor ?? actor;
      const query = (next.q ?? q).trim();
      const params = new URLSearchParams();
      if (c !== "all") params.set("category", c);
      if (a !== "all") params.set("actor", a);
      if (query) params.set("q", query);
      if (next.limit && next.limit !== 120) params.set("limit", String(next.limit));
      const qs = params.toString();
      return qs ? `/activity?${qs}` : "/activity";
    },
    [category, actor, q],
  );

  function selectCategory(nextCat: CategoryFilter) {
    setCategory(nextCat);
    setExpanded({});
    const url = buildUrl({ category: nextCat, limit: 120 });
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  function selectActor(nextActor: ActorFilter) {
    setActor(nextActor);
    setExpanded({});
    const url = buildUrl({ actor: nextActor, limit: 120 });
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  useEffect(() => {
    const trimmed = q.trim();
    if (trimmed === initialQuery.trim()) return;
    const timer = setTimeout(() => {
      const url = buildUrl({ q: trimmed, limit: 120 });
      startTransition(() => {
        router.replace(url, { scroll: false });
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [q, initialQuery, buildUrl, router]);

  function submitSearchNow() {
    const trimmed = q.trim();
    if (trimmed === initialQuery.trim()) return;
    const url = buildUrl({ q: trimmed, limit: 120 });
    startTransition(() => {
      router.replace(url, { scroll: false });
    });
  }

  function refreshNow() {
    startTransition(() => {
      router.refresh();
    });
  }

  function loadMore() {
    const url = buildUrl({ limit: Math.min(500, currentLimit + 120) });
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  const remaining = Math.max(0, counts.matchingTotal - entries.length);
  const canLoadMore = hasMore && currentLimit < 500;

  const categoryPills: Array<[CategoryFilter, string, number]> = [
    ["all", "All", counts.categories.all],
    ["pipeline", "Pipeline", counts.categories.pipeline],
    ["ai", "AI decisions", counts.categories.ai],
    ["automation", "Automations", counts.categories.automation],
    ["messages", "Messages", counts.categories.messages],
    ["sales", "Bookings & sales", counts.categories.sales],
  ];
  if (counts.categories.system > 0 || category === "system") {
    categoryPills.push(["system", "System", counts.categories.system]);
  }

  const actorPills: Array<[ActorFilter, string, number]> = [
    ["all", "All actors", counts.actors.all],
    ["ai", "AI", counts.actors.ai],
    ["automation", "Automation", counts.actors.automation],
    ["staff", "Staff", counts.actors.staff],
    ["system", "System", counts.actors.system],
  ];

  return (
    <div className="act-shell">
      <header className="act-topbar">
        <div className="act-topbar-left">
          <h1 className="act-title">Activity log</h1>
          <span className="act-hint">
            {counts.matchingTotal > entries.length
              ? `Showing ${entries.length.toLocaleString("en-IE")} of ${counts.matchingTotal.toLocaleString("en-IE")}`
              : `${counts.matchingTotal.toLocaleString("en-IE")} ${counts.matchingTotal === 1 ? "event" : "events"}`}
            {isPending ? " · Loading..." : ""}
          </span>
        </div>

        <div className="act-topbar-right">
          <div className="act-search-wrap">
            <Search size={14} className="act-search-ic" />
            <input
              type="text"
              className="act-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitSearchNow();
              }}
              placeholder="Search person, reasoning, stage..."
              aria-label="Search activity log"
            />
            {q && (
              <button
                type="button"
                className="act-search-clear"
                aria-label="Clear search"
                onClick={() => setQ("")}
              >
                <X size={12} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="act-btn"
            disabled={isPending}
            onClick={refreshNow}
            title="Refresh activity log"
          >
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>
      </header>

      <div className="act-body">
        <div className="act-toolbar">
          <div className="act-pills" role="group" aria-label="Filter by category">
            {categoryPills.map(([key, label, cnt]) => (
              <button
                key={key}
                type="button"
                className="act-pill"
                data-active={category === key}
                onClick={() => selectCategory(key)}
              >
                <span>{label}</span>
                <span className="act-pill-count">{cnt.toLocaleString("en-IE")}</span>
              </button>
            ))}
          </div>

          <div className="act-pills" role="group" aria-label="Filter by actor">
            {actorPills.map(([key, label, cnt]) => (
              <button
                key={key}
                type="button"
                className="act-pill"
                data-active={actor === key}
                onClick={() => selectActor(key)}
              >
                <span>{label}</span>
                <span className="act-pill-count">{cnt.toLocaleString("en-IE")}</span>
              </button>
            ))}
          </div>
        </div>

        <div
          className="act-table-card"
          style={isPending ? { opacity: 0.6, transition: "opacity 120ms ease" } : undefined}
        >
          <table className="act-table">
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Event</th>
                <th>Actor</th>
                <th>Person</th>
                <th>What happened &amp; why</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const open = Boolean(expanded[entry.id]);
                const hasDetail = Boolean(
                  entry.reasoning ||
                    entry.previewText ||
                    entry.guardrails.length > 0 ||
                    entry.confidence != null ||
                    entry.fromStage ||
                    entry.toStage ||
                    entry.relatedHref,
                );
                return (
                  <Fragment key={entry.id}>
                    <tr
                      className={hasDetail ? "act-row-expandable" : undefined}
                      onClick={() => {
                        if (!hasDetail) return;
                        setExpanded((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }));
                      }}
                    >
                      <td style={{ width: 32, paddingRight: 0 }}>
                        {hasDetail ? (
                          <button
                            type="button"
                            className="act-icon-btn"
                            aria-expanded={open}
                            aria-label={open ? "Collapse reasoning" : "Inspect reasoning"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpanded((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }));
                            }}
                          >
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        ) : null}
                      </td>
                      <td>
                        <span className={entry.statusBadge && entry.category === "ai" ? statusChipClass(entry.statusTone) : "act-chip"}>
                          {entry.eventLabel}
                        </span>
                      </td>
                      <td>
                        <ActorChip actor={entry.actor} />
                      </td>
                      <td>
                        {entry.personHref && entry.personName ? (
                          <Link
                            href={entry.personHref}
                            className="act-person-link"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span>{entry.personName}</span>
                            <ExternalLink size={11} style={{ flexShrink: 0, opacity: 0.7 }} />
                          </Link>
                        ) : (
                          <span style={{ color: entry.personName ? "var(--text-primary)" : "var(--text-tertiary)" }}>
                            {entry.personName ?? "-"}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="act-summary-cell" title={entry.reasoning ? `${entry.summary} — ${entry.reasoning}` : entry.summary}>
                          {entry.toStage && (
                            <span className="act-stage-flow">
                              {entry.fromStage && (
                                <>
                                  <span className="act-stage-from">{entry.fromStage}</span>
                                  <ArrowRight size={11} style={{ opacity: 0.6 }} />
                                </>
                              )}
                              <span>{entry.toStage}</span>
                            </span>
                          )}
                          <span className="act-summary-text">{entry.summary}</span>
                        </div>
                      </td>
                      <td title={fmtExact(entry.at)} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {fmtWhen(entry.at)}
                      </td>
                    </tr>

                    {open && hasDetail && (
                      <tr className="act-detail-row">
                        <td colSpan={6}>
                          <div className="act-detail-box">
                            <div className="act-detail-head">
                              <div className="act-detail-badges">
                                <span className="act-hint">{fmtExact(entry.at)}</span>
                                {entry.statusBadge && (
                                  <span className={statusChipClass(entry.statusTone)}>
                                    {entry.statusBadge}
                                  </span>
                                )}
                                {entry.confidence != null && (
                                  <span className="act-chip">
                                    Confidence {entry.confidence}%
                                  </span>
                                )}
                                {entry.toStage && (
                                  <span className="act-stage-flow">
                                    {entry.fromStage && (
                                      <>
                                        <span className="act-stage-from">{entry.fromStage}</span>
                                        <ArrowRight size={11} style={{ opacity: 0.6 }} />
                                      </>
                                    )}
                                    <span>{entry.toStage}</span>
                                  </span>
                                )}
                              </div>
                              {entry.relatedHref && (
                                <Link href={entry.relatedHref} className="act-btn" style={{ height: 27, fontSize: 12.5 }}>
                                  <span>{entry.relatedLabel ?? "Open"}</span>
                                  <ExternalLink size={12} />
                                </Link>
                              )}
                            </div>

                            {entry.reasoning && (
                              <div className="act-reasoning-card">
                                <span className="act-reasoning-label">Why this happened</span>
                                <div className="act-reasoning-text">{entry.reasoning}</div>
                              </div>
                            )}

                            {entry.guardrails.length > 0 && (
                              <div className="act-guardrails">
                                {entry.guardrails.map((g, idx) => (
                                  <span key={idx} className="act-chip act-chip-warning">
                                    <ShieldAlert size={11} />
                                    {g}
                                  </span>
                                ))}
                              </div>
                            )}

                            {entry.previewText && (
                              <div className="act-preview-box">{entry.previewText}</div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}

              {entries.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: "36px 16px", color: "var(--text-tertiary)" }}>
                    {counts.total === 0 && !q.trim()
                      ? "No activity has been recorded yet."
                      : "No events match your active filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {canLoadMore && (
          <div className="act-load-more">
            <button type="button" className="act-btn" onClick={loadMore} disabled={isPending}>
              Load more events ({remaining.toLocaleString("en-IE")} remaining)
            </button>
          </div>
        )}
        {hasMore && !canLoadMore && (
          <div className="act-hint" style={{ textAlign: "center" }}>
            Showing newest 500 matching events. Narrow with category, actor, or search to find older entries.
          </div>
        )}
      </div>
    </div>
  );
}
