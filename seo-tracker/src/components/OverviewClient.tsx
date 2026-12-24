"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowUpRight,
  Building2,
  Clock,
  Database,
  DollarSign,
  Globe,
  Loader2,
  MapPin,
  Play,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { ProviderId } from "@/lib/serp/types";
import type { PortfolioSummary } from "@/lib/tracker/analytics";
import { DeltaBadge, RankBadge } from "./RankBadge";

interface OverviewClientProps {
  initialSummary: PortfolioSummary;
  activeProvider: ProviderId;
  providerLabel: string;
  defaultLocation: string;
  defaultCountry: string;
}

export function OverviewClient({
  initialSummary,
  activeProvider,
  providerLabel,
  defaultLocation,
  defaultCountry,
}: OverviewClientProps) {
  const router = useRouter();
  const [summary, setSummary] = useState<PortfolioSummary>(initialSummary);
  const [showAddModal, setShowAddModal] = useState(false);
  const [runningBizId, setRunningBizId] = useState<number | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Add business form state
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [gbpName, setGbpName] = useState("");
  const [location, setLocation] = useState(defaultLocation);
  const [countryCode, setCountryCode] = useState(defaultCountry);
  const [cadence, setCadence] = useState<"manual" | "daily" | "weekly">("weekly");
  const [keywordsText, setKeywordsText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function refreshSummary() {
    const res = await fetch("/api/businesses", { cache: "no-store" });
    if (res.ok) {
      setSummary(await res.json());
    }
    router.refresh();
  }

  async function handleAddBusiness(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setBanner(null);
    try {
      const initialKeywords = keywordsText
        .split(/[,\r\n]+/)
        .map((line) => line.trim())
        .filter(Boolean);

      const res = await fetch("/api/businesses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          domain,
          gbpName: gbpName.trim() || null,
          defaultLocation: location,
          countryCode,
          scheduleCadence: cadence,
          initialKeywords,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to add business.");
      }

      setShowAddModal(false);
      setName("");
      setDomain("");
      setGbpName("");
      setKeywordsText("");
      await refreshSummary();
      router.push(`/businesses/${data.business.id}`);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to add business.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRunCheck(bizId: number, bizName: string) {
    setRunningBizId(bizId);
    setBanner(null);
    try {
      const res = await fetch(`/api/businesses/${bizId}/check`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Rank check failed.");
      }
      await refreshSummary();
      setBanner({
        type: "ok",
        text: `Checked ${data.run.completedKeywords}/${data.run.totalKeywords} keywords for ${bizName} (${data.run.status}).`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Rank check failed.",
      });
    } finally {
      setRunningBizId(null);
    }
  }

  async function handleLoadSampleData() {
    setSeeding(true);
    setBanner(null);
    try {
      const res = await fetch("/api/demo/seed", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to seed sample data.");
      await refreshSummary();
      setBanner({
        type: "ok",
        text: `Loaded ${data.createdBusinesses} sample businesses with 14 days of demo ranking history.`,
      });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to seed sample data.",
      });
    } finally {
      setSeeding(false);
    }
  }

  const { kpis, businesses } = summary;
  const spendPct =
    kpis.monthlySpendCapUsd > 0
      ? Math.min(100, (kpis.mtdSpendUsd / kpis.monthlySpendCapUsd) * 100)
      : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Rankings Overview
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Track Google Organic and Local Pack / Maps positions across clients,
            prospects, and local competitors.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link href="/lookup" className="btn-secondary">
            <Search className="w-4 h-4" />
            Quick Lookup
          </Link>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="btn-primary"
          >
            <Plus className="w-4 h-4" />
            Add Business
          </button>
        </div>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 rounded-xl bg-[var(--warning-soft)] border border-[rgba(229,180,73,0.3)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[var(--warning)]">
          <span>
            Running in <strong>Demo Mode</strong> (offline deterministic SERPs,
            $0 API spend). Add DataForSEO or Serper.dev credentials in your
            environment to pull live Google rankings.
          </span>
          <Link
            href="/settings"
            className="underline font-semibold shrink-0 hover:opacity-80"
          >
            Configure SERP Source
          </Link>
        </div>
      )}

      {banner && (
        <div
          className={`px-4 py-3 rounded-xl text-sm border flex items-center justify-between gap-3 ${
            banner.type === "ok"
              ? "bg-[var(--success-soft)] border-[rgba(63,185,80,0.3)] text-[var(--success)]"
              : "bg-[var(--danger-soft)] border-[rgba(248,81,73,0.3)] text-[var(--danger)]"
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-tertiary)]">
            <span>Businesses</span>
            <Building2 className="w-4 h-4" />
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-2">
            {kpis.totalBusinesses}
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-tertiary)]">
            <span>Active Keywords</span>
            <Search className="w-4 h-4" />
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-2">
            {kpis.activeKeywords}
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-tertiary)]">
            <span>Local 3-Pack Hits</span>
            <MapPin className="w-4 h-4 text-[var(--success)]" />
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-2 text-[var(--success)]">
            {kpis.localPackTop3}
          </div>
        </div>

        <div className="panel p-4">
          <div className="flex items-center justify-between text-xs text-[var(--text-tertiary)]">
            <span>Organic Top 10</span>
            <Globe className="w-4 h-4 text-[var(--accent)]" />
          </div>
          <div className="text-2xl font-semibold tabular-nums mt-2 text-[var(--accent-ink)]">
            {kpis.organicTop10}
          </div>
        </div>

        <div className="panel p-4 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs text-[var(--text-tertiary)]">
            <span>MTD API Spend</span>
            <DollarSign className="w-4 h-4" />
          </div>
          <div className="text-xl font-semibold tabular-nums mt-2">
            ${kpis.mtdSpendUsd.toFixed(3)}
            <span className="text-xs font-normal text-[var(--text-tertiary)]">
              {" "}
              / ${kpis.monthlySpendCapUsd}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--surface-3)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] rounded-full"
              style={{ width: `${spendPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Businesses table or empty state */}
      {businesses.length === 0 ? (
        <div className="panel p-10 text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-[var(--surface-2)] border border-[var(--hairline-strong)] mx-auto flex items-center justify-center text-[var(--accent)]">
            <Database className="w-5 h-5" />
          </div>
          <div className="max-w-md mx-auto">
            <h2 className="text-lg font-semibold">No businesses tracked yet</h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Add a client or prospect to monitor Google Organic and Maps
              rankings over time, run an instant lookup, or load sample Irish
              businesses to explore the full dashboard immediately.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="btn-primary"
            >
              <Plus className="w-4 h-4" />
              Add First Business
            </button>
            <Link href="/lookup" className="btn-secondary">
              <Search className="w-4 h-4" />
              Quick Prospect Lookup
            </Link>
            <button
              type="button"
              onClick={handleLoadSampleData}
              disabled={seeding}
              className="btn-secondary"
            >
              {seeding ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              {seeding ? "Generating 14-day history..." : "Load Sample Data"}
            </button>
          </div>
        </div>
      ) : (
        <div className="panel overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--hairline)] flex items-center justify-between">
            <div className="text-sm font-medium">
              Tracked Businesses ({businesses.length})
            </div>
            <div className="text-xs text-[var(--text-tertiary)]">
              Active provider: {providerLabel}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                  <th className="py-3 px-5 font-semibold">Business</th>
                  <th className="py-3 px-3 font-semibold text-right">Keywords</th>
                  <th className="py-3 px-3 font-semibold text-center">Avg Organic</th>
                  <th className="py-3 px-3 font-semibold text-center">Avg Maps</th>
                  <th className="py-3 px-3 font-semibold text-center">3-Pack / Top 10</th>
                  <th className="py-3 px-3 font-semibold text-center">Schedule</th>
                  <th className="py-3 px-3 font-semibold">Last Checked</th>
                  <th className="py-3 px-5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hairline)] text-sm">
                {businesses.map((biz) => {
                  const isRunning = runningBizId === biz.id;
                  return (
                    <tr
                      key={biz.id}
                      className="hover:bg-[var(--surface-2)]/60 transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <Link
                          href={`/businesses/${biz.id}`}
                          className="group inline-flex flex-col"
                        >
                          <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-ink)] inline-flex items-center gap-1">
                            {biz.name}
                            <ArrowUpRight className="w-3.5 h-3.5 opacity-50 group-hover:opacity-100" />
                          </span>
                          <span className="text-xs text-[var(--text-tertiary)]">
                            {biz.domain} &middot; {biz.defaultLocation}
                          </span>
                        </Link>
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-[var(--text-secondary)]">
                        {biz.keywordCount}
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <RankBadge
                            rank={biz.organicAvgRank}
                            checked={biz.lastCheckedAt !== null}
                            size="sm"
                          />
                          {biz.lastCheckedAt && (
                            <DeltaBadge delta={biz.netOrganicDelta} />
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <RankBadge
                            rank={biz.mapsAvgRank}
                            checked={biz.lastCheckedAt !== null}
                            size="sm"
                          />
                          {biz.lastCheckedAt && (
                            <DeltaBadge delta={biz.netMapsDelta} />
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-center tabular-nums text-xs">
                        <span className="text-[var(--success)] font-semibold">
                          {biz.localPackTop3Count}
                        </span>
                        <span className="text-[var(--text-tertiary)]"> / </span>
                        <span className="text-[var(--accent-ink)] font-semibold">
                          {biz.organicTop10Count}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--surface-2)] border border-[var(--hairline)] text-[var(--text-secondary)] capitalize">
                          <Clock className="w-3 h-3" />
                          {biz.scheduleCadence}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[var(--text-secondary)] tabular-nums">
                        {biz.lastCheckedAt
                          ? new Date(biz.lastCheckedAt).toLocaleDateString()
                          : "Never"}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isRunning || biz.keywordCount === 0}
                            onClick={() => handleRunCheck(biz.id, biz.name)}
                            className="btn-secondary !py-1.5 !px-2.5 !text-xs"
                          >
                            {isRunning ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            {isRunning ? "Checking..." : "Check"}
                          </button>
                          <Link
                            href={`/businesses/${biz.id}`}
                            className="btn-secondary !py-1.5 !px-2.5 !text-xs"
                          >
                            Open
                          </Link>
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

      {/* Add Business Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setShowAddModal(false)}
          />
          <div className="relative z-10 w-full max-w-lg panel p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Add Business to Track</h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddBusiness} className="space-y-3.5">
              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">
                  Business Name *
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Optimal Health at Inspire"
                  className="input-field"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Website Domain *
                  </label>
                  <input
                    required
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="optimalhealthatinspire.ie"
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Google Business Profile Name (optional)
                  </label>
                  <input
                    value={gbpName}
                    onChange={(e) => setGbpName(e.target.value)}
                    placeholder="Matches business name if blank"
                    className="input-field"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Default Location *
                  </label>
                  <input
                    required
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Clonmel, County Tipperary, Ireland"
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--text-secondary)] mb-1">
                    Country (ISO)
                  </label>
                  <input
                    required
                    maxLength={2}
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                    placeholder="IE"
                    className="input-field uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">
                  Check Schedule
                </label>
                <select
                  value={cadence}
                  onChange={(e) =>
                    setCadence(e.target.value as "manual" | "daily" | "weekly")
                  }
                  className="input-field"
                >
                  <option value="manual">Manual only</option>
                  <option value="daily">Daily (07:00 UTC)</option>
                  <option value="weekly">Weekly (Mondays 07:00 UTC)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[var(--text-secondary)] mb-1">
                  Initial Keywords (one per line or comma-separated, optional)
                </label>
                <textarea
                  rows={4}
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  placeholder={"hyperbaric oxygen therapy clonmel\ninfrared light therapy clonmel\nsports massage clonmel"}
                  className="input-field font-mono text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitting ? "Creating..." : "Create Business"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
