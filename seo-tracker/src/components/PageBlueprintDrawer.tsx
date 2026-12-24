"use client";

import { useState } from "react";
import {
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  FileText,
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
      <div className="fixed inset-0 bg-black/75" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-[var(--surface-1)] border-l border-[var(--hairline-strong)] h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-[var(--hairline)] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs uppercase tracking-wider text-[var(--accent-ink)] font-semibold flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5" />
              SEO Page Blueprint
            </div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)] truncate mt-0.5">
              {cluster.title}
            </h2>
            <div className="text-xs text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-[var(--accent-ink)]">
                {bp.slug}
              </span>
              <span>&middot;</span>
              <span>Opportunity {cluster.opportunityScore}/100</span>
              <span>&middot;</span>
              <span>Difficulty {cluster.difficultyScore}/100</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="btn-primary !py-1.5 !px-3 !text-xs"
            >
              {copiedKey === "markdown" ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === "markdown" ? "Copied Brief" : "Copy Markdown Brief"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
              aria-label="Close page blueprint"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Build Status Tracker */}
          <div className="panel-inset p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Page Build Status
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex items-center gap-1.5">
                {(["planned", "in_progress", "published"] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusSave(st)}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium capitalize border transition-colors ${
                        cluster.buildStatus === st
                          ? st === "published"
                            ? "bg-[var(--success-soft)] text-[var(--success)] border-[rgba(63,185,80,0.4)]"
                            : st === "in_progress"
                              ? "bg-[var(--warning-soft)] text-[var(--warning)] border-[rgba(229,180,73,0.4)]"
                              : "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[rgba(91,149,255,0.4)]"
                          : "bg-[var(--surface-1)] text-[var(--text-secondary)] border-[var(--hairline)]"
                      }`}
                    >
                      {st.replace("_", " ")}
                    </button>
                  ),
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={publishedUrl}
                  onChange={(e) => setPublishedUrl(e.target.value)}
                  placeholder="https://site.ie/page-slug (optional)"
                  className="input-field !py-1.5 !text-xs"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleStatusSave(cluster.buildStatus)}
                  className="btn-secondary !py-1.5 !px-2.5 !text-xs shrink-0"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Save"}
                </button>
              </div>
            </div>
          </div>

          {/* Meta Tags */}
          <div className="panel-inset p-4 space-y-3.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Meta Tags &amp; URL
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">
                  Target URL Slug
                </span>
                <button
                  type="button"
                  onClick={() => copyText("slug", bp.slug)}
                  className="text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1"
                >
                  {copiedKey === "slug" ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="px-3 py-2 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)] font-mono text-xs text-[var(--text-primary)]">
                {bp.slug}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">
                  SEO Title{" "}
                  <span className="text-[var(--success)] tabular-nums">
                    ({bp.seoTitleLength} chars)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText("title", bp.seoTitle)}
                  className="text-[var(--accent-ink)] hover:underline"
                >
                  {copiedKey === "title" ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="px-3 py-2 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)] text-sm font-medium text-[var(--text-primary)]">
                {bp.seoTitle}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">
                  Meta Description{" "}
                  <span className="text-[var(--success)] tabular-nums">
                    ({bp.metaDescriptionLength} chars)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText("meta", bp.metaDescription)}
                  className="text-[var(--accent-ink)] hover:underline"
                >
                  {copiedKey === "meta" ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="px-3 py-2 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)] text-xs leading-relaxed text-[var(--text-secondary)]">
                {bp.metaDescription}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
              <div className="px-3 py-2 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)]">
                <div className="text-[var(--text-tertiary)]">H1 Heading</div>
                <div className="font-medium mt-0.5">{bp.h1}</div>
              </div>
              <div className="px-3 py-2 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)]">
                <div className="text-[var(--text-tertiary)]">
                  Schema &amp; Target Length
                </div>
                <div className="font-medium mt-0.5">
                  {bp.schemaType} &middot; {bp.wordCountTarget}
                </div>
              </div>
            </div>
          </div>

          {/* Section Outline */}
          <div className="panel-inset p-4 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              Recommended H2 Section Structure
            </div>
            <ol className="space-y-1.5 text-sm text-[var(--text-primary)] list-decimal list-inside">
              {bp.h2Sections.map((h2) => (
                <li key={h2} className="text-[13.5px]">
                  {h2}
                </li>
              ))}
            </ol>
          </div>

          {/* Keywords to target */}
          <div className="panel-inset p-4 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
              Keywords Targeted on This Page
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent-ink)] border border-[rgba(91,149,255,0.35)]">
                Primary: {bp.primaryKeyword}
              </span>
              {bp.secondaryKeywords.map((kw) => (
                <span
                  key={kw}
                  className="px-2.5 py-1 rounded-md text-xs bg-[var(--surface-1)] text-[var(--text-secondary)] border border-[var(--hairline)]"
                >
                  {kw}
                </span>
              ))}
            </div>
          </div>

          {/* FAQs */}
          {bp.faqs.length > 0 && (
            <div className="panel-inset p-4 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                FAQ Questions to Answer
              </div>
              <ul className="space-y-1.5 text-xs text-[var(--text-secondary)] list-disc list-inside">
                {bp.faqs.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Weak SERP Signals & Top Competitors */}
          {cluster.topCompetitors.length > 0 && (
            <div className="panel-inset p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                Live Top Google Results to Beat
              </div>

              {cluster.weakSerpSignals.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {cluster.weakSerpSignals.map((sig) => (
                    <span
                      key={sig}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--success-soft)] text-[var(--success)] border border-[rgba(63,185,80,0.3)]"
                    >
                      <Sparkles className="w-3 h-3" />
                      {sig}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                {cluster.topCompetitors.map((comp) => (
                  <div
                    key={`${comp.rank}-${comp.url}`}
                    className="p-2.5 rounded-lg bg-[var(--surface-1)] border border-[var(--hairline)] flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)] truncate">
                        <span className="text-[var(--text-tertiary)] tabular-nums mr-2">
                          #{comp.rank}
                        </span>
                        {comp.title}
                      </div>
                      <a
                        href={comp.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1 mt-0.5 truncate max-w-full"
                      >
                        {comp.domain}
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                    {comp.isWeak && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--success)] text-[10px] font-semibold shrink-0">
                        Beatable
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* On-Page Checklist */}
          <div className="panel-inset p-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)] flex items-center gap-1.5">
              <CheckSquare className="w-3.5 h-3.5" />
              On-Page &amp; Internal Linking Checklist
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              {bp.internalLinkNotes}
            </p>
            <ul className="space-y-1.5 pt-1 text-xs text-[var(--text-secondary)]">
              {bp.checklist.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-1.5 shrink-0" />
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
