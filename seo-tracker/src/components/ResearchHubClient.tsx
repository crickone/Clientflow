"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowUpRight,
  FileText,
  Lightbulb,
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
      setError("Enter 1 to 5 seed services or topics (e.g. cafe, restaurant, deli, breakfast).");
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
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Keyword Research &amp; Page Planner
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1">
          Discover what local customers actually search on Google, separate
          competitor brand searches, spot weak SERPs, and generate copy-ready
          SEO page blueprints. Using <strong>{providerLabel}</strong>.
        </p>
      </div>

      {activeProvider === "demo" && (
        <div className="px-4 py-3 rounded-xl bg-[var(--warning-soft)] border border-[rgba(229,180,73,0.35)] text-xs text-[var(--warning)]">
          <strong>Demo Mode active — simulated keyword suggestions only.</strong>{" "}
          Add Serper.dev or DataForSEO credentials in{" "}
          <code>seo-tracker/.env.local</code> for live Google Autocomplete and
          SERP opportunity audits.
        </div>
      )}

      {/* New Research Form */}
      <form onSubmit={handleRunResearch} className="panel p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Lightbulb className="w-4 h-4 text-[var(--accent)]" />
          Start New Research Session
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
          <div className="md:col-span-2">
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Link to Tracked Business (optional — enables Content Gap detection)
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
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              Target Town / City *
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
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">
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
          <p className="text-[11px] text-[var(--text-tertiary)] mt-1">
            We automatically localize each seed to your town, expand real Google
            Autocomplete + Related Searches, audit top-10 Google SERPs for weak
            competitors, and group terms into non-cannibalizing page blueprints.
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-[var(--danger-soft)] border border-[rgba(248,81,73,0.3)] text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end">
          <button type="submit" disabled={running} className="btn-primary">
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            {running
              ? "Discovering keywords & auditing SERPs..."
              : "Find Page Opportunities"}
          </button>
        </div>
      </form>

      {/* Saved Research Sessions */}
      <div className="panel overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--hairline)] flex items-center justify-between">
          <div className="text-sm font-semibold">
            Saved Research Sessions ({sessions.length})
          </div>
        </div>

        {sessions.length === 0 ? (
          <div className="p-10 text-center text-sm text-[var(--text-tertiary)]">
            No keyword research sessions saved yet. Enter 1-5 core services
            above to generate your first prioritized page plan.
          </div>
        ) : (
          <div className="divide-y divide-[var(--hairline)]">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-[var(--surface-2)]/50 transition-colors"
              >
                <div className="min-w-0">
                  <Link
                    href={`/research/${s.id}`}
                    className="font-medium text-[var(--text-primary)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1"
                  >
                    {s.title}
                    <ArrowUpRight className="w-3.5 h-3.5 opacity-60" />
                  </Link>
                  <div className="text-xs text-[var(--text-tertiary)] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {s.location}
                    </span>
                    {s.businessName && <span>Linked: {s.businessName}</span>}
                    <span className="tabular-nums">
                      {s.keywordCount} keywords &middot; {s.rivalKeywordCount}{" "}
                      rival brands
                    </span>
                    <span>
                      {s.volumeSource === "dataforseo"
                        ? "DataForSEO Monthly Volume"
                        : "Google Demand Signal"}
                    </span>
                    <span>{new Date(s.createdAt).toLocaleDateString()}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--surface-2)] border border-[var(--hairline)] text-xs tabular-nums">
                    <FileText className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>
                      <strong>{s.builtCount}</strong>/{s.clusterCount} pages
                      built
                    </span>
                  </span>
                  <Link
                    href={`/research/${s.id}`}
                    className="btn-secondary !py-1.5 !px-3 !text-xs"
                  >
                    Open Plan
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleDeleteSession(s.id)}
                    className="btn-secondary !py-1.5 !px-2 !text-xs hover:!text-[var(--danger)]"
                    title="Delete session"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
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
