/**
 * Email preset pure helpers (no DB, no server imports; tested in
 * email.test.ts). The loaders live in emailQueries.ts.
 */
import { TRIGGER_LABELS } from "@/lib/automationModel";
import type { SendStats } from "@/lib/marketing/sendStatsModel";
import { pct } from "./stats";

export type CampaignRates = {
  /** Sends that were delivered. */
  reached: number;
  openRate: number | null;
  clickRate: number | null;
  deliveredRate: number | null;
  bounceRate: number | null;
  complaintRate: number | null;
  unsubscribeRate: number | null;
};

/**
 * Rates from cumulative send stats (lib/marketing/sendStats: each send counts
 * in every stage it reached), so the dashboard agrees with the campaign page.
 * Opens, clicks and unsubscribes are of delivered email; delivered, bounces
 * and complaints are of delivered plus bounced.
 */
export function campaignRates(s: SendStats): CampaignRates {
  const attempted = s.delivered + s.bounced;
  return {
    reached: s.delivered,
    openRate: pct(s.opened, s.delivered),
    clickRate: pct(s.clicked, s.delivered),
    deliveredRate: pct(s.delivered, attempted),
    bounceRate: pct(s.bounced, attempted),
    complaintRate: pct(s.complained, attempted),
    unsubscribeRate: pct(s.unsubscribed, s.delivered),
  };
}

/** Grouping key for a clicked link: the URL without query string or fragment. */
export function linkGroup(url: string): string {
  return url.split(/[?#]/)[0];
}

/** Short display label: host and path, no scheme or www, truncated to 48 characters. */
export function linkLabel(url: string): string {
  const s = linkGroup(url).replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
  return s.length > 48 ? `${s.slice(0, 45)}...` : s;
}

/** Percentage change for a figure that can be negative (net list growth); null when the base is 0. */
export function netDeltaPct(cur: number, prev: number): number | null {
  if (prev === 0) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 100);
}

/** Human-readable name for an automation trigger key, falling back to title-cased words. */
export function automatedTriggerLabel(triggerKey: string): string {
  const known = TRIGGER_LABELS[triggerKey];
  if (known) return known;
  const cleaned = triggerKey.trim().replace(/[_-]+/g, " ");
  if (!cleaned) return "Other";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** Concise KPI subtitle summarising queued and failed automated emails. */
export function automatedEmailSub(queued: number, failed: number, held = 0): string {
  const fmt = (n: number) => n.toLocaleString("en-IE");
  const parts: string[] = [];
  if (queued > 0) parts.push(`${fmt(queued)} queued ahead`);
  if (held > 0) parts.push(`${fmt(held)} held`);
  if (failed > 0) parts.push(`${fmt(failed)} failed`);
  return parts.length > 0 ? parts.join(", ") : "Follow-up and nurture flows";
}
