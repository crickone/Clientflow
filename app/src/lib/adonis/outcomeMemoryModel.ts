/**
 * Closed-loop Outcome Memory model for Adonis ("What converts at your studio").
 *
 * Pure, dependency-free 60-day analyzer over `adonis_actions` rows:
 *  - Aggregates verified booking/payment conversions per routine.
 *  - Extracts PII-redacted winning message snippets that drove verified bookings.
 *  - Flags high-dismissal routines so Adonis tightens proposals over time.
 *  - Formats a concise, strictly-bounded prompt section injected into
 *    `composeAgentSystem` before `SAFETY_RAILS`.
 */

import { redactPii } from "./editLearningModel";
import {
  isProactiveDomain,
  PROACTIVE_DOMAINS,
  proactiveDomainLabel,
  type ProactiveDomain,
} from "./proactiveModel";

export const OUTCOME_MEMORY_WINDOW_DAYS = 60;
const OUTCOME_WINDOW_MS = OUTCOME_MEMORY_WINDOW_DAYS * 86_400_000;
const MAX_WINNING_EXAMPLES = 5;
const MAX_SNIPPET_CHARS = 220;
const AVOID_MIN_DECIDED = 4;
const AVOID_MIN_DISMISS_RATE = 0.4;

const EXECUTED_STATUSES = new Set(["approved", "edited_approved", "auto_executed"]);

export interface OutcomeActionLike {
  id: number;
  domain: string;
  status: string;
  title: string;
  previewText: string;
  editedText?: string | null;
  verifiedValueCents?: number | null;
  verifiedReason?: string | null;
  verifiedAt?: number | null;
  createdAt: number;
  executedAt?: number | null;
}

export interface RoutineOutcomeStat {
  domain: ProactiveDomain;
  label: string;
  executed: number;
  verifiedCount: number;
  verifiedValueCents: number;
  conversionRate: number;
  dismissedCount: number;
  dismissRate: number;
}

export interface WinningMessageExample {
  id: number;
  domain: ProactiveDomain;
  label: string;
  messageSnippet: string;
  verifiedValueCents: number;
  verifiedReason: string;
  verifiedAt: number;
}

export interface AvoidPatternItem {
  domain: ProactiveDomain;
  label: string;
  dismissedCount: number;
  totalDecided: number;
  dismissRate: number;
  note: string;
}

export interface OutcomeMemorySummary {
  windowDays: number;
  totalExecuted: number;
  totalVerifiedCount: number;
  totalVerifiedValueCents: number;
  routineStats: RoutineOutcomeStat[];
  winningExamples: WinningMessageExample[];
  avoidPatterns: AvoidPatternItem[];
}

export const EMPTY_OUTCOME_MEMORY: OutcomeMemorySummary = {
  windowDays: OUTCOME_MEMORY_WINDOW_DAYS,
  totalExecuted: 0,
  totalVerifiedCount: 0,
  totalVerifiedValueCents: 0,
  routineStats: [],
  winningExamples: [],
  avoidPatterns: [],
};

/** Remove internal anti-double-claim tags like `[ref:appt:42]` from verified reasons. */
export function cleanVerifiedReason(reason: string | null | undefined): string {
  if (!reason) return "Verified booking";
  const cleaned = reason.replace(/\s*\[ref:[^\]]+\]/gi, "").replace(/\s+/g, " ").trim();
  return cleaned || "Verified booking";
}

function cleanSnippet(raw: string): string {
  const redacted = redactPii(raw).replace(/\s+/g, " ").trim();
  if (redacted.length <= MAX_SNIPPET_CHARS) return redacted;
  return redacted.slice(0, MAX_SNIPPET_CHARS - 3).trimEnd() + "...";
}

function formatEur(cents: number): string {
  const whole = Math.round(cents / 100);
  return `EUR ${whole.toLocaleString("en-IE")}`;
}

