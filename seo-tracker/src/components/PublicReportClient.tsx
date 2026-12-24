"use client";

import { ExternalLink, Printer } from "lucide-react";
import type { PublicReportPayload } from "@/lib/tracker/analytics";
import { DeltaBadge, RankBadge } from "./RankBadge";
import { TrendChart } from "./TrendChart";
import { WalsheLogo } from "./WalsheLogo";

export function PublicReportClient({ report }: { report: PublicReportPayload }) {
  const { business, kpis, keywords, trend, competitorMatrix } = report;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text-primary)] py-10 px-4 sm:px-6 lg:px-10">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Institutional Swiss Report Header */}
        <header className="space-y-5">
          <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-4">
            <WalsheLogo variant="lockup" className="h-[24px] w-auto" />
            <div className="flex items-center gap-4">
              <span className="spec-label hidden sm:inline">
                SEARCH AUTHORITY DOSSIER
              </span>
              <button
                type="button"
                onClick={() => window.print()}
                className="btn-primary no-print"
              >
                <Printer className="w-4 h-4" />
                Print / Save PDF
              </button>
            </div>
          </div>

          <div className="border-b-2 border-[var(--rule-hard)] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="spec-label flex items-center gap-2 mb-2">
                <span className="signal-square" />
                <span>GOOGLE ORGANIC · LOCAL PACK · GOOGLE MAPS</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.08]">
                {report.label}
              </h1>
              <div className="text-sm text-[var(--text-secondary)] mt-2">
                {business.name} ({business.domain}) &middot;{" "}
                {business.defaultLocation}
              </div>
            </div>
            <div className="font-mono text-xs text-[var(--text-tertiary)] tabular-nums sm:text-right">
              <div>LAST AUDITED</div>
              <div className="text-[var(--text-primary)] font-medium mt-0.5">
                {kpis.lastCheckedAt
                  ? new Date(kpis.lastCheckedAt).toLocaleString()
                  : "Pending"}
              </div>
            </div>
          </div>
        </header>

        {/* KPI Ledger Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-2 border-[var(--rule-hard)] bg-[var(--surface-1)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--hairline)]">
          <div className="p-5 relative">
            <div className="spec-label">01 / Tracked Keywords</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
              {kpis.keywordCount}
            </div>
          </div>

          <div className="p-5">
            <div className="spec-label">02 / Avg Organic</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
              {kpis.organicAvgRank !== null ? `#${kpis.organicAvgRank}` : "--"}
            </div>
            <div className="font-mono text-[11px] text-[var(--text-tertiary)] mt-1 tabular-nums">
              {kpis.organicTop10Count} TOP 10 · {kpis.organicTop3Count} TOP 3
            </div>
          </div>

          <div className="p-5">
            <div className="spec-label">03 / Avg Google Maps</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight">
              {kpis.mapsAvgRank !== null ? `#${kpis.mapsAvgRank}` : "--"}
            </div>
          </div>

          <div className="p-5 relative">
            <div className="corner-index" />
            <div className="spec-label">04 / Local 3-Pack</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-2 tracking-tight text-[var(--success)]">
              {kpis.localPackTop3Count}
            </div>
          </div>
        </div>

        {/* Trajectory Chart */}
        {trend.length > 0 && (
          <section className="panel p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3">
              <h2 className="text-lg font-semibold tracking-tight">
                Ranking Trajectory
              </h2>
              <span className="spec-label">INVERTED AXIS (#1 AT TOP)</span>
            </div>
            <TrendChart data={trend} mode="ranks" height={260} />
          </section>
        )}

        {/* Keywords Table */}
        <section className="panel overflow-hidden">
          <div className="px-5 py-3.5 border-b-2 border-[var(--rule-hard)] flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider font-mono">
              Keyword Ranking Ledger
            </h2>
            <span className="spec-label tabular-nums">
              {keywords.length} TERMS
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--hairline)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                  <th className="py-3 px-5 font-medium">Keyword</th>
                  <th className="py-3 px-3 font-medium text-center">Organic</th>
                  <th className="py-3 px-3 font-medium text-center">Local 3-Pack</th>
                  <th className="py-3 px-3 font-medium text-center">Google Maps</th>
                  <th className="py-3 px-5 font-medium">Ranking URL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hairline)] text-sm">
                {keywords.map((kw) => (
                  <tr key={kw.keywordId}>
                    <td className="py-3.5 px-5">
                      <div className="font-medium">{kw.term}</div>
                      <div className="font-mono text-[11px] text-[var(--text-tertiary)] uppercase mt-0.5">
                        {kw.location} &middot; {kw.device}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <div className="inline-flex flex-col items-center gap-1">
                        <RankBadge
                          rank={kw.organicRank}
                          checked={kw.organicChecked}
                          size="sm"
                        />
                        <DeltaBadge delta={kw.organicDelta} />
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <RankBadge
                        rank={kw.localPackRank}
                        checked={kw.organicChecked}
                        emptyLabel="NONE"
                        size="sm"
                      />
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <div className="inline-flex flex-col items-center gap-1">
                        <RankBadge
                          rank={kw.mapsRank}
                          checked={kw.mapsChecked}
                          size="sm"
                        />
                        <DeltaBadge delta={kw.mapsDelta} />
                      </div>
                    </td>
                    <td className="py-3.5 px-5 text-xs font-mono max-w-[260px]">
                      {kw.organicUrl ? (
                        <a
                          href={kw.organicUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--text-primary)] underline decoration-[var(--hairline-strong)] hover:text-[var(--accent-ink)] inline-flex items-center gap-1 max-w-full"
                        >
                          <span className="truncate">{kw.organicUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0 no-print" />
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
        </section>

        {/* Competitor Comparison */}
        {competitorMatrix && competitorMatrix.competitors.length > 0 && (
          <section className="panel overflow-hidden">
            <div className="px-5 py-3.5 border-b-2 border-[var(--rule-hard)] flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider font-mono">
                Local Competitor Matrix (Organic / Maps)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--hairline)] bg-[var(--surface-2)] font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--text-tertiary)]">
                    <th className="py-3 px-5 font-medium">Keyword</th>
                    <th className="py-3 px-3 font-medium text-center text-[var(--text-primary)]">
                      {business.name}
                    </th>
                    {competitorMatrix.competitors.map((c) => (
                      <th key={c.id} className="py-3 px-3 font-medium text-center">
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--hairline)] text-xs font-mono tabular-nums">
                  {competitorMatrix.rows.map((row) => (
                    <tr key={row.keywordId}>
                      <td className="py-3 px-5 font-sans font-medium text-sm">
                        {row.term}
                      </td>
                      <td className="py-3 px-3 text-center font-semibold">
                        ORG {row.self.organicRank ? `#${row.self.organicRank}` : "--"}{" "}
                        / MAP {row.self.mapsRank ? `#${row.self.mapsRank}` : "--"}
                      </td>
                      {competitorMatrix.competitors.map((c) => {
                        const cell = row.byCompetitor[c.id];
                        return (
                          <td
                            key={c.id}
                            className="py-3 px-3 text-center text-[var(--text-secondary)]"
                          >
                            ORG {cell?.organicRank ? `#${cell.organicRank}` : "--"}{" "}
                            / MAP {cell?.mapsRank ? `#${cell.mapsRank}` : "--"}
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

        <footer className="pt-4 border-t border-[var(--hairline)] flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--text-tertiary)]">
          <span>WALSHE &amp; CO. · BRAND · WEB SYSTEMS · SEARCH AUTHORITY</span>
          <span>GENERATED {new Date(report.generatedAt).toISOString().slice(0, 10)}</span>
        </footer>
      </div>
    </div>
  );
}
