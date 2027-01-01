import "server-only";

import { graph, type GraphOptions } from "@/lib/facebook/graph";
import { getGrantToken, listAdAccounts } from "@/lib/facebook/grants";
import { listAdCampaigns } from "@/lib/ads/service";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { leads, offerOrders, voucherOrders, adCampaigns, settings } from "@/lib/db/schema";
import { parseArrival } from "@/lib/arrival";
import { and, eq, gte, like, lt, sql } from "drizzle-orm";
import {
  costPer,
  numbersOf,
  rangeBounds,
  rangeOf,
  metaCampaignOf,
  returnOnSpend,
  resultKindFor,
  resultsOf,
  RESULT_LABEL,
  reviewStateOf,
  disapprovedCount,
  adsManagerUrl,
  type CampaignState,
  type InsightRow,
  type Numbers,
  type RangeKey,
  type ResultKind,
} from "./accountInsightsModel";

/**
 * Every campaign on the business's chosen ad account(s), with Meta's numbers
 * for a date range: the ones built in AdonisAgent AND the ones made in Meta
 * Ads Manager. Read-only (ads_read). Before this the Ads page listed only
 * campaigns built here, so a business already advertising saw nothing.
 *
 * Three Graph reads per account (campaigns, per-campaign insights, account
 * totals), cached per business and range for 10 minutes: Meta's numbers move
 * slowly and its rate limits are per ad account. Fail-soft per account: a
 * refused token marks the connection for reconnect (health.ts) and the
 * page shows Meta's reason instead of breaking.
 */

export interface CampaignPerformance {
  id: string;
  name: string;
  state: CampaignState;
  /** Ads Meta refused in this campaign (only counted when the ads call worked). */
  disapproved: number;
  objectiveKind: ResultKind;
  resultLabel: string;
  results: number;
  costPerResult: number | null;
  numbers: Numbers;
  /** Where the row opens: the AdonisAgent campaign page, or Ads Manager. */
  href: string;
  builtHere: boolean;
  /** From our own records, matched by the ad link's campaign id (AD_URL_TAGS). */
  ours: { leads: number; sales: number; revenue: number; returnOnSpend: number | null };
}

export interface AccountPerformance {
  adAccountId: string;
  name: string;
  currency: string;
  totals: Numbers;
  leads: number;
  costPerLead: number | null;
  conversations: number;
  /** Paid offers in the period that came from these ads, from Stripe (not Meta's estimate). */
  sales: number;
  revenue: number;
  returnOnSpend: number | null;
  campaigns: CampaignPerformance[];
  /** Campaigns with no spend in the range that are not running (left out of the table). */
  quiet: number;
  error: string | null;
}

export interface AdsOverview {
  range: { key: RangeKey; label: string };
  accounts: AccountPerformance[];
  fetchedAt: number;
}

const TTL_MS = 10 * 60 * 1000;
const STALE_MAX_MS = 24 * 60 * 60 * 1000;
const PERSIST_PREFIX = "ads_overview_cache_v1:";

const gAds = globalThis as unknown as {
  __adonisAdsOverviewCache?: Map<string, AdsOverview>;
  __adonisAdsOverviewInflight?: Map<string, Promise<AdsOverview>>;
};
const cache = (gAds.__adonisAdsOverviewCache ??= new Map<string, AdsOverview>());
const inflight = (gAds.__adonisAdsOverviewInflight ??= new Map<string, Promise<AdsOverview>>());