export function buildOutcomeMemory(
  rows: OutcomeActionLike[],
  nowMs = Date.now(),
): OutcomeMemorySummary {
  const cutoff = nowMs - OUTCOME_WINDOW_MS;

  const buckets = new Map<
    ProactiveDomain,
    { executed: number; verifiedCount: number; verifiedValueCents: number; dismissedCount: number }
  >();
  for (const domain of PROACTIVE_DOMAINS) {
    buckets.set(domain, { executed: 0, verifiedCount: 0, verifiedValueCents: 0, dismissedCount: 0 });
  }

  const rawWinners: WinningMessageExample[] = [];

  for (const row of rows) {
    if (!isProactiveDomain(row.domain)) continue;
    const stamp = row.executedAt ?? row.createdAt;
    if (stamp < cutoff) continue;

    const bucket = buckets.get(row.domain)!;
    if (EXECUTED_STATUSES.has(row.status)) {
      bucket.executed += 1;
      const val = typeof row.verifiedValueCents === "number" ? row.verifiedValueCents : 0;
      if (val > 0 && row.verifiedAt != null) {
        bucket.verifiedCount += 1;
        bucket.verifiedValueCents += val;

        const sentText = (row.editedText?.trim() || row.previewText?.trim() || "").trim();
        if (sentText && row.domain !== "ad_budget_shift") {
          rawWinners.push({
            id: row.id,
            domain: row.domain,
            label: proactiveDomainLabel(row.domain),
            messageSnippet: cleanSnippet(sentText),
            verifiedValueCents: val,
            verifiedReason: cleanVerifiedReason(row.verifiedReason),
            verifiedAt: row.verifiedAt,
          });
        }
      }
    } else if (row.status === "dismissed") {
      bucket.dismissedCount += 1;
    }
  }

  const routineStats: RoutineOutcomeStat[] = [];
  const avoidPatterns: AvoidPatternItem[] = [];
  let totalExecuted = 0;
  let totalVerifiedCount = 0;
  let totalVerifiedValueCents = 0;

  for (const domain of PROACTIVE_DOMAINS) {
    const b = buckets.get(domain)!;
    totalExecuted += b.executed;
    totalVerifiedCount += b.verifiedCount;
    totalVerifiedValueCents += b.verifiedValueCents;

    const totalDecided = b.executed + b.dismissedCount;
    if (totalDecided === 0) continue;

    const conversionRate = b.executed > 0 ? b.verifiedCount / b.executed : 0;
    const dismissRate = totalDecided > 0 ? b.dismissedCount / totalDecided : 0;
    const label = proactiveDomainLabel(domain);

    routineStats.push({
      domain,
      label,
      executed: b.executed,
      verifiedCount: b.verifiedCount,
      verifiedValueCents: b.verifiedValueCents,
      conversionRate,
      dismissedCount: b.dismissedCount,
      dismissRate,
    });

    if (totalDecided >= AVOID_MIN_DECIDED && dismissRate >= AVOID_MIN_DISMISS_RATE) {
      const pct = Math.round(dismissRate * 100);
      avoidPatterns.push({
        domain,
        label,
        dismissedCount: b.dismissedCount,
        totalDecided,
        dismissRate,
        note: `Dismissed ${pct}% of the time (${b.dismissedCount} of ${totalDecided}) — keep proposals tighter and focus on higher-intent targets.`,
      });
    }
  }

  routineStats.sort(
    (a, b) =>
      b.verifiedValueCents - a.verifiedValueCents ||
      b.verifiedCount - a.verifiedCount ||
      b.executed - a.executed,
  );
  avoidPatterns.sort((a, b) => b.dismissRate - a.dismissRate || b.dismissedCount - a.dismissedCount);

  // Deduplicate winning message snippets while keeping highest verified value / most recent.
  rawWinners.sort((a, b) => b.verifiedValueCents - a.verifiedValueCents || b.verifiedAt - a.verifiedAt);
  const seenSnippets = new Set<string>();
  const winningExamples: WinningMessageExample[] = [];
  for (const ex of rawWinners) {
    const key = ex.messageSnippet.toLowerCase();
    if (seenSnippets.has(key)) continue;
    seenSnippets.add(key);
    winningExamples.push(ex);
    if (winningExamples.length >= MAX_WINNING_EXAMPLES) break;
  }

  return {
    windowDays: OUTCOME_MEMORY_WINDOW_DAYS,
    totalExecuted,
    totalVerifiedCount,
    totalVerifiedValueCents,
    routineStats,
    winningExamples,
    avoidPatterns,
  };
}

/**
 * Compact prompt section injected into `composeAgentSystem` strictly before
 * `SAFETY_RAILS`. Returns `""` when there are no verified outcomes or strong
 * dismissal patterns yet so new studios pay zero prompt overhead.
 */
export function formatOutcomeMemoryPromptSection(summary: OutcomeMemorySummary): string {
  const winningRoutines = summary.routineStats.filter((r) => r.verifiedCount > 0);
  if (winningRoutines.length === 0 && summary.winningExamples.length === 0 && summary.avoidPatterns.length === 0) {
    return "";
  }

  const lines: string[] = [
    `\n\n=== WHAT CONVERTS AT THIS STUDIO (VERIFIED ${summary.windowDays}-DAY OUTCOMES) ===`,
    "Use these verified real-world results from this studio to sharpen future drafts and prioritisation:",
  ];

  if (winningRoutines.length > 0) {
    for (const r of winningRoutines.slice(0, 4)) {
      const pct = Math.round(r.conversionRate * 100);
      lines.push(
        `- ${r.label}: ${r.verifiedCount} verified ${r.verifiedCount === 1 ? "booking" : "bookings"} (${formatEur(r.verifiedValueCents)}) from ${r.executed} sent (${pct}% verified conversion).`,
      );
    }
  }

  if (summary.winningExamples.length > 0) {
    lines.push(
      "Messages that led to verified bookings (match their brevity, tone, and call-to-action — never reuse old names or dates):",
    );
    for (const ex of summary.winningExamples.slice(0, 4)) {
      lines.push(`- [${ex.label} | ${ex.verifiedReason}, ${formatEur(ex.verifiedValueCents)}]: "${ex.messageSnippet}"`);
    }
  }

  if (summary.avoidPatterns.length > 0) {
    lines.push("Routines the team frequently dismisses (be more selective and concise here):");
    for (const av of summary.avoidPatterns.slice(0, 3)) {
      lines.push(`- ${av.label}: ${av.note}`);
    }
  }

  return lines.join("\n");
}
