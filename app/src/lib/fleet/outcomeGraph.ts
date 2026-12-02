import type { VerticalPackId } from "@/lib/verticals/packs";

/** Minimum distinct tenants required before publishing any vertical cohort benchmark. */
export const MIN_COHORT_TENANTS = 5;

export interface TenantOutcomeSample {
  verticalId: VerticalPackId;
  /** Lead-to-booking conversion rate (0..1). */
  leadConversionRate: number;
  /** 30-day active member retention rate (0..1). */
  retention30dRate: number;
  /** Room/timetable capacity utilization (0..1). */
  utilizationRate: number;
  /** Average acquisition cost per booking in minor currency units, or null. */
  cpaCents: number | null;
}

export interface PercentileBand {
  p25: number;
  p50: number;
  p75: number;
}

export interface VerticalBenchmark {
  verticalId: VerticalPackId;
  cohortSize: number;
  leadConversionRate: PercentileBand;
  retention30dRate: PercentileBand;
  utilizationRate: PercentileBand;
  cpaCents: PercentileBand | null;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

function band(values: number[], roundDigits = 3): PercentileBand {
  const sorted = [...values].sort((a, b) => a - b);
  const mult = Math.pow(10, roundDigits);
  const r = (v: number) => Math.round(v * mult) / mult;
  return {
    p25: r(percentile(sorted, 0.25)),
    p50: r(percentile(sorted, 0.5)),
    p75: r(percentile(sorted, 0.75)),
  };
}

/**
 * Privacy-preserving Cross-Fleet Outcome Graph aggregator.
 * Enforces k-anonymity (`cohortSize >= MIN_COHORT_TENANTS = 5`) per vertical,
 * emitting zero tenant IDs or individual records.
 */
export function computeVerticalBenchmarks(
  samples: readonly TenantOutcomeSample[],
  minCohort = MIN_COHORT_TENANTS,
): VerticalBenchmark[] {
  const groups = new Map<VerticalPackId, TenantOutcomeSample[]>();
  for (const s of samples) {
    const arr = groups.get(s.verticalId) ?? [];
    arr.push(s);
    groups.set(s.verticalId, arr);
  }

  const out: VerticalBenchmark[] = [];
  for (const [verticalId, rows] of groups.entries()) {
    if (rows.length < minCohort) continue;
    const cpas = rows.map((r) => r.cpaCents).filter((v): v is number => v !== null && v > 0);
    out.push({
      verticalId,
      cohortSize: rows.length,
      leadConversionRate: band(rows.map((r) => Math.max(0, Math.min(1, r.leadConversionRate)))),
      retention30dRate: band(rows.map((r) => Math.max(0, Math.min(1, r.retention30dRate)))),
      utilizationRate: band(rows.map((r) => Math.max(0, Math.min(1, r.utilizationRate)))),
      cpaCents: cpas.length >= minCohort ? band(cpas, 0) : null,
    });
  }
  return out;
}

export interface PlaybookOutcomeRecord {
  playbookId: string;
  version: string;
  verticalId: VerticalPackId;
  runs: number;
  conversions: number;
  distinctTenants: number;
}

export interface RankedPlaybook {
  playbookId: string;
  version: string;
  verticalId: VerticalPackId;
  conversionRate: number;
  runs: number;
}

/**
 * Rank anonymized Adonis skill playbooks by verified empirical conversion rate,
 * requiring at least `MIN_COHORT_TENANTS` tenants and 20 runs so single-tenant
 * noise never promotes a playbook globally.
 */
export function rankPlaybooksByOutcome(
  records: readonly PlaybookOutcomeRecord[],
  minTenants = MIN_COHORT_TENANTS,
  minRuns = 20,
): RankedPlaybook[] {
  return records
    .filter((r) => r.distinctTenants >= minTenants && r.runs >= minRuns)
    .map((r) => ({
      playbookId: r.playbookId,
      version: r.version,
      verticalId: r.verticalId,
      conversionRate: Math.round((r.conversions / r.runs) * 1000) / 1000,
      runs: r.runs,
    }))
    .sort((a, b) => b.conversionRate - a.conversionRate || b.runs - a.runs);
}
