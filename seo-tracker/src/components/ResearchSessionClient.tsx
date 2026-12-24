"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Check,
  Download,
  FileText,
  Layers,
  Loader2,
  Plus,
  Search,
  Send,
  Sparkles,
  Target,
  Users,
  X,
} from "lucide-react";
import type {
  BuildStatus,
  ResearchClusterRecord,
  ResearchSessionDetail,
} from "@/lib/research/store";
import type { NavBusinessItem } from "./AppShell";
import { PageBlueprintDrawer } from "./PageBlueprintDrawer";

interface ResearchSessionClientProps {
  initialDetail: ResearchSessionDetail;
  businesses: NavBusinessItem[];
}

function scoreTone(score: number): string {
  if (score >= 70) {
    return "bg-[var(--success-soft)] text-[var(--success)] border-[rgba(63,185,80,0.32)]";
  }
  if (score >= 45) {
    return "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[rgba(91,149,255,0.32)]";
  }
  return "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline-strong)]";
}

function difficultyTone(score: number): string {
  if (score <= 38) {
    return "text-[var(--success)]";
  }
  if (score <= 62) {
    return "text-[var(--warning)]";
  }
  return "text-[var(--danger)]";
}

function gapLabel(status: ResearchClusterRecord["gapStatus"], rank: number | null) {
  if (status === "content_gap") {
    return {
      text: "Content Gap",
      cls: "bg-[var(--success-soft)] text-[var(--success)] border-[rgba(63,185,80,0.35)]",
    };
  }
  if (status === "page_2_plus") {
    return {
      text: rank ? `Ranks #${rank} (Page 2+)` : "Page 2+",
      cls: "bg-[var(--warning-soft)] text-[var(--warning)] border-[rgba(229,180,73,0.35)]",
    };
  }
  if (status === "top_10") {
    return {
      text: rank ? `Ranks #${rank}` : "Top 10",
      cls: "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[rgba(91,149,255,0.35)]",
    };
  }
  if (status === "top_3") {
    return {
      text: rank ? `Already #${rank}` : "Top 3",
      cls: "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline-strong)]",
    };
  }
  return null;
}

