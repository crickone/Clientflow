"use client";

import { useEffect, useState } from "react";
import {
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Plus,
  Star,
  X,
} from "lucide-react";
import type { MapsEntry, OrganicEntry } from "@/lib/serp/types";
import type { TrendPoint } from "@/lib/tracker/analytics";
import type { CompetitorRecord } from "@/lib/tracker/store";
import { TrendChart } from "./TrendChart";

interface SnapshotPayload {
  id: number;
  term: string;
  location: string;
  countryCode: string;
  device: string;
  provider: string;
  fetchedAt: string;
  entries: OrganicEntry[] | MapsEntry[];
  localPack: MapsEntry[];
}

interface SerpInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  businessId: number;
  businessName: string;
  businessDomain: string;
  keywordId: number | null;
  keywordTerm: string;
  snapshotId: number | null;
  competitors: CompetitorRecord[];
  onTrackCompetitor: (input: {
    name: string;
    domain?: string | null;
    placeId?: string | null;
  }) => Promise<void>;
}

function normDomain(d?: string | null): string {
  if (!d) return "";
  return d
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

export function SerpInspectorDrawer({
  open,
  onClose,
  businessId,
  businessName,
  businessDomain,
  keywordId,
  keywordTerm,
  snapshotId,
  competitors,
  onTrackCompetitor,
}: SerpInspectorDrawerProps) {
  const [tab, setTab] = useState<"organic" | "maps">("organic");
  const [loading, setLoading] = useState(false);
  const [organicSnap, setOrganicSnap] = useState<SnapshotPayload | null>(null);
  const [mapsSnap, setMapsSnap] = useState<SnapshotPayload | null>(null);
  const [kwTrend, setKwTrend] = useState<TrendPoint[]>([]);
  const [trackingKey, setTrackingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !snapshotId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      fetch(`/api/snapshots/${snapshotId}`).then((r) =>
        r.ok ? r.json() : Promise.reject(new Error("Failed to load snapshot.")),
      ),
      keywordId
        ? fetch(`/api/businesses/${businessId}/history?keywordId=${keywordId}`).then(
            (r) => (r.ok ? r.json() : { series: [] }),
          )
        : Promise.resolve({ series: [] }),
    ])
      .then(([snapData, histData]) => {
        if (cancelled) return;
        setOrganicSnap(snapData.organicSnapshot ?? null);
        setMapsSnap(snapData.mapsSnapshot ?? null);
        setKwTrend(histData.series ?? []);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load SERP.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, snapshotId, businessId, keywordId]);

  if (!open) return null;

  const selfDom = normDomain(businessDomain);
  const compDomains = new Set(
    competitors.map((c) => normDomain(c.normalizedDomain || c.domain)).filter(Boolean),
  );
  const compNames = new Set(competitors.map((c) => c.name.toLowerCase()));

  function classifyEntry(domain?: string, title?: string) {
    const d = normDomain(domain);
    const t = (title || "").toLowerCase();
    if (
      (d && selfDom && (d === selfDom || d.endsWith(`.${selfDom}`))) ||
      (t && t === businessName.toLowerCase())
    ) {
      return "self" as const;
    }
    if ((d && compDomains.has(d)) || (t && compNames.has(t))) {
      return "competitor" as const;
    }
    return "other" as const;
  }

  async function handlePromote(item: {
    key: string;
    name: string;
    domain?: string | null;
    placeId?: string | null;
  }) {
    setTrackingKey(item.key);
    try {
      await onTrackCompetitor({
        name: item.name,
        domain: item.domain ?? null,
        placeId: item.placeId ?? null,
      });
    } finally {
      setTrackingKey(null);
    }
  }

  const organicEntries = (organicSnap?.entries ?? []) as OrganicEntry[];
  const localPackEntries = organicSnap?.localPack ?? [];
  const mapsEntries = (mapsSnap?.entries ?? []) as MapsEntry[];
  const metaSnap = organicSnap || mapsSnap;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/70" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-[var(--surface-1)] border-l-2 border-[var(--rule-hard)] h-full flex flex-col">
        <div className="px-6 py-5 border-b-2 border-[var(--rule-hard)] flex items-start justify-between gap-4 relative">
          <div className="min-w-0">
            <div className="spec-label flex items-center gap-2">
              <span className="signal-square" />
              <span>SERP SNAPSHOT INSPECTOR</span>
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)] truncate mt-1">
              {keywordTerm}
            </h2>
            {metaSnap && (
              <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)] mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{metaSnap.location}</span>
                <span>{metaSnap.device}</span>
                <span>{metaSnap.provider}</span>
                <span>{new Date(metaSnap.fetchedAt).toLocaleString()}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-icon border border-[var(--hairline-strong)] text-[var(--text-primary)] hover:bg-[var(--surface-2)] shrink-0"
            aria-label="Close SERP inspector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="py-20 flex items-center justify-center gap-2 font-mono text-xs uppercase tracking-wider text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading SERP snapshot...
            </div>
          ) : error ? (
            <div className="p-4 bg-[var(--danger-soft)] border-2 border-[var(--danger)] text-sm text-[var(--danger)]">
              {error}
            </div>
          ) : (
            <>
              {kwTrend.length > 0 && (
                <div className="panel-inset p-4">
                  <div className="spec-label mb-3">Keyword Rank Trajectory</div>
                  <TrendChart data={kwTrend} singleKeyword height={190} />
                </div>
              )}

              <div className="flex items-center border-b-2 border-[var(--rule-hard)]">
                <button
                  type="button"
                  onClick={() => setTab("organic")}
                  className={`px-4 py-2.5 font-mono text-xs uppercase tracking-wider inline-flex items-center gap-2 border-r border-[var(--hairline)] ${
                    tab === "organic"
                      ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                      : "bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Organic SERP ({organicEntries.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab("maps")}
                  className={`px-4 py-2.5 font-mono text-xs uppercase tracking-wider inline-flex items-center gap-2 ${
                    tab === "maps"
                      ? "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                      : "bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  Google Maps ({mapsEntries.length})
                </button>
              </div>

              {tab === "organic" ? (
                <div className="space-y-4">
                  {localPackEntries.length > 0 && (
                    <div className="panel-hard p-4 space-y-2.5">
                      <div className="corner-index" />
                      <div className="spec-label text-[var(--success)]">
                        Embedded Local 3-Pack
                      </div>
                      {localPackEntries.map((item, idx) => {
                        const cls = classifyEntry(item.domain, item.title);
                        return (
                          <div
                            key={`${item.rank}-${idx}`}
                            className={`p-3 border flex items-center justify-between gap-3 ${
                              cls === "self"
                                ? "bg-[var(--accent-soft)] border-[var(--accent)]"
                                : cls === "competitor"
                                  ? "bg-[var(--warning-soft)] border-[var(--warning)]"
                                  : "bg-[var(--surface-2)] border-[var(--hairline)]"
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-3">
                              <span className="font-mono text-xs font-bold tabular-nums w-7 text-center text-[var(--text-primary)]">
                                #{item.rank}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold truncate">
                                  {item.title}
                                  {cls === "self" && (
                                    <span className="ml-2 font-mono text-[10px] uppercase px-1.5 py-0.5 bg-[var(--accent)] text-[var(--accent-contrast)]">
                                      Target
                                    </span>
                                  )}
                                  {cls === "competitor" && (
                                    <span className="ml-2 font-mono text-[10px] uppercase px-1.5 py-0.5 border border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]">
                                      Rival
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[11px] text-[var(--text-tertiary)] flex items-center gap-2 mt-0.5">
                                  {item.rating !== null && item.rating !== undefined && (
                                    <span className="inline-flex items-center gap-0.5 tabular-nums text-[var(--warning)]">
                                      <Star className="w-3 h-3 fill-current" />
                                      {item.rating} ({item.reviewCount ?? 0})
                                    </span>
                                  )}
                                  {item.domain && <span>{item.domain}</span>}
                                </div>
                              </div>
                            </div>
                            {cls === "other" && (
                              <button
                                type="button"
                                disabled={trackingKey === `lp-${idx}`}
                                onClick={() =>
                                  handlePromote({
                                    key: `lp-${idx}`,
                                    name: item.title,
                                    domain: item.domain,
                                    placeId: item.placeId || item.cid,
                                  })
                                }
                                className="btn-secondary !py-1.5 !px-3 !text-xs shrink-0"
                              >
                                <Plus className="w-3 h-3" />
                                Track
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="border border-[var(--hairline)] divide-y divide-[var(--hairline)]">
                    {organicEntries.length === 0 ? (
                      <div className="text-sm text-[var(--text-tertiary)] py-8 text-center">
                        No organic snapshot recorded for this check.
                      </div>
                    ) : (
                      organicEntries.map((entry, idx) => {
                        const cls = classifyEntry(entry.domain, entry.title);
                        const trackId = `org-${idx}`;
                        return (
                          <div
                            key={`${entry.rank}-${idx}`}
                            className={`p-3.5 flex items-start justify-between gap-3 ${
                              cls === "self"
                                ? "bg-[var(--accent-soft)] border-l-[3px] border-l-[var(--accent)]"
                                : cls === "competitor"
                                  ? "bg-[var(--warning-soft)] border-l-[3px] border-l-[var(--warning)]"
                                  : "bg-[var(--surface-1)]"
                            }`}
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <span className="font-mono text-xs font-bold tabular-nums w-8 pt-0.5 text-[var(--text-tertiary)] shrink-0">
                                #{entry.rank}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-[var(--text-primary)] leading-snug">
                                  {entry.title}
                                  {cls === "self" && (
                                    <span className="ml-2 font-mono text-[10px] uppercase px-1.5 py-0.5 bg-[var(--accent)] text-[var(--accent-contrast)]">
                                      Target
                                    </span>
                                  )}
                                  {cls === "competitor" && (
                                    <span className="ml-2 font-mono text-[10px] uppercase px-1.5 py-0.5 border border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]">
                                      Rival
                                    </span>
                                  )}
                                </div>
                                <a
                                  href={entry.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="font-mono text-[11px] text-[var(--text-secondary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1 mt-0.5 break-all"
                                >
                                  {entry.url}
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                                {entry.snippet && (
                                  <p className="text-xs text-[var(--text-secondary)] mt-1 line-clamp-2">
                                    {entry.snippet}
                                  </p>
                                )}
                              </div>
                            </div>
                            {cls === "other" && entry.domain && (
                              <button
                                type="button"
                                disabled={trackingKey === trackId}
                                onClick={() =>
                                  handlePromote({
                                    key: trackId,
                                    name: entry.domain,
                                    domain: entry.domain,
                                  })
                                }
                                className="btn-secondary !py-1.5 !px-3 !text-xs shrink-0"
                              >
                                <Plus className="w-3 h-3" />
                                Track
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <div className="border border-[var(--hairline)] divide-y divide-[var(--hairline)]">
                  {mapsEntries.length === 0 ? (
                    <div className="text-sm text-[var(--text-tertiary)] py-8 text-center">
                      No Google Maps snapshot recorded for this check.
                    </div>
                  ) : (
                    mapsEntries.map((entry, idx) => {
                      const cls = classifyEntry(entry.domain, entry.title);
                      const trackId = `maps-${idx}`;
                      return (
                        <div
                          key={`${entry.rank}-${idx}`}
                          className={`p-3.5 flex items-start justify-between gap-3 ${
                            cls === "self"
                              ? "bg-[var(--accent-soft)] border-l-[3px] border-l-[var(--accent)]"
                              : cls === "competitor"
                                ? "bg-[var(--warning-soft)] border-l-[3px] border-l-[var(--warning)]"
                                : "bg-[var(--surface-1)]"
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <span className="font-mono text-xs font-bold tabular-nums w-8 pt-0.5 text-[var(--text-tertiary)] shrink-0">
                              #{entry.rank}
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[var(--text-primary)]">
                                {entry.title}
                                {cls === "self" && (
                                  <span className="ml-2 font-mono text-[10px] uppercase px-1.5 py-0.5 bg-[var(--accent)] text-[var(--accent-contrast)]">
                                    Target
                                  </span>
                                )}
                                {cls === "competitor" && (
                                  <span className="ml-2 font-mono text-[10px] uppercase px-1.5 py-0.5 border border-[var(--warning)] bg-[var(--warning-soft)] text-[var(--warning)]">
                                    Rival
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1">
                                {entry.rating !== null && entry.rating !== undefined && (
                                  <span className="inline-flex items-center gap-0.5 text-[var(--warning)] tabular-nums">
                                    <Star className="w-3 h-3 fill-current" />
                                    {entry.rating} ({entry.reviewCount ?? 0} reviews)
                                  </span>
                                )}
                                {entry.url ? (
                                  <a
                                    href={entry.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[var(--text-primary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1 break-all"
                                  >
                                    {entry.url}
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                  </a>
                                ) : (
                                  entry.domain && <span>{entry.domain}</span>
                                )}
                                {entry.category && (
                                  <span className="px-1.5 py-0.2 bg-[var(--surface-2)] border border-[var(--hairline)] text-[10px] uppercase">
                                    {entry.category}
                                  </span>
                                )}
                                {entry.address && (
                                  <span className="text-[var(--text-tertiary)]">
                                    {entry.address}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          {cls === "other" && (
                            <button
                              type="button"
                              disabled={trackingKey === trackId}
                              onClick={() =>
                                handlePromote({
                                  key: trackId,
                                  name: entry.title,
                                  domain: entry.domain,
                                  placeId: entry.placeId || entry.cid,
                                })
                              }
                              className="btn-secondary !py-1.5 !px-3 !text-xs shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                              Track
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
