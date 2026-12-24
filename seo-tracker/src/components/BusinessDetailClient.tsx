"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  History,
  Link2,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import type {
  CompetitorMatrix,
  KeywordCheckLogEntry,
  KeywordRankingView,
  TrendPoint,
} from "@/lib/tracker/analytics";
import type {
  BusinessRecord,
  CheckRunErrorRecord,
  CheckRunRecord,
  ScheduleCadence,
  ShareLinkRecord,
} from "@/lib/tracker/store";
import { DeltaBadge, RankBadge, RankSparkline } from "./RankBadge";
import { SerpInspectorDrawer } from "./SerpInspectorDrawer";
import { TrendChart } from "./TrendChart";

type RunWithErrors = CheckRunRecord & { errors: CheckRunErrorRecord[] };

interface BusinessDetailClientProps {
  initialBusiness: BusinessRecord;
  initialKeywords: KeywordRankingView[];
  initialTrend: TrendPoint[];
  initialCompetitorMatrix: CompetitorMatrix;
  initialRuns: RunWithErrors[];
  initialShares: ShareLinkRecord[];
  activeProvider: "dataforseo" | "serper" | "demo";
}

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function BusinessDetailClient({
  initialBusiness,
  initialKeywords,
  initialTrend,
  initialCompetitorMatrix,
  initialRuns,
  initialShares,
  activeProvider,
}: BusinessDetailClientProps) {
  const router = useRouter();
  const [business, setBusiness] = useState(initialBusiness);
  const [keywords, setKeywords] = useState(initialKeywords);
  const [trend, setTrend] = useState(initialTrend);
  const [compMatrix, setCompMatrix] = useState(initialCompetitorMatrix);
  const [runs, setRuns] = useState(initialRuns);
  const [shares, setShares] = useState(initialShares);

  const [activeTab, setActiveTab] = useState<
    "keywords" | "trends" | "competitors" | "runs"
  >("keywords");
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    null,
  );

  const [searchFilter, setSearchFilter] = useState("");
  const [bucketFilter, setBucketFilter] = useState<
    "all" | "top3" | "top10" | "unranked"
  >("all");
  const [deviceFilter, setDeviceFilter] = useState<"all" | "desktop" | "mobile">(
    "all",
  );

  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingKwId, setCheckingKwId] = useState<number | null>(null);
  const [retryingRunId, setRetryingRunId] = useState<number | null>(null);

  const [inspector, setInspector] = useState<{
    open: boolean;
    keywordId: number | null;
    keywordTerm: string;
    snapshotId: number | null;
  }>({ open: false, keywordId: null, keywordTerm: "", snapshotId: null });

  const [trendMode, setTrendMode] = useState<"ranks" | "visibility">("ranks");
  const [trendKwId, setTrendKwId] = useState<string>("all");
  const [singleKwTrend, setSingleKwTrend] = useState<TrendPoint[] | null>(null);
  const [singleKwLog, setSingleKwLog] = useState<KeywordCheckLogEntry[]>([]);
  const [loadingKwTrend, setLoadingKwTrend] = useState(false);

  const [compView, setCompView] = useState<"both" | "organic" | "maps">("both");
  const [compName, setCompName] = useState("");
  const [compDomain, setCompDomain] = useState("");
  const [addingComp, setAddingComp] = useState(false);

  const [cadence, setCadence] = useState<ScheduleCadence>(
    initialBusiness.scheduleCadence,
  );
  const [dayOfWeek, setDayOfWeek] = useState(initialBusiness.scheduleDayOfWeek);
  const [hourUtc, setHourUtc] = useState(initialBusiness.scheduleHour);
  const [savingSchedule, setSavingSchedule] = useState(false);

  const [showAddKeywords, setShowAddKeywords] = useState(false);
  const [newTermsText, setNewTermsText] = useState("");
  const [newKwLocation, setNewKwLocation] = useState(
    initialBusiness.defaultLocation,
  );
  const [newKwDevice, setNewKwDevice] = useState<"desktop" | "mobile">("desktop");
  const [newKwTags, setNewKwTags] = useState("");
  const [addingKeywords, setAddingKeywords] = useState(false);

  const [showEditBiz, setShowEditBiz] = useState(false);
  const [editName, setEditName] = useState(initialBusiness.name);
  const [editDomain, setEditDomain] = useState(initialBusiness.domain);
  const [editGbp, setEditGbp] = useState(initialBusiness.gbpName || "");
  const [editPlaceId, setEditPlaceId] = useState(initialBusiness.placeId || "");
  const [editLocation, setEditLocation] = useState(
    initialBusiness.defaultLocation,
  );
  const [editCountry, setEditCountry] = useState(initialBusiness.countryCode);
  const [editNotes, setEditNotes] = useState(initialBusiness.notes || "");
  const [savingBiz, setSavingBiz] = useState(false);

  const [showShareModal, setShowShareModal] = useState(false);
  const [shareLabel, setShareLabel] = useState(
    `${initialBusiness.name} — Search Authority Report`,
  );
  const [shareIncludeComps, setShareIncludeComps] = useState(true);
  const [shareExpiryDays, setShareExpiryDays] = useState("30");
  const [creatingShare, setCreatingShare] = useState(false);
  const [copiedShareId, setCopiedShareId] = useState<number | null>(null);

  async function refreshAll() {
    const res = await fetch(`/api/businesses/${business.id}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    setBusiness(data.business);
    setKeywords(data.keywords);
    setTrend(data.trend);
    setCompMatrix(data.competitorMatrix);
    setRuns(data.runs);
    setShares(data.shareLinks);
    if (trendKwId !== "all") {
      void handleTrendKeywordChange(trendKwId);
    }
    router.refresh();
  }

  async function handleRunCheck(opts?: {
    keywordIds?: number[];
    retryRunId?: number;
  }) {
    if (opts?.keywordIds?.length === 1) setCheckingKwId(opts.keywordIds[0]);
    else if (opts?.retryRunId) setRetryingRunId(opts.retryRunId);
    else setCheckingAll(true);

    setBanner(null);
    try {
      const res = await fetch(`/api/businesses/${business.id}/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(opts ?? {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Rank check failed.");
      await refreshAll();
      setBanner({
        type: data.run.status === "failed" ? "err" : "ok",
        text: `Check finished (${data.run.status}): ${data.run.completedKeywords}/${data.run.totalKeywords} keywords audited ($${data.run.estimatedCostUsd.toFixed(4)}).`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Rank check failed.",
      });
    } finally {
      setCheckingAll(false);
      setCheckingKwId(null);
      setRetryingRunId(null);
    }
  }

  async function handleAddKeywords(e: React.FormEvent) {
    e.preventDefault();
    setAddingKeywords(true);
    setBanner(null);
    try {
      const terms = newTermsText
        .split(/[,\r\n]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const tags = newKwTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const res = await fetch(`/api/businesses/${business.id}/keywords`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terms,
          location: newKwLocation,
          device: newKwDevice,
          tags,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add keywords.");
      setShowAddKeywords(false);
      setNewTermsText("");
      setNewKwTags("");
      await refreshAll();
      setBanner({
        type: "ok",
        text: `Added ${data.added.length} keyword(s)${data.skipped ? ` (${data.skipped} duplicate skipped)` : ""}.`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to add keywords.",
      });
    } finally {
      setAddingKeywords(false);
    }
  }

  async function handleDeleteKeyword(kwId: number) {
    const res = await fetch(
      `/api/businesses/${business.id}/keywords/${kwId}`,
      { method: "DELETE" },
    );
    if (res.ok) {
      await refreshAll();
    }
  }

  async function handleAddCompetitor(input: {
    name: string;
    domain?: string | null;
    placeId?: string | null;
  }) {
    setAddingComp(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/businesses/${business.id}/competitors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add competitor.");
      setCompName("");
      setCompDomain("");
      await refreshAll();
      setBanner({
        type: "ok",
        text: `Tracking competitor "${data.competitor.name}" (backfilled ${data.backfilledSnapshots} historical snapshot(s) at $0 cost).`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to add competitor.",
      });
    } finally {
      setAddingComp(false);
    }
  }

  async function handleDeleteCompetitor(compId: number) {
    const res = await fetch(
      `/api/businesses/${business.id}/competitors/${compId}`,
      { method: "DELETE" },
    );
    if (res.ok) await refreshAll();
  }

  async function handleTrendKeywordChange(val: string) {
    setTrendKwId(val);
    if (val === "all") {
      setSingleKwTrend(null);
      setSingleKwLog([]);
      return;
    }
    setLoadingKwTrend(true);
    try {
      const res = await fetch(
        `/api/businesses/${business.id}/history?keywordId=${val}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const data = await res.json();
        setSingleKwTrend(data.series ?? []);
        setSingleKwLog(data.log ?? []);
      }
    } finally {
      setLoadingKwTrend(false);
    }
  }

  function openKeywordHistory(keywordId: number) {
    setActiveTab("trends");
    void handleTrendKeywordChange(String(keywordId));
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    setSavingSchedule(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/businesses/${business.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduleCadence: cadence,
          scheduleDayOfWeek: dayOfWeek,
          scheduleHour: hourUtc,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update schedule.");
      await refreshAll();
      setBanner({ type: "ok", text: "Schedule updated." });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save schedule.",
      });
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleSaveBusinessEdit(e: React.FormEvent) {
    e.preventDefault();
    setSavingBiz(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/businesses/${business.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName,
          domain: editDomain,
          gbpName: editGbp.trim() || null,
          placeId: editPlaceId.trim() || null,
          defaultLocation: editLocation,
          countryCode: editCountry,
          notes: editNotes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update business.");
      setShowEditBiz(false);
      await refreshAll();
      setBanner({ type: "ok", text: "Business details updated." });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to update business.",
      });
    } finally {
      setSavingBiz(false);
    }
  }

  async function handleDeleteBusiness() {
    if (
      !window.confirm(
        `Delete "${business.name}" and all its keywords, snapshots, and rank history?`,
      )
    ) {
      return;
    }
    const res = await fetch(`/api/businesses/${business.id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      router.push("/");
      router.refresh();
    }
  }

  async function handleCreateShare(e: React.FormEvent) {
    e.preventDefault();
    setCreatingShare(true);
    try {
      const expiresInDays = shareExpiryDays ? Number(shareExpiryDays) : null;
      const res = await fetch(`/api/businesses/${business.id}/shares`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: shareLabel,
          includeCompetitors: shareIncludeComps,
          expiresInDays,
        }),
      });
      if (res.ok) {
        await refreshAll();
      }
    } finally {
      setCreatingShare(false);
    }
  }

  async function handleRevokeShare(shareId: number) {
    const res = await fetch(
      `/api/businesses/${business.id}/shares/${shareId}`,
      { method: "DELETE" },
    );
    if (res.ok) await refreshAll();
  }

  function copyShareUrl(share: ShareLinkRecord) {
    const url = `${window.location.origin}/r/${share.token}`;
    void navigator.clipboard.writeText(url);
    setCopiedShareId(share.id);
    setTimeout(() => setCopiedShareId(null), 2000);
  }

  const activeKws = keywords.filter((k) => k.isActive);
  const orgRanks = activeKws
    .map((k) => k.organicRank)
    .filter((v): v is number => v !== null);
  const mapRanks = activeKws
    .map((k) => k.mapsRank)
    .filter((v): v is number => v !== null);
  const avgOrg =
    orgRanks.length > 0
      ? (orgRanks.reduce((a, b) => a + b, 0) / orgRanks.length).toFixed(1)
      : "--";
  const avgMaps =
    mapRanks.length > 0
      ? (mapRanks.reduce((a, b) => a + b, 0) / mapRanks.length).toFixed(1)
      : "--";
  const top3Pack = activeKws.filter(
    (k) => k.localPackRank !== null && k.localPackRank <= 3,
  ).length;
  const top10Org = orgRanks.filter((r) => r <= 10).length;

  const filteredKeywords = keywords.filter((kw) => {
    if (
      searchFilter.trim() &&
      !kw.term.toLowerCase().includes(searchFilter.trim().toLowerCase()) &&
      !kw.location.toLowerCase().includes(searchFilter.trim().toLowerCase())
    ) {
      return false;
    }
    if (deviceFilter !== "all" && kw.device !== deviceFilter) return false;
    if (bucketFilter === "top3") {
      return (
        (kw.organicRank !== null && kw.organicRank <= 3) ||
        (kw.localPackRank !== null && kw.localPackRank <= 3) ||
        (kw.mapsRank !== null && kw.mapsRank <= 3)
      );
    }
    if (bucketFilter === "top10") {
      return (
        (kw.organicRank !== null && kw.organicRank <= 10) ||
        (kw.mapsRank !== null && kw.mapsRank <= 10)
      );
    }
    if (bucketFilter === "unranked") {
      return kw.organicRank === null && kw.mapsRank === null;
    }
    return true;
  });

  const activeShares = shares.filter((s) => !s.revokedAt);

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="space-y-4 pb-6 border-b-2 border-[var(--rule-hard)]">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All Entities
        </Link>

        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.06]">
                {business.name}
              </h1>
              <span className="px-2 py-0.5 border border-[var(--hairline-strong)] bg-[var(--surface-2)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-primary)]">
                {business.scheduleCadence}
              </span>
            </div>
            <div className="font-mono text-xs text-[var(--text-secondary)] mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{business.domain}</span>
              <span>/</span>
              <span>{business.defaultLocation}</span>
              <span>({business.countryCode})</span>
              {business.gbpName && business.gbpName !== business.name && (
                <>
                  <span>/</span>
                  <span>GBP: {business.gbpName}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checkingAll || activeKws.length === 0}
              onClick={() => handleRunCheck()}
              className="btn-signal"
            >
              {checkingAll ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {checkingAll ? "Auditing SERPs..." : "Run Check"}
            </button>
            <button
              type="button"
              onClick={() => setShowAddKeywords(true)}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" />
              Add Keywords
            </button>
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="btn-secondary"
            >
              <Share2 className="w-4 h-4" />
              Share Report
            </button>
            <a
              href={`/api/businesses/${business.id}/export.csv`}
              className="btn-secondary"
            >
              <Download className="w-4 h-4" />
              CSV
            </a>
            <button
              type="button"
              onClick={() => setShowEditBiz(true)}
              className="btn-secondary btn-icon"
              title="Edit business"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleDeleteBusiness}
              className="btn-danger btn-icon"
              title="Delete business"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 border-2 border-[var(--warning)] bg-[var(--warning-soft)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[var(--warning)]">
          <span>
            <strong>DEMO MODE ACTIVE — SIMULATED RANKINGS ONLY.</strong> Add
            Serper.dev or DataForSEO credentials in{" "}
            <code className="font-mono">seo-tracker/.env.local</code> for live
            Google data.
          </span>
          <Link
            href="/settings"
            className="font-mono uppercase tracking-wider underline font-semibold shrink-0"
          >
            Configure Source
          </Link>
        </div>
      )}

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
      <div className="grid grid-cols-2 lg:grid-cols-4 border-2 border-[var(--rule-hard)] bg-[var(--surface-1)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)]">
        <div className="p-5">
          <div className="spec-label">01 / Avg Organic</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {avgOrg === "--" ? "--" : `#${avgOrg}`}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1 tabular-nums">
            {top10Org} OF {activeKws.length} IN TOP 10
          </div>
        </div>

        <div className="p-5">
          <div className="spec-label">02 / Avg Google Maps</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {avgMaps === "--" ? "--" : `#${avgMaps}`}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1 tabular-nums">
            {mapRanks.length} RANKED IN TOP 20
          </div>
        </div>

        <div className="p-5 relative">
          <div className="corner-index" />
          <div className="spec-label">03 / Local 3-Pack</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight text-[var(--success)]">
            {top3Pack}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1 tabular-nums">
            OF {activeKws.length} KEYWORDS
          </div>
        </div>

        <div className="p-5 bg-[var(--surface-2)]">
          <div className="spec-label">04 / Tracked Rivals</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {compMatrix.competitors.length}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1">
            SHARED SNAPSHOTS ($0 EXTRA)
          </div>
        </div>
      </div>

      {/* Brutalist Tab Bar */}
      <div className="flex flex-wrap items-center border-b-2 border-[var(--rule-hard)]">
        {[
          { id: "keywords", label: `Keywords (${keywords.length})`, icon: Search },
          { id: "trends", label: "History & Trends", icon: TrendingUp },
          {
            id: "competitors",
            label: `Competitors (${compMatrix.competitors.length})`,
            icon: Users,
          },
          { id: "runs", label: `Runs & Schedule (${runs.length})`, icon: History },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() =>
                setActiveTab(
                  t.id as "keywords" | "trends" | "competitors" | "runs",
                )
              }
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

      {/* TAB 1: KEYWORDS */}
      {activeTab === "keywords" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[var(--text-tertiary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter keywords or locations..."
                className="input-field !pl-10"
              />
            </div>
            <select
              value={bucketFilter}
              onChange={(e) =>
                setBucketFilter(
                  e.target.value as "all" | "top3" | "top10" | "unranked",
                )
              }
              className="input-field sm:w-52"
            >
              <option value="all">All rank tiers</option>
              <option value="top3">Top 3 (Organic or Maps)</option>
              <option value="top10">Top 10</option>
              <option value="unranked">Not ranked</option>
            </select>
            <select
              value={deviceFilter}
              onChange={(e) =>
                setDeviceFilter(e.target.value as "all" | "desktop" | "mobile")
              }
              className="input-field sm:w-40"
            >
              <option value="all">All devices</option>
              <option value="desktop">Desktop</option>
              <option value="mobile">Mobile</option>
            </select>
          </div>

          {filteredKeywords.length === 0 ? (
            <div className="panel p-8 text-center text-sm text-[var(--text-secondary)] space-y-3">
              <div>
                {keywords.length === 0
                  ? "No keywords added for this business yet."
                  : "No keywords match your current filter."}
              </div>
              {keywords.length === 0 && (
                <button
                  type="button"
                  onClick={() => setShowAddKeywords(true)}
                  className="btn-signal"
                >
                  <Plus className="w-4 h-4" />
                  Add Keywords
                </button>
              )}
            </div>
          ) : (
            <div className="panel overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                      <th className="py-3 px-5 font-medium">Keyword</th>
                      <th className="py-3 px-3 font-medium text-center">Organic</th>
                      <th className="py-3 px-3 font-medium text-center">Local 3-Pack</th>
                      <th className="py-3 px-3 font-medium text-center">Google Maps</th>
                      <th className="py-3 px-3 font-medium text-center">Progress</th>
                      <th className="py-3 px-3 font-medium">Ranking URL</th>
                      <th className="py-3 px-3 font-medium">Audited</th>
                      <th className="py-3 px-5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--hairline)] text-sm">
                    {filteredKeywords.map((kw) => {
                      const snapId = kw.organicSnapshotId || kw.mapsSnapshotId;
                      const isRefreshing = checkingKwId === kw.keywordId;
                      return (
                        <tr
                          key={kw.keywordId}
                          className="hover:bg-[var(--surface-2)] transition-colors"
                        >
                          <td className="py-4 px-5">
                            <button
                              type="button"
                              onClick={() => openKeywordHistory(kw.keywordId)}
                              className="text-left group cursor-pointer"
                              title="View keyword ranking history"
                            >
                              <div className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-ink)]">
                                {kw.term}
                              </div>
                              <div className="font-mono text-[11px] text-[var(--text-tertiary)] flex flex-wrap items-center gap-1.5 mt-0.5 uppercase">
                                <span>{kw.location}</span>
                                <span>/</span>
                                <span>{kw.device}</span>
                                {kw.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-1.5 py-0.2 bg-[var(--surface-2)] border border-[var(--hairline)] text-[10px]"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            </button>
                          </td>
                          <td className="py-4 px-3 text-center">
                            <div className="inline-flex flex-col items-center gap-1">
                              <RankBadge
                                rank={kw.organicRank}
                                checked={kw.organicChecked}
                                size="sm"
                              />
                              <DeltaBadge
                                delta={kw.organicDelta}
                                current={kw.organicRank}
                                previous={kw.previousOrganicRank}
                                hasPreviousCheck={kw.hasPreviousOrganicCheck}
                              />
                            </div>
                          </td>
                          <td className="py-4 px-3 text-center">
                            <RankBadge
                              rank={kw.localPackRank}
                              checked={kw.organicChecked}
                              emptyLabel="NONE"
                              size="sm"
                            />
                          </td>
                          <td className="py-4 px-3 text-center">
                            <div className="inline-flex flex-col items-center gap-1">
                              <RankBadge
                                rank={kw.mapsRank}
                                checked={kw.mapsChecked}
                                size="sm"
                              />
                              <DeltaBadge
                                delta={kw.mapsDelta}
                                current={kw.mapsRank}
                                previous={kw.previousMapsRank}
                                hasPreviousCheck={kw.hasPreviousMapsCheck}
                              />
                            </div>
                          </td>
                          <td className="py-4 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => openKeywordHistory(kw.keywordId)}
                              className="inline-flex flex-col items-center gap-1 group cursor-pointer"
                              title="Inspect full rank history for this keyword"
                            >
                              <RankSparkline
                                organic={kw.organicHistory}
                                maps={kw.mapsHistory}
                              />
                              <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--text-tertiary)] group-hover:text-[var(--accent-ink)] tabular-nums">
                                {kw.checkCount}{" "}
                                {kw.checkCount === 1 ? "CHECK" : "CHECKS"}
                                {kw.bestOrganicRank !== null
                                  ? ` / BEST #${kw.bestOrganicRank}`
                                  : kw.bestMapsRank !== null
                                    ? ` / MAPS #${kw.bestMapsRank}`
                                    : ""}
                              </span>
                            </button>
                          </td>
                          <td className="py-4 px-3 font-mono text-xs max-w-[220px]">
                            {kw.organicUrl ? (
                              <a
                                href={kw.organicUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[var(--text-primary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1 max-w-full"
                              >
                                <span className="truncate">{kw.organicUrl}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span className="text-[var(--text-tertiary)]">--</span>
                            )}
                          </td>
                          <td className="py-4 px-3 font-mono text-xs text-[var(--text-tertiary)] tabular-nums whitespace-nowrap">
                            {kw.lastCheckedAt
                              ? new Date(kw.lastCheckedAt).toLocaleDateString()
                              : "PENDING"}
                          </td>
                          <td className="py-4 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openKeywordHistory(kw.keywordId)}
                                className="btn-secondary !py-1.5 !px-3 !text-xs"
                                title="View ranking history over time"
                              >
                                <TrendingUp className="w-3.5 h-3.5" />
                                History
                              </button>
                              {snapId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInspector({
                                      open: true,
                                      keywordId: kw.keywordId,
                                      keywordTerm: kw.term,
                                      snapshotId: snapId,
                                    })
                                  }
                                  className="btn-secondary !py-1.5 !px-3 !text-xs"
                                  title="Inspect SERP snapshot"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  SERP
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isRefreshing}
                                onClick={() =>
                                  handleRunCheck({ keywordIds: [kw.keywordId] })
                                }
                                className="btn-secondary btn-icon"
                                title="Re-check this keyword"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteKeyword(kw.keywordId)}
                                className="btn-secondary btn-icon hover:!border-[var(--danger)] hover:!text-[var(--danger)]"
                                title="Delete keyword"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TRENDS */}
      {activeTab === "trends" && (() => {
        const selectedKw =
          trendKwId === "all"
            ? null
            : keywords.find((k) => String(k.keywordId) === trendKwId) ?? null;

        return (
          <div className="space-y-5">
            {/* 01 / PER-KEYWORD PROGRESS SCOREBOARD */}
            <div className="panel overflow-hidden">
              <div className="px-5 py-4 border-b border-[var(--hairline)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="spec-label">01 / KEYWORD PROGRESS SCOREBOARD</div>
                  <h2 className="text-base font-semibold tracking-tight mt-0.5">
                    Click any keyword to inspect its chart &amp; check-by-check log
                  </h2>
                </div>
                <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-0.5 bg-[var(--text-primary)]" />
                    Organic
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-2.5 h-0.5 bg-[var(--accent)]" />
                    Google Maps
                  </span>
                  {trendKwId !== "all" && (
                    <button
                      type="button"
                      onClick={() => void handleTrendKeywordChange("all")}
                      className="btn-secondary !py-1 !px-2.5 !text-[10px]"
                    >
                      Show All Avg
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                      <th className="py-3 px-5 font-medium">Keyword</th>
                      <th className="py-3 px-3 font-medium text-center">Checks</th>
                      <th className="py-3 px-3 font-medium text-center">First Check</th>
                      <th className="py-3 px-3 font-medium text-center">Current</th>
                      <th className="py-3 px-3 font-medium text-center">Best Ever</th>
                      <th className="py-3 px-3 font-medium text-center">Last Change</th>
                      <th className="py-3 px-5 font-medium text-right">Trajectory</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--hairline)] text-sm">
                    {keywords.map((kw) => {
                      const isSelected = String(kw.keywordId) === trendKwId;
                      return (
                        <tr
                          key={kw.keywordId}
                          onClick={() =>
                            void handleTrendKeywordChange(String(kw.keywordId))
                          }
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? "bg-[var(--accent-soft)] border-l-[3px] border-l-[var(--accent)]"
                              : "hover:bg-[var(--surface-2)]"
                          }`}
                        >
                          <td className="py-3.5 px-5">
                            <div className="font-semibold text-[var(--text-primary)]">
                              {kw.term}
                            </div>
                            <div className="font-mono text-[10px] uppercase text-[var(--text-tertiary)] mt-0.5">
                              {kw.location} / {kw.device}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                            {kw.checkCount}
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                              <span>
                                ORG{" "}
                                {kw.firstOrganicRank !== null
                                  ? `#${kw.firstOrganicRank}`
                                  : "--"}
                              </span>
                              <span className="text-[var(--hairline-strong)]">/</span>
                              <span>
                                MAPS{" "}
                                {kw.firstMapsRank !== null
                                  ? `#${kw.firstMapsRank}`
                                  : "--"}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <RankBadge
                                rank={kw.organicRank}
                                checked={kw.organicChecked}
                                emptyLabel="ORG --"
                                size="sm"
                              />
                              <RankBadge
                                rank={kw.mapsRank}
                                checked={kw.mapsChecked}
                                emptyLabel="MAP --"
                                size="sm"
                              />
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-mono text-[11px] tabular-nums">
                            <span className="text-[var(--text-primary)] font-semibold">
                              ORG{" "}
                              {kw.bestOrganicRank !== null
                                ? `#${kw.bestOrganicRank}`
                                : "--"}
                            </span>
                            <span className="mx-1.5 text-[var(--hairline-strong)]">
                              /
                            </span>
                            <span className="text-[var(--accent-ink)] font-semibold">
                              MAPS{" "}
                              {kw.bestMapsRank !== null
                                ? `#${kw.bestMapsRank}`
                                : "--"}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <div className="inline-flex flex-col items-center gap-0.5">
                              <div className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-tertiary)]">
                                <span>ORG</span>
                                <DeltaBadge
                                  delta={kw.organicDelta}
                                  current={kw.organicRank}
                                  previous={kw.previousOrganicRank}
                                  hasPreviousCheck={kw.hasPreviousOrganicCheck}
                                />
                              </div>
                              <div className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--text-tertiary)]">
                                <span>MAP</span>
                                <DeltaBadge
                                  delta={kw.mapsDelta}
                                  current={kw.mapsRank}
                                  previous={kw.previousMapsRank}
                                  hasPreviousCheck={kw.hasPreviousMapsCheck}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-5 text-right">
                            <div className="inline-flex items-center gap-2">
                              <RankSparkline
                                organic={kw.organicHistory}
                                maps={kw.mapsHistory}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 02 / TRAJECTORY CHART */}
            <div className="panel p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[var(--hairline)] pb-4">
                <div>
                  <div className="spec-label">02 / RANKING TRAJECTORY (#1 AT TOP)</div>
                  <h2 className="text-lg font-semibold tracking-tight mt-0.5">
                    {selectedKw
                      ? `${selectedKw.term} — Position Over Time`
                      : "All Keywords — Portfolio Average"}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={trendKwId}
                    onChange={(e) => handleTrendKeywordChange(e.target.value)}
                    className="input-field sm:w-64"
                  >
                    <option value="all">All keywords (portfolio average)</option>
                    {keywords.map((kw) => (
                      <option key={kw.keywordId} value={String(kw.keywordId)}>
                        {kw.term}
                      </option>
                    ))}
                  </select>
                  {trendKwId === "all" && (
                    <div className="inline-flex border border-[var(--hairline-strong)]">
                      <button
                        type="button"
                        onClick={() => setTrendMode("ranks")}
                        className={`px-3.5 py-2 font-mono text-xs uppercase ${
                          trendMode === "ranks"
                            ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                            : "bg-[var(--surface-1)] text-[var(--text-secondary)]"
                        }`}
                      >
                        Avg Ranks
                      </button>
                      <button
                        type="button"
                        onClick={() => setTrendMode("visibility")}
                        className={`px-3.5 py-2 font-mono text-xs uppercase border-l border-[var(--hairline-strong)] ${
                          trendMode === "visibility"
                            ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                            : "bg-[var(--surface-1)] text-[var(--text-secondary)]"
                        }`}
                      >
                        Top-3 / Top-10
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {selectedKw && (
                <div className="grid grid-cols-2 lg:grid-cols-4 border border-[var(--hairline)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)] bg-[var(--surface-2)]">
                  <div className="p-3.5">
                    <div className="spec-label">Current Organic</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <RankBadge
                        rank={selectedKw.organicRank}
                        checked={selectedKw.organicChecked}
                        size="sm"
                      />
                      <DeltaBadge
                        delta={selectedKw.organicDelta}
                        current={selectedKw.organicRank}
                        previous={selectedKw.previousOrganicRank}
                        hasPreviousCheck={selectedKw.hasPreviousOrganicCheck}
                      />
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="spec-label">Best Organic</div>
                    <div className="mt-1 font-display text-xl font-semibold tabular-nums">
                      {selectedKw.bestOrganicRank !== null
                        ? `#${selectedKw.bestOrganicRank}`
                        : "--"}
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="spec-label">Current Google Maps</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <RankBadge
                        rank={selectedKw.mapsRank}
                        checked={selectedKw.mapsChecked}
                        size="sm"
                      />
                      <DeltaBadge
                        delta={selectedKw.mapsDelta}
                        current={selectedKw.mapsRank}
                        previous={selectedKw.previousMapsRank}
                        hasPreviousCheck={selectedKw.hasPreviousMapsCheck}
                      />
                    </div>
                  </div>
                  <div className="p-3.5">
                    <div className="spec-label">Best Google Maps</div>
                    <div className="mt-1 font-display text-xl font-semibold tabular-nums text-[var(--accent-ink)]">
                      {selectedKw.bestMapsRank !== null
                        ? `#${selectedKw.bestMapsRank}`
                        : "--"}
                    </div>
                  </div>
                </div>
              )}

              {loadingKwTrend ? (
                <div className="h-[320px] flex items-center justify-center font-mono text-xs uppercase tracking-wider text-[var(--text-secondary)] gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading keyword history...
                </div>
              ) : (
                <TrendChart
                  data={trendKwId === "all" ? trend : singleKwTrend ?? []}
                  mode={trendKwId === "all" ? trendMode : "ranks"}
                  singleKeyword={trendKwId !== "all"}
                  height={340}
                />
              )}
            </div>

            {/* 03 / CHECK-BY-CHECK HISTORY LEDGER */}
            {selectedKw && (
              <div className="panel overflow-hidden">
                <div className="px-5 py-4 border-b border-[var(--hairline)] flex items-center justify-between gap-3">
                  <div>
                    <div className="spec-label">03 / CHECK-BY-CHECK LOG</div>
                    <h3 className="text-base font-semibold tracking-tight mt-0.5">
                      Every recorded audit for &ldquo;{selectedKw.term}&rdquo; ({singleKwLog.length})
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={checkingKwId === selectedKw.keywordId}
                    onClick={() =>
                      handleRunCheck({ keywordIds: [selectedKw.keywordId] })
                    }
                    className="btn-signal !py-1.5 !px-3.5 !text-xs"
                  >
                    {checkingKwId === selectedKw.keywordId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    Check Now
                  </button>
                </div>

                {singleKwLog.length === 0 ? (
                  <div className="p-8 text-center font-mono text-xs uppercase text-[var(--text-tertiary)]">
                    No checks logged yet for this keyword.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                          <th className="py-3 px-5 font-medium">Date &amp; Time</th>
                          <th className="py-3 px-3 font-medium text-center">Organic</th>
                          <th className="py-3 px-3 font-medium text-center">Local 3-Pack</th>
                          <th className="py-3 px-3 font-medium text-center">Google Maps</th>
                          <th className="py-3 px-3 font-medium">Ranking URL</th>
                          <th className="py-3 px-5 font-medium text-right">Snapshot</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--hairline)] text-sm">
                        {singleKwLog.map((entry) => {
                          const snapId =
                            entry.organicSnapshotId || entry.mapsSnapshotId;
                          return (
                            <tr
                              key={entry.id}
                              className="hover:bg-[var(--surface-2)] transition-colors"
                            >
                              <td className="py-3 px-5 font-mono text-xs tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                                {new Date(entry.checkedAt).toLocaleString()}
                              </td>
                              <td className="py-3 px-3 text-center">
                                <RankBadge
                                  rank={entry.organicRank}
                                  checked={entry.organicSnapshotId !== null}
                                  size="sm"
                                />
                              </td>
                              <td className="py-3 px-3 text-center">
                                <RankBadge
                                  rank={entry.localPackRank}
                                  checked={entry.organicSnapshotId !== null}
                                  emptyLabel="NONE"
                                  size="sm"
                                />
                              </td>
                              <td className="py-3 px-3 text-center">
                                <RankBadge
                                  rank={entry.mapsRank}
                                  checked={entry.mapsSnapshotId !== null}
                                  size="sm"
                                />
                              </td>
                              <td className="py-3 px-3 font-mono text-xs max-w-[260px]">
                                {entry.organicUrl ? (
                                  <a
                                    href={entry.organicUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[var(--text-primary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1 max-w-full"
                                  >
                                    <span className="truncate">
                                      {entry.organicUrl}
                                    </span>
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                  </a>
                                ) : (
                                  <span className="text-[var(--text-tertiary)]">--</span>
                                )}
                              </td>
                              <td className="py-3 px-5 text-right whitespace-nowrap">
                                {snapId ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspector({
                                        open: true,
                                        keywordId: selectedKw.keywordId,
                                        keywordTerm: selectedKw.term,
                                        snapshotId: snapId,
                                      })
                                    }
                                    className="btn-secondary !py-1.5 !px-3 !text-xs"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    SERP
                                  </button>
                                ) : (
                                  <span className="font-mono text-xs text-[var(--text-tertiary)]">
                                    --
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 3: COMPETITORS */}
      {activeTab === "competitors" && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddCompetitor({
                name: compName,
                domain: compDomain.trim() || null,
              });
            }}
            className="panel p-5 flex flex-col sm:flex-row items-end gap-3.5"
          >
            <div className="flex-1 w-full">
              <label className="block spec-label mb-1.5">
                Competitor Business Name *
              </label>
              <input
                required
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                placeholder="Bodega Cafe"
                className="input-field"
              />
            </div>
            <div className="flex-1 w-full">
              <label className="block spec-label mb-1.5">
                Competitor Domain (optional)
              </label>
              <input
                value={compDomain}
                onChange={(e) => setCompDomain(e.target.value)}
                placeholder="bodegacafe.ie"
                className="input-field"
              />
            </div>
            <button
              type="submit"
              disabled={addingComp}
              className="btn-primary shrink-0 w-full sm:w-auto"
            >
              {addingComp ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              Add &amp; Backfill
            </button>
          </form>

          <div className="flex items-center justify-between gap-3">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
              Retroactive backfill runs over stored SERP snapshots at $0 API cost.
            </div>
            <div className="inline-flex border border-[var(--hairline-strong)]">
              {(["both", "organic", "maps"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setCompView(mode)}
                  className={`px-3 py-1.5 font-mono text-[11px] uppercase border-l first:border-l-0 border-[var(--hairline-strong)] ${
                    compView === mode
                      ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                      : "bg-[var(--surface-1)] text-[var(--text-secondary)]"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                    <th className="py-3 px-5 font-medium">Keyword</th>
                    <th className="py-3 px-3 font-medium text-center text-[var(--text-primary)] bg-[var(--accent-soft)]">
                      {business.name} (Target)
                    </th>
                    {compMatrix.competitors.map((comp) => (
                      <th
                        key={comp.id}
                        className="py-3 px-3 font-medium text-center"
                      >
                        <div className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                          <span>{comp.name}</span>
                          <button
                            type="button"
                            onClick={() => handleDeleteCompetitor(comp.id)}
                            className="text-[var(--text-tertiary)] hover:text-[var(--danger)]"
                            title="Remove competitor"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {comp.domain && (
                          <div className="text-[10px] font-normal lowercase text-[var(--text-tertiary)]">
                            {comp.domain}
                          </div>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-sm">
                  {compMatrix.rows.map((row) => (
                    <tr key={row.keywordId}>
                      <td className="py-3.5 px-5">
                        <div className="font-medium">{row.term}</div>
                        <div className="font-mono text-[11px] text-[var(--text-tertiary)]">
                          {row.location}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-center bg-[var(--accent-soft)]/50">
                        <CompetitorCell cell={row.self} view={compView} />
                      </td>
                      {compMatrix.competitors.map((comp) => (
                        <td key={comp.id} className="py-3.5 px-3 text-center">
                          <CompetitorCell
                            cell={row.byCompetitor[comp.id]}
                            view={compView}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: RUNS & SCHEDULE */}
      {activeTab === "runs" && (
        <div className="space-y-5">
          <form onSubmit={handleSaveSchedule} className="panel p-5 space-y-4">
            <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider border-b border-[var(--hairline)] pb-3">
              <Clock className="w-4 h-4 text-[var(--accent)]" />
              Automated Rank Check Schedule
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block spec-label mb-1.5">Cadence</label>
                <select
                  value={cadence}
                  onChange={(e) =>
                    setCadence(e.target.value as ScheduleCadence)
                  }
                  className="input-field"
                >
                  <option value="manual">Manual only</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>
              {cadence === "weekly" && (
                <div>
                  <label className="block spec-label mb-1.5">
                    Day of Week (UTC)
                  </label>
                  <select
                    value={dayOfWeek}
                    onChange={(e) => setDayOfWeek(Number(e.target.value))}
                    className="input-field"
                  >
                    {WEEKDAYS.map((day, idx) => (
                      <option key={day} value={idx}>
                        {day}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {cadence !== "manual" && (
                <div>
                  <label className="block spec-label mb-1.5">
                    Run After Hour (UTC)
                  </label>
                  <select
                    value={hourUtc}
                    onChange={(e) => setHourUtc(Number(e.target.value))}
                    className="input-field"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, "0")}:00 UTC
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingSchedule}
                className="btn-primary"
              >
                {savingSchedule && <Loader2 className="w-4 h-4 animate-spin" />}
                Save Schedule
              </button>
            </div>
          </form>

          <div className="panel overflow-hidden">
            <div className="px-5 py-3.5 border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-xs font-semibold uppercase tracking-wider">
              Check Run Audit Log
            </div>
            {runs.length === 0 ? (
              <div className="p-8 text-center text-sm text-[var(--text-tertiary)]">
                No check runs recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-[var(--hairline)]">
                {runs.map((run) => (
                  <div key={run.id} className="p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div className="flex flex-wrap items-center gap-3">
                        <span
                          className={`px-2 py-0.5 font-mono text-[11px] uppercase border ${
                            run.status === "completed"
                              ? "bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)]"
                              : run.status === "partial"
                                ? "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)]"
                                : "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]"
                          }`}
                        >
                          {run.status}
                        </span>
                        <span className="font-mono text-xs uppercase text-[var(--text-secondary)]">
                          {run.trigger.replace("_", " ")} / {run.provider}
                        </span>
                        <span className="font-mono text-xs tabular-nums text-[var(--text-tertiary)]">
                          {run.completedKeywords}/{run.totalKeywords} KWS · $
                          {run.estimatedCostUsd.toFixed(4)}
                        </span>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="font-mono text-xs text-[var(--text-tertiary)] tabular-nums">
                          {new Date(run.startedAt).toLocaleString()}
                        </span>
                        {run.errors.length > 0 && (
                          <button
                            type="button"
                            disabled={retryingRunId === run.id}
                            onClick={() =>
                              handleRunCheck({ retryRunId: run.id })
                            }
                            className="btn-secondary !py-1.5 !px-3 !text-xs"
                          >
                            {retryingRunId === run.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            Retry Failed
                          </button>
                        )}
                      </div>
                    </div>

                    {run.errors.length > 0 && (
                      <div className="mt-2 p-3 bg-[var(--danger-soft)] border border-[var(--danger)] space-y-1">
                        {run.errors.map((err) => (
                          <div
                            key={err.id}
                            className="text-xs text-[var(--danger)] flex items-start gap-2"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>
                              <strong>{err.term}</strong> ({err.searchType}):{" "}
                              {err.errorMessage}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SERP Inspector Drawer */}
      <SerpInspectorDrawer
        open={inspector.open}
        onClose={() => setInspector((prev) => ({ ...prev, open: false }))}
        businessId={business.id}
        businessName={business.name}
        businessDomain={business.domain}
        keywordId={inspector.keywordId}
        keywordTerm={inspector.keywordTerm}
        snapshotId={inspector.snapshotId}
        competitors={compMatrix.competitors}
        onTrackCompetitor={handleAddCompetitor}
      />

      {/* Add Keywords Modal */}
      {showAddKeywords && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setShowAddKeywords(false)}
          />
          <div className="relative z-10 w-full max-w-lg panel-hard p-6 space-y-4">
            <div className="corner-index" />
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-4">
              <div>
                <div className="spec-label">KEYWORD INTAKE</div>
                <h2 className="text-xl font-semibold mt-0.5">Add Keywords</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAddKeywords(false)}
                className="btn-icon border border-[var(--hairline)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddKeywords} className="space-y-4">
              <div>
                <label className="block spec-label mb-1.5">
                  Keywords (one per line or comma-separated) *
                </label>
                <textarea
                  required
                  rows={5}
                  value={newTermsText}
                  onChange={(e) => setNewTermsText(e.target.value)}
                  placeholder={"cafe clonmel\nrestaurant clonmel\ndeli clonmel"}
                  className="input-field font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block spec-label mb-1.5">Location</label>
                  <input
                    value={newKwLocation}
                    onChange={(e) => setNewKwLocation(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block spec-label mb-1.5">Device</label>
                  <select
                    value={newKwDevice}
                    onChange={(e) =>
                      setNewKwDevice(e.target.value as "desktop" | "mobile")
                    }
                    className="input-field"
                  >
                    <option value="desktop">Desktop</option>
                    <option value="mobile">Mobile</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block spec-label mb-1.5">
                  Tags (comma-separated, optional)
                </label>
                <input
                  value={newKwTags}
                  onChange={(e) => setNewKwTags(e.target.value)}
                  placeholder="core-services, high-intent"
                  className="input-field"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2 border-t border-[var(--hairline)]">
                <button
                  type="button"
                  onClick={() => setShowAddKeywords(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingKeywords}
                  className="btn-signal"
                >
                  {addingKeywords && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  Add Keywords
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Business Modal */}
      {showEditBiz && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setShowEditBiz(false)}
          />
          <div className="relative z-10 w-full max-w-lg panel-hard p-6 space-y-4">
            <div className="corner-index" />
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-4">
              <div>
                <div className="spec-label">ENTITY RECORD</div>
                <h2 className="text-xl font-semibold mt-0.5">Edit Business</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowEditBiz(false)}
                className="btn-icon border border-[var(--hairline)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBusinessEdit} className="space-y-3.5">
              <div>
                <label className="block spec-label mb-1.5">Business Name *</label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="input-field"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block spec-label mb-1.5">Domain *</label>
                  <input
                    required
                    value={editDomain}
                    onChange={(e) => setEditDomain(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block spec-label mb-1.5">GBP Listing Name</label>
                  <input
                    value={editGbp}
                    onChange={(e) => setEditGbp(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block spec-label mb-1.5">Default Location *</label>
                  <input
                    required
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block spec-label mb-1.5">Country</label>
                  <input
                    required
                    maxLength={2}
                    value={editCountry}
                    onChange={(e) => setEditCountry(e.target.value.toUpperCase())}
                    className="input-field uppercase font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block spec-label mb-1.5">
                  Google Place ID / CID (optional)
                </label>
                <input
                  value={editPlaceId}
                  onChange={(e) => setEditPlaceId(e.target.value)}
                  placeholder="ChIJ..."
                  className="input-field font-mono text-xs"
                />
              </div>
              <div>
                <label className="block spec-label mb-1.5">Internal Notes</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="input-field"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2 border-t border-[var(--hairline)]">
                <button
                  type="button"
                  onClick={() => setShowEditBiz(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBiz}
                  className="btn-signal"
                >
                  {savingBiz && <Loader2 className="w-4 h-4 animate-spin" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Share Report Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setShowShareModal(false)}
          />
          <div className="relative z-10 w-full max-w-lg panel-hard p-6 space-y-5">
            <div className="corner-index" />
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-4">
              <div>
                <div className="spec-label flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                  CLIENT DISTRIBUTION
                </div>
                <h2 className="text-xl font-semibold mt-0.5">
                  Shareable Client Reports
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="btn-icon border border-[var(--hairline)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateShare} className="panel-inset p-4 space-y-3.5">
              <div>
                <label className="block spec-label mb-1.5">Report Title</label>
                <input
                  required
                  value={shareLabel}
                  onChange={(e) => setShareLabel(e.target.value)}
                  className="input-field"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 items-center">
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shareIncludeComps}
                    onChange={(e) => setShareIncludeComps(e.target.checked)}
                  />
                  Include competitor table
                </label>
                <select
                  value={shareExpiryDays}
                  onChange={(e) => setShareExpiryDays(e.target.value)}
                  className="input-field !text-xs"
                >
                  <option value="">No expiration</option>
                  <option value="7">Expires in 7 days</option>
                  <option value="30">Expires in 30 days</option>
                  <option value="90">Expires in 90 days</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={creatingShare}
                className="btn-signal w-full"
              >
                {creatingShare && <Loader2 className="w-4 h-4 animate-spin" />}
                Generate Public Report Link
              </button>
            </form>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              <div className="spec-label">
                Active Links ({activeShares.length})
              </div>
              {activeShares.length === 0 ? (
                <div className="text-xs text-[var(--text-tertiary)] py-3">
                  No active share links yet.
                </div>
              ) : (
                activeShares.map((share) => (
                  <div
                    key={share.id}
                    className="panel-inset p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">
                        {share.label}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--text-tertiary)] uppercase">
                        {share.expiresAt
                          ? `EXP ${new Date(share.expiresAt).toLocaleDateString()}`
                          : "NO EXPIRY"}
                        {share.includeCompetitors ? " · WITH RIVALS" : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyShareUrl(share)}
                        className="btn-secondary !py-1.5 !px-3 !text-xs"
                      >
                        {copiedShareId === share.id ? (
                          <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedShareId === share.id ? "Copied" : "Copy"}
                      </button>
                      <a
                        href={`/r/${share.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-secondary btn-icon"
                        title="Open report"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleRevokeShare(share.id)}
                        className="btn-danger !py-1.5 !px-2.5 !text-xs"
                      >
                        Revoke
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CompetitorCell({
  cell,
  view,
}: {
  cell?: {
    organicRank: number | null;
    localPackRank: number | null;
    mapsRank: number | null;
  };
  view: "both" | "organic" | "maps";
}) {
  if (!cell) {
    return <span className="font-mono text-xs text-[var(--text-tertiary)]">--</span>;
  }

  return (
    <div className="inline-flex flex-col items-center gap-1">
      {(view === "both" || view === "organic") && (
        <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase text-[var(--text-tertiary)]">
          <span>ORG</span>
          <RankBadge rank={cell.organicRank} emptyLabel="--" size="sm" />
        </div>
      )}
      {(view === "both" || view === "maps") && (
        <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase text-[var(--text-tertiary)]">
          <span>MAP</span>
          <RankBadge rank={cell.mapsRank} emptyLabel="--" size="sm" />
        </div>
      )}
    </div>
  );
}