export function ResearchSessionClient({
  initialDetail,
  businesses,
}: ResearchSessionClientProps) {
  const router = useRouter();
  const [detail, setDetail] = useState(initialDetail);
  const [tab, setTab] = useState<"pages" | "keywords" | "rivals">("pages");
  const [targetBusinessId, setTargetBusinessId] = useState<string>(
    initialDetail.session.businessId
      ? String(initialDetail.session.businessId)
      : businesses[0]
        ? String(businesses[0].id)
        : "",
  );
  const [activeClusterId, setActiveClusterId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "content_gap" | "planned" | "in_progress" | "published"
  >("all");
  const [kwSearch, setKwSearch] = useState("");
  const [selectedKwIds, setSelectedKwIds] = useState<Set<number>>(new Set());
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [trackingRival, setTrackingRival] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    null,
  );

  const { session, clusters, keywords, rivalKeywords } = detail;
  const activeCluster =
    clusters.find((c) => c.id === activeClusterId) ?? null;

  async function refreshSession() {
    const res = await fetch(`/api/research/${session.id}`, {
      cache: "no-store",
    });
    if (res.ok) {
      setDetail(await res.json());
    }
    router.refresh();
  }

  async function handleUpdateClusterStatus(
    clusterId: number,
    patch: { buildStatus?: BuildStatus; publishedUrl?: string | null },
  ) {
    const res = await fetch(
      `/api/research/${session.id}/clusters/${clusterId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    if (res.ok) {
      await refreshSession();
    }
  }

  async function handleSendToTracker(opts: {
    key: string;
    clusterId?: number;
    keywordIds?: number[];
  }) {
    if (!targetBusinessId) {
      setBanner({
        type: "err",
        text: "Create or select a tracked business first before sending keywords to Rank Tracker.",
      });
      return;
    }

    setSendingId(opts.key);
    setBanner(null);
    try {
      const res = await fetch(`/api/research/${session.id}/track`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: Number(targetBusinessId),
          clusterId: opts.clusterId,
          keywordIds: opts.keywordIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send keywords.");
      setSelectedKwIds(new Set());
      await refreshSession();
      setBanner({
        type: "ok",
        text: `Sent ${data.addedCount} keyword(s) to Rank Tracker${data.skippedCount ? ` (${data.skippedCount} already tracked)` : ""}.`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to send keywords.",
      });
    } finally {
      setSendingId(null);
    }
  }

  async function handleTrackRivalFromBrand(rivalTerm: string) {
    if (!targetBusinessId) {
      setBanner({
        type: "err",
        text: "Select a tracked business above to add competitors to it.",
      });
      return;
    }
    setTrackingRival(rivalTerm);
    setBanner(null);
    try {
      const town = session.location.split(",")[0]?.trim() || "";
      const cleanName = rivalTerm
        .replace(new RegExp(`\\b${town}\\b`, "gi"), "")
        .replace(/\b(menu|open now|reviews|hours|prices)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();

      const res = await fetch(`/api/businesses/${targetBusinessId}/competitors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: cleanName || rivalTerm }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add competitor.");
      setBanner({
        type: "ok",
        text: `Added "${data.competitor.name}" as a tracked competitor (backfilled ${data.backfilledSnapshots} snapshot(s)).`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to track competitor.",
      });
    } finally {
      setTrackingRival(null);
    }
  }

  const clusterById = new Map(clusters.map((c) => [c.id, c]));
  const contentGapCount = clusters.filter(
    (c) => c.gapStatus === "content_gap" || c.gapStatus === "page_2_plus",
  ).length;
  const builtCount = clusters.filter((c) => c.buildStatus === "published").length;

  const visibleClusters = clusters.filter((c) => {
    if (statusFilter === "content_gap") {
      return c.gapStatus === "content_gap" || c.gapStatus === "page_2_plus";
    }
    if (statusFilter !== "all") return c.buildStatus === statusFilter;
    return true;
  });

  const filteredKeywords = keywords.filter((k) =>
    kwSearch.trim()
      ? k.term.toLowerCase().includes(kwSearch.trim().toLowerCase())
      : true,
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-3">
        <Link
          href="/research"
          className="inline-flex items-center gap-1.5 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All Research Sessions
        </Link>

        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {session.title}
            </h1>
            <div className="text-sm text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{session.location}</span>
              <span>&middot;</span>
              <span>
                {session.volumeSource === "dataforseo"
                  ? "DataForSEO Exact Volumes"
                  : "Google Demand Signal (Serper)"}
              </span>
              <span>&middot;</span>
              <span className="tabular-nums">
                Cost: ${session.estimatedCostUsd.toFixed(4)}
              </span>
              {detail.business && (
                <>
                  <span>&middot;</span>
                  <Link
                    href={`/businesses/${detail.business.id}`}
                    className="text-[var(--accent-ink)] hover:underline"
                  >
                    {detail.business.name}
                  </Link>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {businesses.length > 0 && (
              <select
                value={targetBusinessId}
                onChange={(e) => setTargetBusinessId(e.target.value)}
                className="input-field !w-auto !py-1.5 !text-xs"
                title="Target business for Send to Rank Tracker"
              >
                {businesses.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    Track under: {b.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={!targetBusinessId || sendingId === "all-primary"}
              onClick={() => handleSendToTracker({ key: "all-primary" })}
              className="btn-primary !py-1.5 !text-xs"
            >
              {sendingId === "all-primary" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Track Primary Keywords
            </button>
            <a
              href={`/api/research/${session.id}/export.csv`}
              className="btn-secondary !py-1.5 !text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </a>
          </div>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl text-sm border flex items-center justify-between gap-3 ${
            banner.type === "ok"
              ? "bg-[var(--success-soft)] border-[rgba(63,185,80,0.3)] text-[var(--success)]"
              : "bg-[var(--danger-soft)] border-[rgba(248,81,73,0.3)] text-[var(--danger)]"
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="panel p-4">
          <div className="text-xs text-[var(--text-tertiary)]">
            Recommended Pages
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1">
            {clusters.length}
          </div>
        </div>
        <div className="panel p-4">
          <div className="text-xs text-[var(--text-tertiary)]">
            Content Gaps / Page 2+
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1 text-[var(--success)]">
            {detail.business ? contentGapCount : "--"}
          </div>
        </div>
        <div className="panel p-4">
          <div className="text-xs text-[var(--text-tertiary)]">
            Non-Branded Terms
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1">
            {keywords.length}
          </div>
        </div>
        <div className="panel p-4">
          <div className="text-xs text-[var(--text-tertiary)]">
            Rival Brand Searches
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1 text-[var(--warning)]">
            {rivalKeywords.length}
          </div>
        </div>
        <div className="panel p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-[var(--text-tertiary)]">
            Pages Published
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-1 text-[var(--accent-ink)]">
            {builtCount} / {clusters.length}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--hairline)] pb-3">
        {[
          {
            id: "pages",
            label: `Recommended Pages (${clusters.length})`,
            icon: Layers,
          },
          {
            id: "keywords",
            label: `All Keywords (${keywords.length})`,
            icon: Search,
          },
          {
            id: "rivals",
            label: `Competitor Brand Searches (${rivalKeywords.length})`,
            icon: Users,
          },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as "pages" | "keywords" | "rivals")}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                tab === t.id
                  ? "bg-[var(--surface-2)] text-[var(--text-primary)] border-[var(--hairline-strong)]"
                  : "bg-transparent text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: RECOMMENDED PAGES */}
      {tab === "pages" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["all", "All Pages"],
                ["content_gap", "Content Gaps"],
                ["planned", "Planned"],
                ["in_progress", "In Progress"],
                ["published", "Published"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-xs border ${
                  statusFilter === key
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[rgba(91,149,255,0.35)]"
                    : "bg-[var(--surface-1)] text-[var(--text-secondary)] border-[var(--hairline)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3.5">
            {visibleClusters.map((cluster) => {
              const gap = gapLabel(
                cluster.gapStatus,
                cluster.businessCurrentRank,
              );
              const clusterKws = keywords.filter(
                (k) => k.clusterId === cluster.id,
              );
              const allTracked =
                clusterKws.length > 0 &&
                clusterKws.every((k) => k.trackedKeywordId !== null);

              return (
                <div
                  key={cluster.id}
                  className="panel p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4 hover:border-[var(--hairline-strong)] transition-colors"
                >
                  <div className="min-w-0 space-y-2.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-xs font-semibold tabular-nums border ${scoreTone(cluster.opportunityScore)}`}
                      >
                        Opp {cluster.opportunityScore}
                      </span>
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {cluster.title}
                      </h3>
                      <span className="font-mono text-xs text-[var(--accent-ink)]">
                        {cluster.slug}
                      </span>
                      {gap && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${gap.cls}`}
                        >
                          {gap.text}
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                      <span>
                        Primary:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {cluster.primaryKeyword}
                        </strong>
                      </span>
                      <span>
                        {cluster.totalMonthlyVolume !== null
                          ? `Volume: ${cluster.totalMonthlyVolume.toLocaleString()}/mo`
                          : `Demand Signal: ${cluster.demandScore}/100`}
                      </span>
                      <span>
                        SERP Difficulty:{" "}
                        <strong className={difficultyTone(cluster.difficultyScore)}>
                          {cluster.difficultyScore}/100
                        </strong>
                      </span>
                      <span className="capitalize">
                        Intent: {cluster.intent.replace("_", " ")}
                      </span>
                    </div>

                    {cluster.weakSerpSignals.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {cluster.weakSerpSignals.map((sig) => (
                          <span
                            key={sig}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-[var(--success-soft)] text-[var(--success)] border border-[rgba(63,185,80,0.28)]"
                          >
                            <Sparkles className="w-3 h-3" />
                            {sig}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {clusterKws.slice(0, 8).map((kw) => (
                        <span
                          key={kw.id}
                          className={`px-2 py-0.5 rounded text-[11px] border ${
                            kw.trackedKeywordId
                              ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[rgba(91,149,255,0.3)]"
                              : "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline)]"
                          }`}
                        >
                          {kw.term}
                        </span>
                      ))}
                      {clusterKws.length > 8 && (
                        <span className="text-[11px] text-[var(--text-tertiary)] self-center">
                          +{clusterKws.length - 8} more
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-row lg:flex-col items-center lg:items-end gap-2 shrink-0">
                    <select
                      value={cluster.buildStatus}
                      onChange={(e) =>
                        handleUpdateClusterStatus(cluster.id, {
                          buildStatus: e.target.value as BuildStatus,
                        })
                      }
                      className="input-field !w-36 !py-1.5 !text-xs capitalize"
                    >
                      <option value="planned">Planned</option>
                      <option value="in_progress">In Progress</option>
                      <option value="published">Published</option>
                    </select>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveClusterId(cluster.id)}
                        className="btn-primary !py-1.5 !px-3 !text-xs"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Page Blueprint
                      </button>

                      <button
                        type="button"
                        disabled={
                          !targetBusinessId ||
                          allTracked ||
                          sendingId === `cl-${cluster.id}`
                        }
                        onClick={() =>
                          handleSendToTracker({
                            key: `cl-${cluster.id}`,
                            clusterId: cluster.id,
                          })
                        }
                        className="btn-secondary !py-1.5 !px-2.5 !text-xs"
                      >
                        {sendingId === `cl-${cluster.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : allTracked ? (
                          <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                        ) : (
                          <Target className="w-3.5 h-3.5" />
                        )}
                        {allTracked ? "Tracked" : "Track"}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: ALL KEYWORDS */}
      {tab === "keywords" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[var(--text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={kwSearch}
                onChange={(e) => setKwSearch(e.target.value)}
                placeholder="Filter discovered keywords..."
                className="input-field !pl-9"
              />
            </div>

            {selectedKwIds.size > 0 && (
              <button
                type="button"
                disabled={!targetBusinessId || sendingId === "selected"}
                onClick={() =>
                  handleSendToTracker({
                    key: "selected",
                    keywordIds: Array.from(selectedKwIds),
                  })
                }
                className="btn-primary !text-xs"
              >
                {sendingId === "selected" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                Send {selectedKwIds.size} Selected to Rank Tracker
              </button>
            )}
          </div>

          <div className="panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                    <th className="py-3 px-4 w-8">
                      <input
                        type="checkbox"
                        checked={
                          filteredKeywords.length > 0 &&
                          filteredKeywords.every((k) => selectedKwIds.has(k.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedKwIds(
                              new Set(filteredKeywords.map((k) => k.id)),
                            );
                          } else {
                            setSelectedKwIds(new Set());
                          }
                        }}
                      />
                    </th>
                    <th className="py-3 px-3 font-semibold">Keyword</th>
                    <th className="py-3 px-3 font-semibold">Assigned Page</th>
                    <th className="py-3 px-3 font-semibold text-center">Intent</th>
                    <th className="py-3 px-3 font-semibold text-right">
                      {session.volumeSource === "dataforseo"
                        ? "Volume / mo"
                        : "Demand Signal"}
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">Opp Score</th>
                    <th className="py-3 px-4 font-semibold text-right">Tracker</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-sm">
                  {filteredKeywords.map((kw) => {
                    const cl = kw.clusterId ? clusterById.get(kw.clusterId) : null;
                    return (
                      <tr key={kw.id} className="hover:bg-[var(--surface-2)]/50">
                        <td className="py-3 px-4">
                          <input
                            type="checkbox"
                            checked={selectedKwIds.has(kw.id)}
                            onChange={(e) => {
                              const next = new Set(selectedKwIds);
                              if (e.target.checked) next.add(kw.id);
                              else next.delete(kw.id);
                              setSelectedKwIds(next);
                            }}
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium">{kw.term}</div>
                          <div className="text-[11px] text-[var(--text-tertiary)]">
                            Source: {kw.source}
                            {kw.bestAutocompletePos
                              ? ` · Suggest #${kw.bestAutocompletePos}`
                              : ""}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs">
                          {cl ? (
                            <button
                              type="button"
                              onClick={() => setActiveClusterId(cl.id)}
                              className="text-[var(--accent-ink)] hover:underline text-left"
                            >
                              {cl.title}
                            </button>
                          ) : (
                            "--"
                          )}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="px-2 py-0.5 rounded bg-[var(--surface-2)] border border-[var(--hairline)] text-[11px] text-[var(--text-secondary)] capitalize">
                            {kw.intent.replace("_", " ")}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-xs">
                          {kw.monthlyVolume !== null
                            ? `${kw.monthlyVolume.toLocaleString()}/mo`
                            : `${kw.demandScore}/100`}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums font-semibold">
                          {kw.opportunityScore}
                        </td>
                        <td className="py-3 px-4 text-right text-xs">
                          {kw.trackedKeywordId ? (
                            <span className="inline-flex items-center gap-1 text-[var(--success)]">
                              <Check className="w-3.5 h-3.5" />
                              Tracked
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!targetBusinessId}
                              onClick={() =>
                                handleSendToTracker({
                                  key: `kw-${kw.id}`,
                                  keywordIds: [kw.id],
                                })
                              }
                              className="text-[var(--accent-ink)] hover:underline"
                            >
                              + Track
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: COMPETITOR BRAND SEARCHES */}
      {tab === "rivals" && (
        <div className="panel overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--hairline)] text-xs text-[var(--text-secondary)]">
            Local rival brand searches caught in Google Autocomplete — isolated
            automatically so they never pollute your page roadmap, while giving
            you direct visibility into which competitors locals search by name.
          </div>
          {rivalKeywords.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--text-tertiary)]">
              No competitor brand searches detected in this session.
            </div>
          ) : (
            <div className="divide-y divide-[var(--hairline)]">
              {rivalKeywords.map((rk) => (
                <div
                  key={rk.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div>
                    <div className="font-medium">{rk.term}</div>
                    <div className="text-xs text-[var(--text-tertiary)] tabular-nums">
                      Demand Signal: {rk.demandScore}/100
                      {rk.bestAutocompletePos
                        ? ` · Google Suggest #${rk.bestAutocompletePos}`
                        : ""}
                    </div>
                  </div>
                  {targetBusinessId && (
                    <button
                      type="button"
                      disabled={trackingRival === rk.term}
                      onClick={() => handleTrackRivalFromBrand(rk.term)}
                      className="btn-secondary !py-1.5 !px-2.5 !text-xs shrink-0"
                    >
                      {trackingRival === rk.term ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      Track as Competitor
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <PageBlueprintDrawer
        cluster={activeCluster}
        onClose={() => setActiveClusterId(null)}
        onUpdateStatus={handleUpdateClusterStatus}
      />
    </div>
  );
}
