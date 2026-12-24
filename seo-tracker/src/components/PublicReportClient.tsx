"use client";

import { Activity, ExternalLink, Globe, MapPin, Printer, Star } from "lucide-react";
import type { PublicReportPayload } from "@/lib/tracker/analytics";
import { DeltaBadge, RankBadge } from "./RankBadge";
import { TrendChart } from "./TrendChart";

export function PublicReportClient({ report }: { report: PublicReportPayload }) {
  const { business, kpis, keywords, trend, competitorMatrix } = report;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text-primary)] py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-[var(--hairline)] pb-5">
          <div>
            <div className="inline-flex items-center gap-2 text-xs text-[var(--accent-ink)] font-semibold uppercase tracking-wider">
              <Activity className="w-3.5 h-3.5" />
              Google Search &amp; Maps Ranking Report
            </div>
            <h1 className="text-2xl font-semibold tracking-tight mt-1">
              {report.label}
            </h1>
            <div className="text-sm text-[var(--text-secondary)] mt-1">
              {business.name} ({business.domain}) &middot;{" "}
              {business.defaultLocation}
            </div>
            <div className="text-xs text-[var(--text-tertiary)] mt-1">
              Last checked:{" "}
              {kpis.lastCheckedAt
                ? new Date(kpis.lastCheckedAt).toLocaleString()
                : "Not checked yet"}
            </div>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="btn-secondary no-print shrink-0"
          >
            <Printer className="w-4 h-4" />
            Print / Save PDF
          </button>
        </header>

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="panel p-4">
            <div className="text-xs text-[var(--text-tertiary)] flex items-center justify-between">
              <span>Tracked Keywords</span>
              <Globe className="w-4 h-4" />
            </div>
            <div className="text-2xl font-semibold tabular-nums mt-1.5">
              {kpis.keywordCount}
            </div>
          </div>

          <div className="panel p-4">
            <div className="text-xs text-[var(--text-tertiary)] flex items-center justify-between">
              <span>Avg Organic Rank</span>
              <Globe className="w-4 h-4 text-[var(--accent)]" />
            </div>
            <div className="text-2xl font-semibold tabular-nums mt-1.5">
              {kpis.organicAvgRank !== null ? `#${kpis.organicAvgRank}` : "--"}
            </div>
            <div className="text-xs text-[var(--text-tertiary)] mt-0.5 tabular-nums">
              {kpis.organicTop10Count} in Top 10 ({kpis.organicTop3Count} in Top 3)
            </div>
          </div>

          <div className="panel p-4">
            <div className="text-xs text-[var(--text-tertiary)] flex items-center justify-between">
              <span>Avg Google Maps</span>
              <MapPin className="w-4 h-4 text-[var(--success)]" />
            </div>
            <div className="text-2xl font-semibold tabular-nums mt-1.5">
              {kpis.mapsAvgRank !== null ? `#${kpis.mapsAvgRank}` : "--"}
            </div>
          </div>

          <div className="panel p-4">
            <div className="text-xs text-[var(--text-tertiary)] flex items-center justify-between">
              <span>Local 3-Pack Hits</span>
              <Star className="w-4 h-4 text-[var(--warning)]" />
            </div>
            <div className="text-2xl font-semibold tabular-nums mt-1.5 text-[var(--success)]">
              {kpis.localPackTop3Count}
            </div>
          </div>
        </div>

        {/* Trend Chart */}
        {trend.length > 0 && (
          <section className="panel p-5 space-y-3">
            <h2 className="text-base font-semibold">Ranking Trend</h2>
            <TrendChart data={trend} mode="ranks" height={260} />
          </section>
        )}

        {/* Keywords Table */}
        <section className="panel overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--hairline)] text-sm font-semibold">
            Keyword Rankings
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                  <th className="py-3 px-5 font-semibold">Keyword</th>
                  <th className="py-3 px-3 font-semibold text-center">Organic</th>
                  <th className="py-3 px-3 font-semibold text-center">Local 3-Pack</th>
                  <th className="py-3 px-3 font-semibold text-center">Google Maps</th>
                  <th className="py-3 px-5 font-semibold">Ranking Page</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hairline)] text-sm">
                {keywords.map((kw) => (
                  <tr key={kw.keywordId}>
                    <td className="py-3 px-5">
                      <div className="font-medium">{kw.term}</div>
                      <div className="text-xs text-[var(--text-tertiary)]">
                        {kw.location} &middot; {kw.device}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <RankBadge
                          rank={kw.organicRank}
                          checked={kw.organicChecked}
                          size="sm"
                        />
                        <DeltaBadge delta={kw.organicDelta} />
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <RankBadge
                        rank={kw.localPackRank}
                        checked={kw.organicChecked}
                        emptyLabel="Not in pack"
                        size="sm"
                      />
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <RankBadge
                          rank={kw.mapsRank}
                          checked={kw.mapsChecked}
                          size="sm"
                        />
                        <DeltaBadge delta={kw.mapsDelta} />
                      </div>
                    </td>
                    <td className="py-3 px-5 text-xs text-[var(--text-secondary)] max-w-[240px]">
                      {kw.organicUrl ? (
                        <a
                          href={kw.organicUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1 max-w-full"
                        >
                          <span className="truncate">{kw.organicUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0 no-print" />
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
        </section>

        {/* Competitor Comparison */}
        {competitorMatrix && competitorMatrix.competitors.length > 0 && (
          <section className="panel overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--hairline)] text-sm font-semibold">
              Local Competitor Comparison (Organic / Maps)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--hairline)] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                    <th className="py-3 px-5 font-semibold">Keyword</th>
                    <th className="py-3 px-3 font-semibold text-center">
                      {business.name}
                    </th>
                    {competitorMatrix.competitors.map((c) => (
                      <th
                        key={c.id}
                        className="py-3 px-3 font-semibold text-center"
                      >
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-xs tabular-nums">
                  {competitorMatrix.rows.map((row) => (
                    <tr key={row.keywordId}>
                      <td className="py-3 px-5 font-medium text-sm">
                        {row.term}
                      </td>
                      <td className="py-3 px-3 text-center font-semibold">
                        Org {row.self.organicRank ? `#${row.self.organicRank}` : "--"}{" "}
                        / Map {row.self.mapsRank ? `#${row.self.mapsRank}` : "--"}
                      </td>
                      {competitorMatrix.competitors.map((c) => {
                        const cell = row.byCompetitor[c.id];
                        return (
                          <td
                            key={c.id}
                            className="py-3 px-3 text-center text-[var(--text-secondary)]"
                          >
                            Org {cell?.organicRank ? `#${cell.organicRank}` : "--"}{" "}
                            / Map {cell?.mapsRank ? `#${cell.mapsRank}` : "--"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
