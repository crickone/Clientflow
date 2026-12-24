"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowUpRight,
  FileText,
  Loader2,
  MapPin,
  Search,
  Trash2,
} from "lucide-react";
import type { ResearchSessionSummary } from "@/lib/research/store";
import type { ProviderId } from "@/lib/serp/types";

interface BusinessOption {
  id: number;
  name: string;
  domain: string;
  defaultLocation: string;
  countryCode: string;
}

interface ResearchHubClientProps {
  initialSessions: ResearchSessionSummary[];
  businesses: BusinessOption[];
  activeProvider: ProviderId;
  providerLabel: string;
  defaultLocation: string;
  defaultCountry: string;
}

export function ResearchHubClient({
  initialSessions,
  businesses,
  activeProvider,
  providerLabel,
  defaultLocation,
  defaultCountry,
}: ResearchHubClientProps) {
  const router = useRouter();
  const [sessions, setSessions] = useState(initialSessions);
  const [businessId, setBusinessId] = useState<string>(
    businesses.length === 1 ? String(businesses[0].id) : "",
  );
  const [seedsText, setSeedsText] = useState("");
  const [location, setLocation] = useState(
    businesses.length === 1 ? businesses[0].defaultLocation : defaultLocation,
  );
  const [countryCode, setCountryCode] = useState(
    businesses.length === 1 ? businesses[0].countryCode : defaultCountry,
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleBusinessChange(nextId: string) {
    setBusinessId(nextId);
    const biz = businesses.find((b) => String(b.id) === nextId);
    if (biz) {
      setLocation(biz.defaultLocation);
      setCountryCode(biz.countryCode);
    }
  }

  async function handleRunResearch(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);

    const seeds = seedsText
      .split(/[,\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);

    if (seeds.length === 0) {
      setError("Enter 1 to 5 seed services or topics.");
      setRunning(false);
      return;
    }

    try {
      const res = await fetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seeds,
          location,
          countryCode,
          businessId: businessId ? Number(businessId) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Keyword research failed.");
      router.push(`/research/${data.session.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Keyword research failed.");
      setRunning(false);
    }
  }

  async function handleDeleteSession(id: number) {
    const res = await fetch(`/api/research/${id}`, { method: "DELETE" });
    if (res.ok) {
      setSessions((prev) => prev.filter((s) => s.id !== id));
    }
  }

  return (
    <div className="space-y-7">
      <div className="pb-6 border-b-2 border-[var(--rule-hard)]">
        <div className="spec-label flex items-center gap-2 mb-2">
          <span className="signal-square" />
          <span>03 / PAGE ARCHITECTURE &amp; DEMAND DISCOVERY · {providerLabel}</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.05]">
          Keyword Research &amp; Page Planner
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-2 max-w-[68ch]">
          Discover local search demand, isolate competitor brand searches, audit
          top-10 SERPs for weak pages, and assemble copy-ready page blueprints.
        </p>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 border-2 border-[var(--warning)] bg-[var(--warning-soft)] text-xs text-[var(--warning)]">
          <strong>DEMO MODE ACTIVE.</strong> Configure Serper.dev or DataForSEO
          credentials in <code className="font-mono">seo-tracker/.env.local</code>{" "}
          for live Google Autocomplete and SERP opportunity audits.
        </div>
      )}

      {/* New Research Session Form */}
      <form onSubmit={handleRunResearch} className="panel-hard p-6 space-y-5">
        <div className="corner-index" />
        <div className="spec-label">NEW RESEARCH MANDATE</div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="md:col-span-2">
            <label className="block spec-label mb-1.5">
              Link to Tracked Business (optional — Content Gap detection)
            </label>
            <select
              value={businessId}
              onChange={(e) => handleBusinessChange(e.target.value)}
              className="input-field"
            >
              <option value="">Standalone research (no business linked)</option>
              {businesses.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({b.domain})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block spec-label mb-1.5">Target Town / City *</label>
            <input
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Clonmel, Ireland"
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
        </div>

        <div>
          <label className="block spec-label mb-1.5">
            Seed Services or Topics (1 to 5, comma-separated or one per line) *
          </label>
          <textarea
            required
            rows={2}
            value={seedsText}
            onChange={(e) => setSeedsText(e.target.value)}
            placeholder="cafe, restaurant, deli, breakfast, catering"
            className="input-field font-mono text-xs"
          />
          <p className="text-xs text-[var(--text-tertiary)] mt-1.5">
            Expands live Google Autocomplete and Related Searches for your town,
            audits top-10 SERPs for weak competitors, and merges overlapping
            queries into non-cannibalizing page blueprints.
          </p>
        </div>

        {error && (
          <div className="p-3.5 bg-[var(--danger-soft)] border-2 border-[var(--danger)] text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end pt-2 border-t border-[var(--hairline)]">
          <button type="submit" disabled={running} className="btn-signal">
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            {running
              ? "Auditing demand & SERPs..."
              : "Find Page Opportunities"}
          </button>
        </div>
      </form>

      {/* Saved Sessions Ledger */}
      <div className="panel overflow-hidden">
        <div className="px-5 py-3.5 border-b-2 border-[var(--rule-hard)] bg-[var(--surface-2)] flex items-center justify-between">
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em]">
            Saved Research Sessions ({sessions.length})
          </span>
        </div>

        {sessions.length === 0 ? (
          <div className="p-10 text-center text-sm text-[var(--text-tertiary)]">
            No keyword research sessions saved yet. Enter 1-5 core services
            above to generate your first prioritized page roadmap.
          </div>
        ) : (
          <div className="divide-y divide-[var(--hairline)]">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 hover:bg-[var(--surface-2)] transition-colors"
              >
                <div className="min-w-0">
                  <Link
                    href={`/research/${s.id}`}
                    className="font-display text-base font-semibold text-[var(--text-primary)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1.5"
                  >
                    {s.title}
                    <ArrowUpRight className="w-4 h-4 opacity-60" />
                  </Link>
                  <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)] mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {s.location}
                    </span>
                    {s.businessName && <span>ENTITY: {s.businessName}</span>}
                    <span className="tabular-nums">
                      {s.keywordCount} TERMS · {s.rivalKeywordCount} RIVALS
                    </span>
                    <span>
                      {s.volumeSource === "dataforseo"
                        ? "DATAFORSEO VOLUMES"
                        : "GOOGLE DEMAND SIGNAL"}
                    </span>
                    <span>{new Date(s.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[var(--hairline-strong)] bg-[var(--surface-2)] font-mono text-xs tabular-nums">
                    <FileText className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <strong>{s.builtCount}</strong>/{s.clusterCount} BUILT
                  </span>
                  <Link
                    href={`/research/${s.id}`}
                    className="btn-primary !py-1.5 !px-3.5 !text-xs"
                  >
                    Open Plan
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleDeleteSession(s.id)}
                    className="btn-secondary btn-icon hover:!border-[var(--danger)] hover:!text-[var(--danger)]"
                    title="Delete session"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