function loadPersistedOverview(tenantId: number, key: string): AdsOverview | null {
  try {
    const tdb = getTenantDbById(tenantId);
    const row = tdb.select().from(settings).where(eq(settings.key, `${PERSIST_PREFIX}${key}`)).get();
    if (!row) return null;
    const parsed = JSON.parse(row.value) as AdsOverview;
    if (!parsed || typeof parsed.fetchedAt !== "number" || !Array.isArray(parsed.accounts)) return null;
    if (Date.now() - parsed.fetchedAt > STALE_MAX_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function savePersistedOverview(tenantId: number, key: string, overview: AdsOverview): void {
  try {
    const tdb = getTenantDbById(tenantId);
    const value = JSON.stringify(overview);
    tdb
      .insert(settings)
      .values({ key: `${PERSIST_PREFIX}${key}`, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run();
  } catch {
    // best-effort snapshot cache
  }
}

export function invalidateAdsOverviewCache(tenantId?: number) {
  if (tenantId == null) {
    cache.clear();
    return;
  }
  const prefix = `${tenantId}:`;
  for (const k of cache.keys()) {
    if (k.startsWith(prefix)) cache.delete(k);
  }
  try {
    const tdb = getTenantDbById(tenantId);
    tdb.delete(settings).where(like(settings.key, `${PERSIST_PREFIX}${prefix}%`)).run();
  } catch {
    // best-effort
  }
}

/** The read's options: a refused token marks the business's grant for reconnect; Meta's silence names the account as act_*. */
/** Insights over a long range can be slow to come back. */
const READ_TIMEOUT_MS = 60_000;

function readOptions(tenantId: number, path: string): GraphOptions {
  return { timeoutMs: READ_TIMEOUT_MS, connection: { grantOf: tenantId }, fallback: (status) => `Meta ${path.replace(/^act_\d+/, "act_*")} failed (${status}).` };
}

function get<T>(tenantId: number, path: string, token: string, params: Record<string, string>): Promise<T> {
  return graph.get<T>(path, token, params, readOptions(tenantId, path));
}

/** Every row of a list edge, 200 a page, at most 10 pages. */
function getAll<T>(tenantId: number, path: string, token: string, params: Record<string, string>): Promise<T[]> {
  return graph.pages<T>(path, token, { ...params, limit: "200" }, { ...readOptions(tenantId, path), maxPages: 10 });
}

type MetaCampaign = { id: string; name?: string; objective?: string; effective_status?: string; stop_time?: string };
type MetaAdSet = { campaign_id?: string; effective_status?: string; end_time?: string };
type CampaignInsight = InsightRow & { campaign_id?: string };
type MetaAd = { campaign_id?: string; effective_status?: string };

const FIELDS = "spend,impressions,reach,clicks,inline_link_clicks,actions";

async function accountPerformance(
  tenantId: number,
  account: { adAccountId: string; name: string | null; currency: string | null },
  token: string,
  preset: string,
  builtHere: Map<string, number>,
  ours: Map<string, { leads: number; sales: number; revenue: number }>,
): Promise<AccountPerformance> {
  const base: AccountPerformance = {
    adAccountId: account.adAccountId,
    name: account.name ?? account.adAccountId,
    currency: account.currency ?? "EUR",
    totals: numbersOf(undefined),
    leads: 0,
    costPerLead: null,
    conversations: 0,
    sales: 0,
    revenue: 0,
    returnOnSpend: null,
    campaigns: [],
    quiet: 0,
    error: null,
  };
  try {
    const act = account.adAccountId.startsWith("act_") ? account.adAccountId : `act_${account.adAccountId}`;
    const [campaigns, insights, totals, ads, adSets] = await Promise.all([
      getAll<MetaCampaign>(tenantId, `${act}/campaigns`, token, { fields: "id,name,objective,effective_status,stop_time" }),
      getAll<CampaignInsight>(tenantId, `${act}/insights`, token, { level: "campaign", fields: `campaign_id,${FIELDS}`, date_preset: preset }),
      get<{ data?: InsightRow[] }>(tenantId, `${act}/insights`, token, { fields: FIELDS, date_preset: preset }),
      // Review + delivery state comes from the ads & ad sets. Fail-soft: without them a campaign shows its own status.
      getAll<MetaAd>(tenantId, `${act}/ads`, token, { fields: "campaign_id,effective_status" }).catch(() => [] as MetaAd[]),
      getAll<MetaAdSet>(tenantId, `${act}/adsets`, token, { fields: "campaign_id,effective_status,end_time" }).catch(() => [] as MetaAdSet[]),
    ]);
    const adStatuses = new Map<string, string[]>();
    for (const ad of ads) {
      if (!ad.campaign_id || !ad.effective_status) continue;
      const list = adStatuses.get(ad.campaign_id) ?? [];
      list.push(ad.effective_status);
      adStatuses.set(ad.campaign_id, list);
    }
    const adSetsByCampaign = new Map<string, MetaAdSet[]>();
    for (const set of adSets) {
      if (!set.campaign_id) continue;
      const list = adSetsByCampaign.get(set.campaign_id) ?? [];
      list.push(set);
      adSetsByCampaign.set(set.campaign_id, list);
    }
    const byId = new Map(insights.map((r) => [r.campaign_id ?? "", r]));

    const rows: CampaignPerformance[] = [];
    let quiet = 0;
    const nowMs = Date.now();
    for (const c of campaigns) {
      const ins = byId.get(c.id);
      const numbers = numbersOf(ins);
      const state = reviewStateOf(c.effective_status, adStatuses.get(c.id), {
        stopTime: c.stop_time,
        adSets: adSetsByCampaign.get(c.id),
        nowMs,
      });
      if (numbers.spend === 0 && state !== "active" && state !== "in_review" && state !== "rejected") {
        quiet++;
        continue;
      }
      const kind = resultKindFor(c.objective, ins?.actions);
      const results = resultsOf(ins, kind);
      const localId = builtHere.get(c.id);
      const own = ours.get(c.id) ?? { leads: 0, sales: 0, revenue: 0 };
      rows.push({
        ours: { ...own, returnOnSpend: returnOnSpend(own.revenue, numbers.spend) },
        id: c.id,
        name: c.name ?? c.id,
        state,
        disapproved: disapprovedCount(adStatuses.get(c.id)),
        objectiveKind: kind,
        resultLabel: RESULT_LABEL[kind],
        results,
        costPerResult: costPer(numbers.spend, results),
        numbers,
        href: localId ? `/marketing/ads/${localId}` : adsManagerUrl(act, c.id),
        builtHere: Boolean(localId),
      });
    }
    // Running first (in review counts as running), then by spend.
    const live = (r: CampaignPerformance) => Number(r.state === "active" || r.state === "in_review");
    rows.sort((a, b) => live(b) - live(a) || b.numbers.spend - a.numbers.spend);

    const sales = rows.reduce((s, r) => s + r.ours.sales, 0);
    const revenue = Math.round(rows.reduce((s, r) => s + r.ours.revenue, 0) * 100) / 100;
    const leadRows = rows.filter((r) => r.objectiveKind === "leads");
    const leads = leadRows.reduce((s, r) => s + r.results, 0);
    const leadSpend = leadRows.reduce((s, r) => s + r.numbers.spend, 0);
    return {
      ...base,
      totals: numbersOf(totals.data?.[0]),
      leads,
      costPerLead: costPer(leadSpend, leads),
      conversations: rows.filter((r) => r.objectiveKind === "messages").reduce((s, r) => s + r.results, 0),
      sales,
      revenue,
      returnOnSpend: returnOnSpend(revenue, numbersOf(totals.data?.[0]).spend),
      campaigns: rows,
      quiet,
    };
  } catch (err) {
    // A refused token has already marked the reconnect (each read's `connection`).
    console.error(`[ads] account performance for tenant ${tenantId} failed:`, err instanceof Error ? err.message : err);
    return { ...base, error: err instanceof Error ? err.message : "Meta did not return the numbers." };
  }
}

/**
 * The overview for the business's chosen ad accounts. Pass `fresh` to skip
 * the 10-minute cache (the Refresh link).
 */
export async function getAdsOverview(tenantId: number, rangeKey: string | null | undefined, opts: { fresh?: boolean } = {}): Promise<AdsOverview | null> {
  const range = rangeOf(rangeKey);
  const accounts = listAdAccounts(tenantId);
  const token = getGrantToken(tenantId);
  if (!token || accounts.length === 0) return null;

  const key = `${tenantId}:${range.key}:${accounts.map((a) => a.adAccountId).join(",")}`;
  let hit = cache.get(key);
  if (!opts.fresh && !hit) {
    const persisted = loadPersistedOverview(tenantId, key);
    if (persisted) {
      cache.set(key, persisted);
      hit = persisted;
    }
  }
  if (!opts.fresh && hit && Date.now() - hit.fetchedAt < TTL_MS) return hit;

  const fetchLive = (): Promise<AdsOverview> => {
    const running = inflight.get(key);
    if (running) return running;
    const p = runWithTenant(tenantId, async () => {
      // Campaigns launched from AdonisAgent open their own page here.
      const builtHere = new Map<string, number>();
      for (const c of listAdCampaigns()) if (c.metaIds.campaignId) builtHere.set(c.metaIds.campaignId, c.id);

      const ours = ownResults(tenantId, rangeBounds(range.key, Date.now()));
      const overview: AdsOverview = {
        range: { key: range.key, label: range.label },
        accounts: await Promise.all(accounts.map((a) => accountPerformance(tenantId, a, token, range.preset, builtHere, ours))),
        fetchedAt: Date.now(),
      };
      // Keep local ad_campaigns status aligned when a campaign was paused or resumed in Meta Ads Manager.
      try {
        const tdb = getTenantDbById(tenantId);
        for (const acc of overview.accounts) {
          if (acc.error) continue;
          for (const row of acc.campaigns) {
            const localId = builtHere.get(row.id);
            if (!localId) continue;
            const nextStatus =
              row.state === "paused" ? "paused"
              : row.state === "active" || row.state === "in_review" || row.state === "rejected" ? "active"
              : null;
            if (!nextStatus) continue;
            tdb
              .update(adCampaigns)
              .set({ status: nextStatus, updatedAt: new Date() })
              .where(and(eq(adCampaigns.id, localId), eq(adCampaigns.status, nextStatus === "paused" ? "active" : "paused")))
              .run();
          }
        }
      } catch {
        // best-effort status sync
      }
      if (overview.accounts.every((a) => !a.error)) {
        cache.set(key, overview);
        savePersistedOverview(tenantId, key, overview);
      }
      return overview;
    }).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  // Stale-while-revalidate on normal page loads: return last known overview
  // immediately and refresh Meta in the background so /marketing/ads stays snappy.
  if (!opts.fresh && hit) {
    void fetchLive().catch((err) => {
      console.error(`[ads] background overview refresh for tenant ${tenantId} failed:`, err);
    });
    return hit;
  }

  return fetchLive();
}

/**
 * Leads and paid offers in the period, per Meta campaign id, from our own
 * records: each carries the ad link's utm_campaign (AD_URL_TAGS) in its
 * arrival. This is the revenue that actually reached Stripe, not Meta's
 * modelled estimate. Ads made in Ads Manager count only if their links carry
 * utm_campaign={{campaign.id}} too.
 */
export function ownResults(tenantId: number, bounds: { from: number; to: number }): Map<string, { leads: number; sales: number; revenue: number }> {
  const out = new Map<string, { leads: number; sales: number; revenue: number }>();
  const bump = (id: string) => out.get(id) ?? (out.set(id, { leads: 0, sales: 0, revenue: 0 }), out.get(id)!);
  try {
    const tdb = getTenantDbById(tenantId);
    const orders = tdb
      .select({ arrival: offerOrders.arrival, amountCents: sql<number>`${offerOrders.amountCents} - ${offerOrders.refundedCents}` })
      .from(offerOrders)
      .where(and(eq(offerOrders.status, "paid"), gte(offerOrders.paidAt, bounds.from), lt(offerOrders.paidAt, bounds.to)))
      .all();
    for (const o of orders) {
      const id = metaCampaignOf(parseArrival(o.arrival));
      if (!id) continue;
      const row = bump(id);
      row.sales++;
      row.revenue = Math.round((row.revenue + o.amountCents / 100) * 100) / 100;
    }
    const vOrders = tdb
      .select({ arrival: voucherOrders.arrival, valueCents: voucherOrders.valueCents })
      .from(voucherOrders)
      .where(and(eq(voucherOrders.status, "paid"), gte(voucherOrders.paidAt, bounds.from), lt(voucherOrders.paidAt, bounds.to)))
      .all();
    for (const v of vOrders) {
      const id = metaCampaignOf(parseArrival(v.arrival));
      if (!id) continue;
      const row = bump(id);
      row.sales++;
      row.revenue = Math.round((row.revenue + v.valueCents / 100) * 100) / 100;
    }
    const newLeads = tdb
      .select({ arrival: leads.arrival })
      .from(leads)
      .where(and(gte(leads.createdAt, new Date(bounds.from)), lt(leads.createdAt, new Date(bounds.to)), eq(leads.inboxOnly, false)))
      .all();
    for (const l of newLeads) {
      const id = metaCampaignOf(parseArrival(l.arrival));
      if (id) bump(id).leads++;
    }
  } catch (err) {
    console.error(`[ads] own results for tenant ${tenantId} failed:`, err instanceof Error ? err.message : err);
  }
  return out;
}
