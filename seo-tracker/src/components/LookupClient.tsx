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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Quick Prospect Lookup
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1">
          Check any business&apos;s Google Organic, Local 3-Pack, and Google Maps
          rankings on demand without adding them to your tracked portfolio first.
          Using <strong>{providerLabel}</strong>.
        </p>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 rounded-xl bg-[var(--warning-soft)] border border-[rgba(229,180,73,0.35)] text-xs text-[var(--warning)]">
          <strong>Demo Mode active — not live Google results.</strong> Add{" "}
          <code>SERPER_API_KEY</code> or DataForSEO credentials in{" "}
          <code>seo-tracker/.env.local</code> and restart the server to query
          real Google SERPs.
        </div>
      )}

      <form onSubmit={handleRunLookup} className="panel p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Business Name *
            </label>
            <input
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g. Peak Physio Cork"
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Website Domain *
            </label>
            <input
              required
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="e.g. peakphysiocork.ie"
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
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

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
          <div className="md:col-span-2">
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Target Town / City *
            </label>
            <input
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Cork, Ireland"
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
              className="input-field uppercase"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Device
            </label>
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
          <label className="block text-xs text-[var(--text-secondary)] mb-1">
            Keywords to Check (1 to 10, one per line) *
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
          <div className="p-3 rounded-lg bg-[var(--danger-soft)] border border-[rgba(248,81,73,0.3)] text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end">
          <button type="submit" disabled={loading} className="btn-primary">
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            {loading ? "Checking Google SERPs..." : "Check Rankings"}
          </button>
        </div>
      </form>

      {result && (
        <div className="space-y-5">
          <div className="panel p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="text-xs uppercase tracking-wider text-[var(--text-tertiary)] font-semibold">
                Snapshot Result
              </div>
              <h2 className="text-lg font-semibold mt-0.5">
                {result.businessName}{" "}
                <span className="text-sm font-normal text-[var(--text-secondary)]">
                  ({result.normalizedDomain})
                </span>
              </h2>
              <div className="text-xs text-[var(--text-tertiary)] mt-1">
                {result.location} &middot; {result.device} &middot; Source:{" "}
                {result.provider} &middot; Cost: ${result.totalCostUsd.toFixed(4)}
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
                  <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                    <th className="py-3 px-5 font-semibold">Keyword</th>
                    <th className="py-3 px-3 font-semibold text-center">Organic</th>
                    <th className="py-3 px-3 font-semibold text-center">Local 3-Pack</th>
                    <th className="py-3 px-3 font-semibold text-center">Google Maps</th>
                    <th className="py-3 px-5 font-semibold">Ranking URL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-sm">
                  {result.results.map((row) => (
                    <tr key={row.term}>
                      <td className="py-3.5 px-5 font-medium">{row.term}</td>
                      <td className="py-3.5 px-3 text-center">
                        {row.organicError ? (
                          <span className="text-xs text-[var(--danger)]">
                            Error
                          </span>
                        ) : (
                          <RankBadge rank={row.organicRank} size="sm" />
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        <RankBadge
                          rank={row.localPackRank}
                          emptyLabel="Not in pack"
                          size="sm"
                        />
                      </td>
                      <td className="py-3.5 px-3 text-center">
                        {row.mapsError ? (
                          <span className="text-xs text-[var(--danger)]">
                            Error
                          </span>
                        ) : (
                          <RankBadge rank={row.mapsRank} size="sm" />
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-xs text-[var(--text-secondary)] max-w-xs truncate">
                        {row.organicUrl ? (
                          <a
                            href={row.organicUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
                          >
                            <span className="truncate">{row.organicUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          "--"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {result.discoveredRivals.length > 0 && (
            <div className="panel p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Users className="w-4 h-4 text-[var(--accent)]" />
                Top Local Competitors Spotted on These SERPs
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {result.discoveredRivals.map((rival) => (
                  <div
                    key={`${rival.name}-${rival.domain || rival.placeId || ""}`}
                    className="panel-inset p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">
                        {rival.name}
                      </div>
                      <div className="text-xs text-[var(--text-tertiary)] flex items-center gap-2 mt-0.5">
                        {rival.domain && <span>{rival.domain}</span>}
                        {rival.rating !== null && (
                          <span className="inline-flex items-center gap-0.5 text-[var(--warning)] tabular-nums">
                            <Star className="w-3 h-3 fill-current" />
                            {rival.rating} ({rival.reviewCount ?? 0})
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right text-xs tabular-nums shrink-0 space-y-0.5">
                      <div className="text-[var(--text-secondary)]">
                        Maps best:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {rival.bestMapsRank ? `#${rival.bestMapsRank}` : "--"}
                        </strong>
                      </div>
                      <div className="text-[var(--text-tertiary)]">
                        Seen in {rival.appearances} keyword(s)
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
