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
    return "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)] font-bold";
  }
  if (score >= 45) {
    return "bg-[var(--info-soft)] text-[var(--info)] border-[var(--info)] font-semibold";
  }
  return "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline)]";
}

function difficultyTone(score: number): string {
  if (score <= 38) return "text-[var(--success)]";
  if (score <= 62) return "text-[var(--warning)]";
  return "text-[var(--danger)]";
}

function gapLabel(status: ResearchClusterRecord["gapStatus"], rank: number | null) {
  if (status === "content_gap") {
    return {
      text: "CONTENT GAP",
      cls: "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)]",
    };
  }
  if (status === "page_2_plus") {
    return {
      text: rank ? `RANKS #${rank} (PAGE 2+)` : "PAGE 2+",
      cls: "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)]",
    };
  }
  if (status === "top_10") {
    return {
      text: rank ? `RANKS #${rank}` : "TOP 10",
      cls: "bg-[var(--info-soft)] text-[var(--info)] border-[var(--info)]",
    };
  }
  if (status === "top_3") {
    return {
      text: rank ? `TOP 3 (#${rank})` : "TOP 3",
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
        text: "Create or select a tracked business first before sending keywords to the rank tracker.",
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
    <div className="space-y-7">
      {/* Header */}
      <div className="space-y-4 pb-6 border-b-2 border-[var(--rule-hard)]">
        <Link
          href="/research"
          className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All Research Sessions
        </Link>

        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div>
            <div className="spec-label flex items-center gap-2 mb-1.5">
              <span className="signal-square" />
              <span>PAGE OPPORTUNITY DOSSIER</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.06]">
              {session.title}
            </h1>
            <div className="font-mono text-xs text-[var(--text-secondary)] mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{session.location}</span>
              <span>/</span>
              <span>
                {session.volumeSource === "dataforseo"
                  ? "DATAFORSEO VOLUMES"
                  : "GOOGLE DEMAND SIGNAL"}
              </span>
              <span>/</span>
              <span className="tabular-nums">
                COST ${session.estimatedCostUsd.toFixed(4)}
              </span>
              {detail.business && (
                <>
                  <span>/</span>
                  <Link
                    href={`/businesses/${detail.business.id}`}
                    className="text-[var(--accent-ink)] underline font-semibold"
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
                className="input-field !w-auto !py-2 !text-xs"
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
              className="btn-signal"
            >
              {sendingId === "all-primary" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              Track Primary Keywords
            </button>
            <a
              href={`/api/research/${session.id}/export.csv`}
              className="btn-secondary"
            >
              <Download className="w-4 h-4" />
              CSV
            </a>
          </div>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 text-sm border-2 flex items-center justify-between gap-3 ${
            banner.type === "ok"
              ? "bg-[var(--success-soft)] border-[var(--success)] text-[var(--success)]"
              : "bg-[var(--danger-soft)] border-[var(--danger)] text-[var(--danger)]"
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Hard Swiss KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 border-2 border-[var(--rule-hard)] bg-[var(--surface-1)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)]">
        <div className="p-5">
          <div className="spec-label">01 / Pages</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {clusters.length}
          </div>
        </div>
        <div className="p-5 relative">
          <div className="corner-index" />
          <div className="spec-label">02 / Content Gaps</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight text-[var(--success)]">
            {detail.business ? contentGapCount : "--"}
          </div>
        </div>
        <div className="p-5">
          <div className="spec-label">03 / Non-Branded</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {keywords.length}
          </div>
        </div>
        <div className="p-5">
          <div className="spec-label">04 / Rival Brands</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight text-[var(--warning)]">
            {rivalKeywords.length}
          </div>
        </div>
        <div className="p-5 col-span-2 lg:col-span-1 bg-[var(--surface-2)]">
          <div className="spec-label">05 / Published</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {builtCount} / {clusters.length}
          </div>
        </div>
      </div>

      {/* Brutalist Tabs */}
      <div className="flex flex-wrap items-center border-b-2 border-[var(--rule-hard)]">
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
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as "pages" | "keywords" | "rivals")}
              className={`px-4 py-2.5 font-mono text-xs uppercase tracking-[0.07em] inline-flex items-center gap-2 border-t border-r border-l -ml-px transition-colors ${
                active
                  ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] border-[var(--rule-hard)] font-semibold"
                  : "bg-[var(--surface-1)] text-[var(--text-secondary)] border-[var(--hairline)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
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
          <div className="flex flex-wrap items-center gap-1.5">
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
                className={`px-3.5 py-1.5 font-mono text-xs uppercase tracking-wider border ${
                  statusFilter === key
                    ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] border-[var(--rule-hard)] font-semibold"
                    : "bg-[var(--surface-1)] text-[var(--text-secondary)] border-[var(--hairline-strong)] hover:bg-[var(--surface-2)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4">
            {visibleClusters.map((cluster, idx) => {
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
              const isPriority = idx < 3 && cluster.opportunityScore >= 70;

              return (
                <div
                  key={cluster.id}
                  className={`${isPriority ? "panel-hard" : "panel"} p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-5`}
                >
                  {isPriority && <div className="corner-index" />}
                  <div className="min-w-0 space-y-3 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xs text-[var(--accent-ink)] font-semibold tabular-nums">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <span
                        className={`px-2 py-0.5 font-mono text-xs uppercase tabular-nums border ${scoreTone(cluster.opportunityScore)}`}
                      >
                        OPP {cluster.opportunityScore}
                      </span>
                      <h3 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                        {cluster.title}
                      </h3>
                      <span className="font-mono text-xs text-[var(--text-secondary)] bg-[var(--surface-2)] border border-[var(--hairline)] px-2 py-0.5">
                        {cluster.slug}
                      </span>
                      {gap && (
                        <span
                          className={`px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider border ${gap.cls}`}
                        >
                          {gap.text}
                        </span>
                      )}
                    </div>

                    <div className="font-mono text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                      <span>
                        PRIMARY:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {cluster.primaryKeyword}
                        </strong>
                      </span>
                      <span>
                        {cluster.totalMonthlyVolume !== null
                          ? `VOLUME ${cluster.totalMonthlyVolume.toLocaleString()}/MO`
                          : `DEMAND ${cluster.demandScore}/100`}
                      </span>
                      <span>
                        DIFFICULTY{" "}
                        <strong className={difficultyTone(cluster.difficultyScore)}>
                          {cluster.difficultyScore}/100
                        </strong>
                      </span>
                      <span className="uppercase">
                        {cluster.intent.replace("_", " ")}
                      </span>
                    </div>

                    {cluster.weakSerpSignals.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {cluster.weakSerpSignals.map((sig) => (
                          <span
                            key={sig}
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 font-mono text-[11px] bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)]"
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
                          className={`px-2 py-0.5 font-mono text-[11px] border ${
                            kw.trackedKeywordId
                              ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] border-[var(--rule-hard)]"
                              : "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--hairline)]"
                          }`}
                        >
                          {kw.term}
                        </span>
                      ))}
                      {clusterKws.length > 8 && (
                        <span className="font-mono text-[11px] text-[var(--text-tertiary)] self-center">
                          +{clusterKws.length - 8} MORE
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-row lg:flex-col items-center lg:items-end gap-2.5 shrink-0">
                    <select
                      value={cluster.buildStatus}
                      onChange={(e) =>
                        handleUpdateClusterStatus(cluster.id, {
                          buildStatus: e.target.value as BuildStatus,
                        })
                      }
                      className="input-field !w-40 !py-1.5 !text-xs capitalize"
                    >
                      <option value="planned">Planned</option>
                      <option value="in_progress">In Progress</option>
                      <option value="published">Published</option>
                    </select>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveClusterId(cluster.id)}
                        className="btn-primary !py-1.5 !px-3.5 !text-xs"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Blueprint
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
                        className="btn-secondary !py-1.5 !px-3 !text-xs"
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
              <Search className="w-4 h-4 text-[var(--text-tertiary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={kwSearch}
                onChange={(e) => setKwSearch(e.target.value)}
                placeholder="Filter discovered keywords..."
                className="input-field !pl-10"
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
                className="btn-signal"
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
                  <tr className="border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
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
                    <th className="py-3 px-3 font-medium">Keyword</th>
                    <th className="py-3 px-3 font-medium">Assigned Page</th>
                    <th className="py-3 px-3 font-medium text-center">Intent</th>
                    <th className="py-3 px-3 font-medium text-right">
                      {session.volumeSource === "dataforseo"
                        ? "Volume / Mo"
                        : "Demand Signal"}
                    </th>
                    <th className="py-3 px-3 font-medium text-right">Opp</th>
                    <th className="py-3 px-4 font-medium text-right">Tracker</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-sm">
                  {filteredKeywords.map((kw) => {
                    const cl = kw.clusterId ? clusterById.get(kw.clusterId) : null;
                    return (
                      <tr key={kw.id} className="hover:bg-[var(--surface-2)]">
                        <td className="py-3.5 px-4">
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
                        <td className="py-3.5 px-3">
                          <div className="font-semibold">{kw.term}</div>
                          <div className="font-mono text-[11px] uppercase text-[var(--text-tertiary)]">
                            {kw.source}
                            {kw.bestAutocompletePos
                              ? ` · SUGGEST #${kw.bestAutocompletePos}`
                              : ""}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-xs">
                          {cl ? (
                            <button
                              type="button"
                              onClick={() => setActiveClusterId(cl.id)}
                              className="text-[var(--text-primary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] text-left font-medium"
                            >
                              {cl.title}
                            </button>
                          ) : (
                            "--"
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-center">
                          <span className="px-2 py-0.5 bg-[var(--surface-2)] border border-[var(--hairline)] font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                            {kw.intent.replace("_", " ")}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs">
                          {kw.monthlyVolume !== null
                            ? `${kw.monthlyVolume.toLocaleString()}/mo`
                            : `${kw.demandScore}/100`}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-bold">
                          {kw.opportunityScore}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs">
                          {kw.trackedKeywordId ? (
                            <span className="inline-flex items-center gap-1 text-[var(--success)] uppercase">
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
                              className="text-[var(--accent-ink)] uppercase font-semibold hover:underline"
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
          <div className="px-5 py-3.5 border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] text-xs text-[var(--text-secondary)]">
            Local rival brand searches detected in Google Autocomplete —
            isolated automatically from your page roadmap so you never build
            pages around competitor names.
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
                    <div className="font-semibold">{rk.term}</div>
                    <div className="font-mono text-[11px] uppercase text-[var(--text-tertiary)] tabular-nums mt-0.5">
                      DEMAND SIGNAL {rk.demandScore}/100
                      {rk.bestAutocompletePos
                        ? ` · SUGGEST #${rk.bestAutocompletePos}`
                        : ""}
                    </div>
                  </div>
                  {targetBusinessId && (
                    <button
                      type="button"
                      disabled={trackingRival === rk.term}
                      onClick={() => handleTrackRivalFromBrand(rk.term)}
                      className="btn-secondary !py-1.5 !px-3 !text-xs shrink-0"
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
