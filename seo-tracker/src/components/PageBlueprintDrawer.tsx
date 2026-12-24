"use client";

import { useEffect, useState } from "react";
import {
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { renderBlueprintMarkdown } from "@/lib/research/blueprint";
import type { BuildStatus, ResearchClusterRecord } from "@/lib/research/store";

interface PageBlueprintDrawerProps {
  cluster: ResearchClusterRecord | null;
  onClose: () => void;
  onUpdateStatus: (
    clusterId: number,
    patch: { buildStatus?: BuildStatus; publishedUrl?: string | null },
  ) => Promise<void>;
}

export function PageBlueprintDrawer({
  cluster,
  onClose,
  onUpdateStatus,
}: PageBlueprintDrawerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState(cluster?.publishedUrl ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPublishedUrl(cluster?.publishedUrl ?? "");
  }, [cluster?.id, cluster?.publishedUrl]);

  if (!cluster) return null;

  const bp = cluster.blueprint;

  function copyText(key: string, value: string) {
    void navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  function handleCopyMarkdown() {
    if (!cluster) return;
    const md = renderBlueprintMarkdown(cluster.title, cluster.blueprint, {
      demandScore: cluster.demandScore,
      difficultyScore: cluster.difficultyScore,
      opportunityScore: cluster.opportunityScore,
      monthlyVolume: cluster.totalMonthlyVolume,
      weakSignals: cluster.weakSerpSignals,
    });
    copyText("markdown", md);
  }

  async function handleStatusSave(nextStatus: BuildStatus) {
    if (!cluster) return;
    setSaving(true);
    try {
      await onUpdateStatus(cluster.id, {
        buildStatus: nextStatus,
        publishedUrl: publishedUrl.trim() || null,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/70" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-[var(--surface-1)] border-l-2 border-[var(--rule-hard)] h-full flex flex-col">
        <div className="px-6 py-5 border-b-2 border-[var(--rule-hard)] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="spec-label flex items-center gap-2">
              <span className="signal-square" />
              <span>SEO PAGE BLUEPRINT SPECIFICATION</span>
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-[var(--text-primary)] truncate mt-1">
              {cluster.title}
            </h2>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-tertiary)] mt-1 flex flex-wrap items-center gap-2">
              <span className="text-[var(--accent-ink)] font-semibold">
                {bp.slug}
              </span>
              <span>/</span>
              <span>OPP {cluster.opportunityScore}</span>
              <span>/</span>
              <span>DIFF {cluster.difficultyScore}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="btn-signal !py-1.5 !px-3.5 !text-xs"
            >
              {copiedKey === "markdown" ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === "markdown" ? "Copied Brief" : "Copy Markdown"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="btn-icon border border-[var(--hairline-strong)] text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
              aria-label="Close page blueprint"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Build Status */}
          <div className="panel-inset p-4 space-y-3">
            <div className="spec-label">01 / Build Status</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="grid grid-cols-3 border border-[var(--hairline-strong)]">
                {(["planned", "in_progress", "published"] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusSave(st)}
                      className={`py-2 px-2 font-mono text-[11px] uppercase border-l first:border-l-0 border-[var(--hairline-strong)] transition-colors ${
                        cluster.buildStatus === st
                          ? st === "published"
                            ? "bg-[var(--success-soft)] text-[var(--success)] font-semibold"
                            : "bg-[var(--ink-fill)] text-[var(--ink-on-fill)] font-semibold"
                          : "bg-[var(--surface-1)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {st === "in_progress" ? "Active" : st}
                    </button>
                  ),
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={publishedUrl}
                  onChange={(e) => setPublishedUrl(e.target.value)}
                  placeholder="https://site.ie/slug (optional)"
                  className="input-field !py-1.5 !text-xs font-mono"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleStatusSave(cluster.buildStatus)}
                  className="btn-secondary !py-1.5 !px-3 !text-xs shrink-0"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Save"}
                </button>
              </div>
            </div>
          </div>

          {/* Meta Tags */}
          <div className="panel p-4 space-y-3.5">
            <div className="spec-label border-b border-[var(--hairline)] pb-2">
              02 / Meta Tags &amp; Canonical URL
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase">
                <span className="text-[var(--text-tertiary)]">URL Slug</span>
                <button
                  type="button"
                  onClick={() => copyText("slug", bp.slug)}
                  className="text-[var(--accent-ink)] font-semibold hover:underline"
                >
                  {copiedKey === "slug" ? "COPIED" : "COPY"}
                </button>
              </div>
              <div className="px-3 py-2 bg-[var(--surface-2)] border border-[var(--hairline)] font-mono text-xs">
                {bp.slug}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase">
                <span className="text-[var(--text-tertiary)]">
                  SEO Title{" "}
                  <span className="text-[var(--success)] tabular-nums">
                    ({bp.seoTitleLength} CHARS)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText("title", bp.seoTitle)}
                  className="text-[var(--accent-ink)] font-semibold hover:underline"
                >
                  {copiedKey === "title" ? "COPIED" : "COPY"}
                </button>
              </div>
              <div className="px-3 py-2 bg-[var(--surface-2)] border border-[var(--hairline)] text-sm font-semibold">
                {bp.seoTitle}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between font-mono text-[11px] uppercase">
                <span className="text-[var(--text-tertiary)]">
                  Meta Description{" "}
                  <span className="text-[var(--success)] tabular-nums">
                    ({bp.metaDescriptionLength} CHARS)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText("meta", bp.metaDescription)}
                  className="text-[var(--accent-ink)] font-semibold hover:underline"
                >
                  {copiedKey === "meta" ? "COPIED" : "COPY"}
                </button>
              </div>
              <div className="px-3 py-2 bg-[var(--surface-2)] border border-[var(--hairline)] text-xs leading-relaxed text-[var(--text-secondary)]">
                {bp.metaDescription}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="px-3 py-2 bg-[var(--surface-2)] border border-[var(--hairline)]">
                <div className="spec-label">H1 Heading</div>
                <div className="text-sm font-semibold mt-0.5">{bp.h1}</div>
              </div>
              <div className="px-3 py-2 bg-[var(--surface-2)] border border-[var(--hairline)]">
                <div className="spec-label">Schema &amp; Length</div>
                <div className="font-mono text-xs font-medium mt-0.5">
                  {bp.schemaType} · {bp.wordCountTarget}
                </div>
              </div>
            </div>
          </div>

          {/* Section Outline */}
          <div className="panel p-4 space-y-2.5">
            <div className="spec-label flex items-center gap-1.5 border-b border-[var(--hairline)] pb-2">
              <Layers className="w-3.5 h-3.5" />
              03 / Recommended H2 Section Outline
            </div>
            <ol className="space-y-1.5 text-sm list-decimal list-inside">
              {bp.h2Sections.map((h2) => (
                <li key={h2} className="text-[13.5px]">
                  {h2}
                </li>
              ))}
            </ol>
          </div>

          {/* Keywords */}
          <div className="panel p-4 space-y-2.5">
            <div className="spec-label border-b border-[var(--hairline)] pb-2">
              04 / Target Keyword Cluster
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="px-2.5 py-1 font-mono text-xs font-semibold bg-[var(--ink-fill)] text-[var(--ink-on-fill)]">
                PRIMARY: {bp.primaryKeyword}
              </span>
              {bp.secondaryKeywords.map((kw) => (
                <span
                  key={kw}
                  className="px-2.5 py-1 font-mono text-xs bg-[var(--surface-2)] text-[var(--text-secondary)] border border-[var(--hairline)]"
                >
                  {kw}
                </span>
              ))}
            </div>
          </div>

          {/* FAQs */}
          {bp.faqs.length > 0 && (
            <div className="panel p-4 space-y-2">
              <div className="spec-label border-b border-[var(--hairline)] pb-2">
                05 / FAQ Questions to Answer
              </div>
              <ul className="space-y-1.5 text-xs text-[var(--text-secondary)] list-disc list-inside">
                {bp.faqs.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Top Competitors */}
          {cluster.topCompetitors.length > 0 && (
            <div className="panel p-4 space-y-3">
              <div className="spec-label flex items-center gap-1.5 border-b border-[var(--hairline)] pb-2">
                <Globe className="w-3.5 h-3.5" />
                06 / Live Top Google Results to Beat
              </div>

              {cluster.weakSerpSignals.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {cluster.weakSerpSignals.map((sig) => (
                    <span
                      key={sig}
                      className="inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)]"
                    >
                      <Sparkles className="w-3 h-3" />
                      {sig}
                    </span>
                  ))}
                </div>
              )}

              <div className="border border-[var(--hairline)] divide-y divide-[var(--hairline)]">
                {cluster.topCompetitors.map((comp) => (
                  <div
                    key={`${comp.rank}-${comp.url}`}
                    className="p-2.5 bg-[var(--surface-1)] flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        <span className="font-mono text-[var(--text-tertiary)] tabular-nums mr-2">
                          #{comp.rank}
                        </span>
                        {comp.title}
                      </div>
                      <a
                        href={comp.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] text-[var(--text-secondary)] underline hover:text-[var(--accent-ink)] inline-flex items-center gap-1 mt-0.5 truncate max-w-full"
                      >
                        {comp.domain}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                    {comp.isWeak && (
                      <span className="px-2 py-0.5 bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success)] font-mono text-[10px] uppercase shrink-0">
                        Beatable
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Checklist */}
          <div className="panel p-4 space-y-2">
            <div className="spec-label flex items-center gap-1.5 border-b border-[var(--hairline)] pb-2">
              <CheckSquare className="w-3.5 h-3.5" />
              07 / On-Page &amp; Internal Linking Checklist
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              {bp.internalLinkNotes}
            </p>
            <ul className="space-y-1.5 pt-1 text-xs text-[var(--text-secondary)]">
              {bp.checklist.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="signal-square mt-1" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
