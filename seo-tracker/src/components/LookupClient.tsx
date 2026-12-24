"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  BookmarkPlus,
  ExternalLink,
  Loader2,
  Search,
  Star,
  Users,
} from "lucide-react";
import type { QuickLookupResult } from "@/lib/tracker/runner";
import { RankBadge } from "./RankBadge";

interface LookupClientProps {
  defaultLocation: string;
  defaultCountry: string;
  activeProvider: "dataforseo" | "serper" | "demo";
  providerLabel: string;
}

export function LookupClient({
  defaultLocation,
  defaultCountry,
  activeProvider,
  providerLabel,
}: LookupClientProps) {
  const router = useRouter();
  const [businessName, setBusinessName] = useState("");
  const [domain, setDomain] = useState("");
  const [gbpName, setGbpName] = useState("");
  const [location, setLocation] = useState(defaultLocation);
  const [countryCode, setCountryCode] = useState(defaultCountry);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [termsText, setTermsText] = useState("");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QuickLookupResult | null>(null);

  async function handleRunLookup(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);

    const terms = termsText
      .split(/[,\r\n]+/)
      .map((l) => l.trim())
      .filter(Boolean);

    try {
      const res = await fetch("/api/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName,
          domain,
          gbpName: gbpName.trim() || undefined,
          location,
          countryCode,
          device,
          terms,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Lookup failed.");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lookup failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveBusiness() {
    if (!result) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/lookup/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(result),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save business.");
      router.push(`/businesses/${data.business.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save business.");
      setSaving(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="pb-6 border-b-2 border-[var(--rule-hard)]">
        <div className="spec-label flex items-center gap-2 mb-2">
          <span className="signal-square" />
          <span>02 / ON-DEMAND PROSPECT AUDIT · {providerLabel}</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.05]">
          Quick Prospect Lookup
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-2 max-w-[68ch]">
          Run an immediate Google Organic, Local 3-Pack, and Google Maps audit
          for any business before onboarding them to your tracked portfolio.
        </p>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 border-2 border-[var(--warning)] bg-[var(--warning-soft)] text-xs text-[var(--warning)]">
          <strong>DEMO MODE ACTIVE.</strong> Configure{" "}
          <code className="font-mono">SERPER_API_KEY</code> or DataForSEO
          credentials in <code className="font-mono">seo-tracker/.env.local</code>{" "}
          to query live Google SERPs.
        </div>
      )}

      <form onSubmit={handleRunLookup} className="panel-hard p-6 space-y-5">
        <div className="corner-index" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block spec-label mb-1.5">Business Name *</label>
            <input
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="Peak Physio Cork"
              className="input-field"
            />
          </div>
          <div>
            <label className="block spec-label mb-1.5">Website Domain *</label>
            <input
              required
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="peakphysiocork.ie"
              className="input-field"
            />
          </div>
          <div>
            <label className="block spec-label mb-1.5">
              GBP Listing Name (optional)
            </label>
            <input
              value={gbpName}
              onChange={(e) => setGbpName(e.target.value)}
              placeholder="Defaults to business name"
              className="input-field"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="md:col-span-2">
            <label className="block spec-label mb-1.5">Target Town / City *</label>
            <input
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Cork, Ireland"
              className="input-field"
            />
          </div>
          <div>
            <label className="block spec-label mb-1.5">Country (ISO)</label>
            <input
              required
              maxLength={2}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
              className="input-field uppercase font-mono"
            />
          </div>
          <div>
            <label className="block spec-label mb-1.5">Device</label>
            <select
              value={device}
              onChange={(e) =>
                setDevice(e.target.value as "desktop" | "mobile")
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
            Keywords to Check (1 to 10, one per line or comma-separated) *
          </label>
          <textarea
            required
            rows={4}
            value={termsText}
            onChange={(e) => setTermsText(e.target.value)}
            placeholder={"physio cork\nsports injury clinic cork\nback pain treatment cork"}
            className="input-field font-mono text-xs"
          />
        </div>

        {error && (
          <div className="p-3.5 bg-[var(--danger-soft)] border-2 border-[var(--danger)] text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end pt-2 border-t border-[var(--hairline)]">
          <button type="submit" disabled={loading} className="btn-signal">
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            {loading ? "Auditing Google SERPs..." : "Run Live Audit"}
          </button>
        </div>
      </form>

      {result && (
        <div className="space-y-6">
          <div className="panel-hard p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="corner-index" />
            <div>
              <div className="spec-label">AUDIT SNAPSHOT READY</div>
              <h2 className="text-xl font-semibold tracking-tight mt-1">
                {result.businessName}{" "}
                <span className="font-mono text-xs font-normal text-[var(--text-secondary)]">
                  ({result.normalizedDomain})
                </span>
              </h2>
              <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)] mt-1">
                {result.location} &middot; {result.device} &middot;{" "}
                {result.provider} &middot; COST ${result.totalCostUsd.toFixed(4)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleSaveBusiness}
              disabled={saving}
              className="btn-primary shrink-0"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <BookmarkPlus className="w-4 h-4" />
              )}
              {saving ? "Saving..." : "Save as Tracked Business"}
            </button>
          </div>

          <div className="panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                    <th className="py-3 px-5 font-medium">Keyword</th>
                    <th className="py-3 px-3 font-medium text-center">Organic</th>
                    <th className="py-3 px-3 font-medium text-center">Local 3-Pack</th>
                    <th className="py-3 px-3 font-medium text-center">Google Maps</th>
                    <th className="py-3 px-5 font-medium">Ranking URL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-sm">
                  {result.results.map((row) => (
                    <tr key={row.term}>
                      <td className="py-3.5 px-5 font-medium">{row.term}</td>
                      <td className="py-3.5 px-3 text-center">
                        {row.organicError ? (
                          <span className="font-mono text-xs text-[var(--danger)]">
                            ERROR
                          </span>
                        ) : (
                          <RankBadge rank={row.organicRank} size="sm" />
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        <RankBadge
                          rank={row.localPackRank}
                          emptyLabel="NONE"
                          size="sm"
                        />
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        {row.mapsError ? (
                          <span className="font-mono text-xs text-[var(--danger)]">
                            ERROR
                          </span>
                        ) : (
                          <RankBadge rank={row.mapsRank} size="sm" />
                        )}
                      </td>
                      <td className="py-3.5 px-5 font-mono text-xs max-w-xs truncate">
                        {row.organicUrl ? (
                          <a
                            href={row.organicUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[var(--text-primary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1"
                          >
                            <span className="truncate">{row.organicUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-[var(--text-tertiary)]">--</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {result.discoveredRivals.length > 0 && (
            <div className="panel p-5 space-y-4">
              <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider border-b border-[var(--hairline)] pb-3">
                <Users className="w-4 h-4 text-[var(--accent)]" />
                Local Competitors Spotted Across Audited SERPs
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {result.discoveredRivals.map((rival) => (
                  <div
                    key={`${rival.name}-${rival.domain || rival.placeId || ""}`}
                    className="panel-inset p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">
                        {rival.name}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--text-tertiary)] flex items-center gap-2 mt-1">
                        {rival.domain && <span>{rival.domain}</span>}
                        {rival.rating !== null && (
                          <span className="inline-flex items-center gap-0.5 text-[var(--warning)] tabular-nums">
                            <Star className="w-3 h-3 fill-current" />
                            {rival.rating} ({rival.reviewCount ?? 0})
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums shrink-0 space-y-0.5">
                      <div>
                        MAPS{" "}
                        <strong>
                          {rival.bestMapsRank ? `#${rival.bestMapsRank}` : "--"}
                        </strong>
                      </div>
                      <div className="text-[11px] text-[var(--text-tertiary)]">
                        {rival.appearances} SERP(S)
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
