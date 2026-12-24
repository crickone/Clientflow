"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowUpRight,
  Database,
  Lightbulb,
  Loader2,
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
    <div className="space-y-7">
      {/* Monumental Architectural Header */}
      <div className="pb-6 border-b-2 border-[var(--rule-hard)] flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5">
        <div>
          <div className="spec-label flex items-center gap-2 mb-2">
            <span className="signal-square" />
            <span>01 / PORTFOLIO TELEMETRY</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.05]">
            Search Authority Overview
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-2 max-w-[64ch]">
            Monitor Google Organic, Local 3-Pack, and Google Maps standings
            across active client accounts, prospects, and local competitors.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link href="/research" className="btn-secondary">
            <Lightbulb className="w-4 h-4" />
            Keyword Research
          </Link>
          <Link href="/lookup" className="btn-secondary">
            <Search className="w-4 h-4" />
            Quick Lookup
          </Link>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="btn-signal"
          >
            <Plus className="w-4 h-4" />
            Add Business
          </button>
        </div>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 border-2 border-[var(--warning)] bg-[var(--warning-soft)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[var(--warning)]">
          <span>
            <strong>DEMO MODE ACTIVE.</strong> Showing simulated rankings ($0
            cost). Configure Serper.dev or DataForSEO in Settings to pull live
            Google results.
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
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 opacity-75 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Hard Swiss KPI Ledger Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 border-2 border-[var(--rule-hard)] bg-[var(--surface-1)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)]">
        <div className="p-5">
          <div className="spec-label">01 / Entities</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {kpis.totalBusinesses}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1">
            TRACKED ACCOUNTS
          </div>
        </div>

        <div className="p-5">
          <div className="spec-label">02 / Keywords</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {kpis.activeKeywords}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1">
            ACTIVE MONITORS
          </div>
        </div>

        <div className="p-5 relative">
          <div className="corner-index" />
          <div className="spec-label">03 / Local 3-Pack</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight text-[var(--success)]">
            {kpis.localPackTop3}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1">
            TOP-3 PACK HITS
          </div>
        </div>

        <div className="p-5">
          <div className="spec-label">04 / Organic Top 10</div>
          <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
            {kpis.organicTop10}
          </div>
          <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1">
            PAGE-ONE TERMS
          </div>
        </div>

        <div className="p-5 col-span-2 lg:col-span-1 bg-[var(--surface-2)]">
          <div className="spec-label">05 / MTD API Spend</div>
          <div className="font-display text-2xl font-bold tabular-nums mt-2 tracking-tight">
            ${kpis.mtdSpendUsd.toFixed(3)}
            <span className="font-mono text-xs font-normal text-[var(--text-tertiary)]">
              {" "}
              / ${kpis.monthlySpendCapUsd}
            </span>
          </div>
          <div className="mt-3 h-2 w-full bg-[var(--surface-1)] border border-[var(--hairline-strong)]">
            <div
              className="h-full bg-[var(--accent)]"
              style={{ width: `${spendPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Businesses Ledger or Empty State */}
      {businesses.length === 0 ? (
        <div className="panel-hard p-10 text-center space-y-5">
          <div className="corner-index" />
          <div className="w-12 h-12 border-2 border-[var(--rule-hard)] bg-[var(--surface-2)] mx-auto flex items-center justify-center text-[var(--text-primary)]">
            <Database className="w-5 h-5" />
          </div>
          <div className="max-w-md mx-auto space-y-2">
            <div className="spec-label">LEDGER EMPTY</div>
            <h2 className="text-xl font-semibold tracking-tight">
              No businesses tracked yet
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              Add a client or prospect to audit live Google Organic and Maps
              positions, run an instant lookup, or load sample Irish data.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="btn-signal"
            >
              <Plus className="w-4 h-4" />
              Add First Business
            </button>
            <Link href="/lookup" className="btn-secondary">
              <Search className="w-4 h-4" />
              Quick Lookup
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
              {seeding ? "Generating history..." : "Load Sample Data"}
            </button>
          </div>
        </div>
      ) : (
        <div className="panel overflow-hidden">
          <div className="px-5 py-3.5 border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] flex items-center justify-between">
            <span className="font-mono text-xs font-medium uppercase tracking-[0.08em] text-[var(--text-primary)]">
              Tracked Businesses Ledger ({businesses.length})
            </span>
            <span className="spec-label">SOURCE: {providerLabel}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--hairline-strong)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)] bg-[var(--surface-1)]">
                  <th className="py-3 px-5 font-medium">Business</th>
                  <th className="py-3 px-3 font-medium text-right">Keywords</th>
                  <th className="py-3 px-3 font-medium text-center">Avg Organic</th>
                  <th className="py-3 px-3 font-medium text-center">Avg Maps</th>
                  <th className="py-3 px-3 font-medium text-center">3-Pack / Top 10</th>
                  <th className="py-3 px-3 font-medium text-center">Cadence</th>
                  <th className="py-3 px-3 font-medium">Last Checked</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hairline)] text-sm">
                {businesses.map((biz) => {
                  const isRunning = runningBizId === biz.id;
                  return (
                    <tr
                      key={biz.id}
                      className="hover:bg-[var(--surface-2)] transition-colors"
                    >
                      <td className="py-4 px-5">
                        <Link
                          href={`/businesses/${biz.id}`}
                          className="group inline-flex flex-col"
                        >
                          <span className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-ink)] inline-flex items-center gap-1.5">
                            {biz.name}
                            <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-tertiary)] mt-0.5">
                            {biz.domain} &middot; {biz.defaultLocation}
                          </span>
                        </Link>
                      </td>
                      <td className="py-4 px-3 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                        {biz.keywordCount}
                      </td>
                      <td className="py-4 px-3 text-center">
                        <div className="inline-flex flex-col items-center gap-1">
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
                      <td className="py-4 px-3 text-center">
                        <div className="inline-flex flex-col items-center gap-1">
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
                      <td className="py-4 px-3 text-center font-mono tabular-nums text-xs">
                        <span className="text-[var(--success)] font-bold">
                          {biz.localPackTop3Count}
                        </span>
                        <span className="text-[var(--text-tertiary)]"> / </span>
                        <span className="text-[var(--text-primary)] font-semibold">
                          {biz.organicTop10Count}
                        </span>
                      </td>
                      <td className="py-4 px-3 text-center">
                        <span className="inline-block px-2 py-0.5 border border-[var(--hairline-strong)] bg-[var(--surface-2)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-primary)]">
                          {biz.scheduleCadence}
                        </span>
                      </td>
                      <td className="py-4 px-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
                        {biz.lastCheckedAt
                          ? new Date(biz.lastCheckedAt).toLocaleDateString()
                          : "NEVER"}
                      </td>
                      <td className="py-4 px-5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isRunning || biz.keywordCount === 0}
                            onClick={() => handleRunCheck(biz.id, biz.name)}
                            className="btn-secondary !py-1.5 !px-3 !text-xs"
                          >
                            {isRunning ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            {isRunning ? "Checking..." : "Run Check"}
                          </button>
                          <Link
                            href={`/businesses/${biz.id}`}
                            className="btn-primary !py-1.5 !px-3 !text-xs"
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
          <div className="relative z-10 w-full max-w-lg panel-hard p-6 space-y-5">
            <div className="corner-index" />
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-4">
              <div>
                <div className="spec-label">NEW ENTITY</div>
                <h2 className="text-xl font-semibold tracking-tight mt-0.5">
                  Add Business to Track
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="btn-icon border border-[var(--hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddBusiness} className="space-y-4">
              <div>
                <label className="block spec-label mb-1.5">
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block spec-label mb-1.5">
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
                  <label className="block spec-label mb-1.5">
                    GBP Name (optional)
                  </label>
                  <input
                    value={gbpName}
                    onChange={(e) => setGbpName(e.target.value)}
                    placeholder="Defaults to business name"
                    className="input-field"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block spec-label mb-1.5">
                    Default Location *
                  </label>
                  <input
                    required
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Clonmel, Ireland"
                    className="input-field"
                  />
                </div>
                <div>
                  <label className="block spec-label mb-1.5">Country</label>
                  <input
                    required
                    maxLength={2}
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                    placeholder="IE"
                    className="input-field uppercase font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block spec-label mb-1.5">Check Schedule</label>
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
                <label className="block spec-label mb-1.5">
                  Initial Keywords (one per line or comma-separated)
                </label>
                <textarea
                  rows={4}
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  placeholder={"cafe clonmel\nrestaurant clonmel\ndeli clonmel"}
                  className="input-field font-mono text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--hairline)]">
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
                  className="btn-signal"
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
