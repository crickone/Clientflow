import "server-only";

import { graph, type GraphOptions } from "@/lib/facebook/graph";
import { getGrantToken, listAdAccounts } from "@/lib/facebook/grants";
import { listAdCampaigns } from "@/lib/ads/service";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import {
  adCampaigns,
  clientPackages,
  clients,
  giftVouchers,
  leads,
  offerOrders,
  payments,
  settings,
  voucherOrders,
} from "@/lib/db/schema";
import { parseArrival, type Arrival } from "@/lib/arrival";
import { isRevenueMethod } from "@/lib/dashboard/metrics/finance";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { and, eq, gte, isNotNull, isNull, like, lt, lte, ne, sql } from "drizzle-orm";
import {
  costPer,
  numbersOf,
  rangeBounds,
  rangeOf,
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
import {
  buildMetaCampaignIndex,
  resolveMetaCampaignForArrival,
  type CampaignTrackingStatus,
  type MetaAdCreativeMeta,
  type MetaCampaignIndex,
} from "./attributionModel";
import { leadFormArrival } from "./campaignLinkModel";

/**
 * Every campaign on the business's chosen ad account(s), with Meta's numbers
 * for a date range: the ones built in AdonisAgent AND the ones made in Meta
 * Ads Manager. Read-only (ads_read).
 *
 * Also performs a live UTM health audit across each campaign's ads and joins
 * every real euro of revenue from Adonis (online offers, online gift vouchers,
 * desk treatments/appointments, packages, memberships, and desk vouchers) back
 * to the Meta campaign that brought the buyer — even when Meta drops Pixel
 * events or an Ads Manager ad used campaign names / ad ids instead of
 * utm_campaign={{campaign.id}}.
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
  /** UTM tracking health of this campaign's ads ("tracked" | "untagged" | "native"). */
  trackingStatus?: CampaignTrackingStatus;
  /** From our own records (offers, vouchers, desk payments, packages, memberships). */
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
  /** Real revenue traced to ads across offers, vouchers, desk payments, packages, and memberships. */
  sales: number;
  revenue: number;
  returnOnSpend: number | null;
  /** Confirmed Meta-click sales that could not be pinned to one specific campaign (e.g. untagged Ads Manager ads sharing a URL). */
  unassignedMetaSales?: number;
  unassignedMetaRevenue?: number;
  /** Active or spending website campaigns in this account missing utm_campaign={{campaign.id}}. */
  untaggedCampaigns?: number;
  campaigns: CampaignPerformance[];
  /** Campaigns with no spend and no attributed sales/leads in the range that are not running. */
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
const PERSIST_PREFIX = "ads_overview_cache_v2:";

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

/** Insights over a long range can be slow to come back. */
const READ_TIMEOUT_MS = 60_000;

function readOptions(tenantId: number, path: string): GraphOptions {
  return {
    timeoutMs: READ_TIMEOUT_MS,
    connection: { grantOf: tenantId },
    fallback: (status) => `Meta ${path.replace(/^act_\d+/, "act_*")} failed (${status}).`,
  };
}

function get<T>(tenantId: number, path: string, token: string, params: Record<string, string>): Promise<T> {
  return graph.get<T>(path, token, params, readOptions(tenantId, path));
}

/** Every row of a list edge, 200 a page, at most 10 pages. */
function getAll<T>(tenantId: number, path: string, token: string, params: Record<string, string>): Promise<T[]> {
  return graph.pages<T>(path, token, { ...params, limit: "200" }, { ...readOptions(tenantId, path), maxPages: 10 });
}

type MetaCampaign = { id: string; name?: string; objective?: string; effective_status?: string; stop_time?: string };
type MetaAdSet = { id?: string; campaign_id?: string; effective_status?: string; end_time?: string };
type CampaignInsight = InsightRow & { campaign_id?: string };
type MetaAd = {
  id?: string;
  campaign_id?: string;
  adset_id?: string;
  effective_status?: string;
  creative?: MetaAdCreativeMeta;
};

const FIELDS = "spend,impressions,reach,clicks,inline_link_clicks,actions";

async function fetchAdsWithCreativeFallback(tenantId: number, act: string, token: string): Promise<MetaAd[]> {
  try {
    return await getAll<MetaAd>(tenantId, `${act}/ads`, token, {
      fields: "id,campaign_id,adset_id,effective_status,creative{url_tags,link_url,object_story_spec,asset_feed_spec}",
    });
  } catch {
    return await getAll<MetaAd>(tenantId, `${act}/ads`, token, {
      fields: "id,campaign_id,adset_id,effective_status",
    }).catch(() => [] as MetaAd[]);
  }
}

async function accountPerformance(
  tenantId: number,
  account: { adAccountId: string; name: string | null; currency: string | null },
  token: string,
  preset: string,
  bounds: { from: number; to: number },
  builtHere: Map<string, number>,
  includeUnassigned: boolean,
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
    unassignedMetaSales: 0,
    unassignedMetaRevenue: 0,
    untaggedCampaigns: 0,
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
      // Review state, delivery state, ad-id attribution, and UTM audit come from ads + ad sets (fail-soft).
      fetchAdsWithCreativeFallback(tenantId, act, token),
      getAll<MetaAdSet>(tenantId, `${act}/adsets`, token, { fields: "id,campaign_id,effective_status,end_time" }).catch(() => [] as MetaAdSet[]),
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

    const metaIndex = buildMetaCampaignIndex(campaigns, adSets, ads);
    const ownBundle = ownResultsDetailed(tenantId, bounds, metaIndex);
    const ours = ownBundle.byCampaign;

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
      const own = ours.get(c.id) ?? { leads: 0, sales: 0, revenue: 0 };
      const hasOwnActivity = own.sales > 0 || own.revenue > 0 || own.leads > 0;
      if (numbers.spend === 0 && state !== "active" && state !== "in_review" && state !== "rejected" && !hasOwnActivity) {
        quiet++;
        continue;
      }
      const kind = resultKindFor(c.objective, ins?.actions);
      const results = resultsOf(ins, kind);
      const localId = builtHere.get(c.id);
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
        trackingStatus: metaIndex.trackingStatusByCampaign.get(c.id) ?? "native",
      });
    }
    // Running first (in review counts as running), then by spend, then by attributed revenue.
    const live = (r: CampaignPerformance) => Number(r.state === "active" || r.state === "in_review");
    rows.sort((a, b) => live(b) - live(a) || b.numbers.spend - a.numbers.spend || b.ours.revenue - a.ours.revenue);

    const matchedSales = rows.reduce((s, r) => s + r.ours.sales, 0);
    const matchedRevenue = Math.round(rows.reduce((s, r) => s + r.ours.revenue, 0) * 100) / 100;
    const unassignedMetaSales = includeUnassigned ? ownBundle.unassignedMeta.sales : 0;
    const unassignedMetaRevenue = includeUnassigned ? ownBundle.unassignedMeta.revenue : 0;
    const sales = matchedSales + unassignedMetaSales;
    const revenue = Math.round((matchedRevenue + unassignedMetaRevenue) * 100) / 100;
    const leadRows = rows.filter((r) => r.objectiveKind === "leads");
    const leadCount = leadRows.reduce((s, r) => s + r.results, 0);
    const leadSpend = leadRows.reduce((s, r) => s + r.numbers.spend, 0);
    const untaggedCampaigns = rows.filter(
      (r) => r.trackingStatus === "untagged" && (r.state === "active" || r.state === "in_review" || r.numbers.spend > 0),
    ).length;

    return {
      ...base,
      totals: numbersOf(totals.data?.[0]),
      leads: leadCount,
      costPerLead: costPer(leadSpend, leadCount),
      conversations: rows.filter((r) => r.objectiveKind === "messages").reduce((s, r) => s + r.results, 0),
      sales,
      revenue,
      returnOnSpend: returnOnSpend(revenue, numbersOf(totals.data?.[0]).spend),
      unassignedMetaSales,
      unassignedMetaRevenue,
      untaggedCampaigns,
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
 * the 10-minute cache (the Sync link).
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

      const bounds = rangeBounds(range.key, Date.now());
      const overview: AdsOverview = {
        range: { key: range.key, label: range.label },
        accounts: await Promise.all(
          accounts.map((a, idx) => accountPerformance(tenantId, a, token, range.preset, bounds, builtHere, idx === 0)),
        ),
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
              row.state === "paused"
                ? "paused"
                : row.state === "active" || row.state === "in_review" || row.state === "rejected"
                  ? "active"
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

export interface OwnResultsBucket {
  leads: number;
  sales: number;
  revenue: number;
}

export interface OwnResultsBundle {
  byCampaign: Map<string, OwnResultsBucket>;
  unassignedMeta: { sales: number; revenue: number };
}

interface PersonAttrEntry {
  campaignId: string | null;
  isUnassignedMeta: boolean;
  at: number;
}

function arrivalForLeadRow(row: { arrival: string | null; source: string; rawPayload: string | null; createdAt: Date }): Arrival | null {
  const direct = parseArrival(row.arrival);
  if (direct) return direct;
  if (row.source === "facebook" && row.rawPayload) {
    try {
      const parsed = JSON.parse(row.rawPayload) as { campaign_id?: unknown; adset_id?: unknown; ad_id?: unknown };
      return leadFormArrival(parsed, row.createdAt.getTime());
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Full real-money attribution for the period across EVERY revenue type in Adonis:
 *  1. Online offers (`offer_orders`, net of refunds)
 *  2. Online gift vouchers (`voucher_orders`, paid)
 *  3. Desk treatments/appointments, clinic packages, and Stripe/GoCardless
 *     membership renewals (`payments`, excluding `offer_orders` mirrors & redemptions)
 *  4. Desk gift vouchers (`gift_vouchers`, source = 'staff', not cancelled)
 *  5. Gym session packs (`client_packages`, not cancelled)
 *
 * Zero double-counting: offer mirror payments and voucher/package redemptions
 * are strictly excluded from the `payments` pass.
 */
export function ownResultsDetailed(
  tenantId: number,
  bounds: { from: number; to: number },
  index?: MetaCampaignIndex | null,
): OwnResultsBundle {
  const byCampaign = new Map<string, OwnResultsBucket>();
  const unassignedMeta = { sales: 0, revenue: 0 };
  const bump = (id: string) =>
    byCampaign.get(id) ?? (byCampaign.set(id, { leads: 0, sales: 0, revenue: 0 }), byCampaign.get(id)!);
  const creditSale = (match: { campaignId: string | null; isUnassignedMeta: boolean }, amountEur: number) => {
    if (!(amountEur > 0)) return;
    if (match.campaignId) {
      const row = bump(match.campaignId);
      row.sales++;
      row.revenue = Math.round((row.revenue + amountEur) * 100) / 100;
    } else if (match.isUnassignedMeta) {
      unassignedMeta.sales++;
      unassignedMeta.revenue = Math.round((unassignedMeta.revenue + amountEur) * 100) / 100;
    }
  };

  try {
    const tdb = getTenantDbById(tenantId);

    // ── 1. Person-level Meta lead index (all time up to bounds.to) ─────────
    const byClientId = new Map<number, PersonAttrEntry[]>();
    const byEmail = new Map<string, PersonAttrEntry[]>();
    const byPhone = new Map<string, PersonAttrEntry[]>();
    const pushEntry = <K>(map: Map<K, PersonAttrEntry[]>, key: K, entry: PersonAttrEntry) => {
      const arr = map.get(key) ?? [];
      arr.push(entry);
      map.set(key, arr);
    };

    const allLeads = tdb
      .select({
        clientId: leads.clientId,
        email: leads.email,
        phone: leads.phone,
        source: leads.source,
        arrival: leads.arrival,
        rawPayload: leads.rawPayload,
        inboxOnly: leads.inboxOnly,
        createdAt: leads.createdAt,
      })
      .from(leads)
      .where(lte(leads.createdAt, new Date(bounds.to + 5 * 60_000)))
      .all();

    for (const l of allLeads) {
      const arr = arrivalForLeadRow(l);
      const match = resolveMetaCampaignForArrival(arr, index);
      const createdAtMs = l.createdAt.getTime();
      if (!l.inboxOnly && createdAtMs >= bounds.from && createdAtMs < bounds.to && match.campaignId) {
        bump(match.campaignId).leads++;
      }
      if (!match.campaignId && !match.isUnassignedMeta) continue;
      const entry: PersonAttrEntry = { campaignId: match.campaignId, isUnassignedMeta: match.isUnassignedMeta, at: createdAtMs };
      if (l.clientId != null) pushEntry(byClientId, l.clientId, entry);
      const em = (l.email ?? "").trim().toLowerCase();
      if (em) pushEntry(byEmail, em, entry);
      const ph = l.phone ? normalizePhone(l.phone) : "";
      if (ph.length >= 7) pushEntry(byPhone, ph, entry);
    }

    const pickLatest = (list: PersonAttrEntry[] | undefined, saleAtMs: number): PersonAttrEntry | null => {
      if (!list || list.length === 0) return null;
      const limit = saleAtMs + 5 * 60_000;
      let best: PersonAttrEntry | null = null;
      for (const e of list) {
        if (e.at > limit) continue;
        if (
          !best ||
          (Boolean(e.campaignId) && !best.campaignId) ||
          (Boolean(e.campaignId) === Boolean(best.campaignId) && e.at > best.at)
        ) {
          best = e;
        }
      }
      return best;
    };

    const resolvePerson = (
      clientId: number | null | undefined,
      email: string | null | undefined,
      phone: string | null | undefined,
      saleAtMs: number,
    ): { campaignId: string | null; isUnassignedMeta: boolean } => {
      const fromClient = clientId != null ? pickLatest(byClientId.get(clientId), saleAtMs) : null;
      if (fromClient?.campaignId) return fromClient;
      const em = (email ?? "").trim().toLowerCase();
      const fromEmail = em ? pickLatest(byEmail.get(em), saleAtMs) : null;
      if (fromEmail?.campaignId) return fromEmail;
      const ph = phone ? normalizePhone(phone) : "";
      const fromPhone = ph.length >= 7 ? pickLatest(byPhone.get(ph), saleAtMs) : null;
      if (fromPhone?.campaignId) return fromPhone;
      return fromClient ?? fromEmail ?? fromPhone ?? { campaignId: null, isUnassignedMeta: false };
    };

    // Build quick client lookup for payments / desk vouchers / gym packages.
    const clientContactById = new Map<number, { email: string | null; phone: string | null }>();
    for (const c of tdb.select({ id: clients.id, email: clients.email, phone: clients.phone }).from(clients).all()) {
      clientContactById.set(c.id, { email: c.email, phone: c.phone });
    }

    // ── 2. Paid online offers (net of refunds) + collect mirror paymentIds ─
    const offerPaymentIds = new Set<number>();
    for (const row of tdb
      .select({ paymentId: offerOrders.paymentId })
      .from(offerOrders)
      .where(isNotNull(offerOrders.paymentId))
      .all()) {
      if (row.paymentId != null) offerPaymentIds.add(row.paymentId);
    }

    const orders = tdb
      .select({
        arrival: offerOrders.arrival,
        clientId: offerOrders.clientId,
        email: offerOrders.email,
        phone: offerOrders.phone,
        paidAt: offerOrders.paidAt,
        createdAt: offerOrders.createdAt,
        amountCents: sql<number>`${offerOrders.amountCents} - ${offerOrders.refundedCents}`,
      })
      .from(offerOrders)
      .where(and(eq(offerOrders.status, "paid"), gte(offerOrders.paidAt, bounds.from), lt(offerOrders.paidAt, bounds.to)))
      .all();
    for (const o of orders) {
      const direct = resolveMetaCampaignForArrival(parseArrival(o.arrival), index);
      const match =
        direct.campaignId || direct.isUnassignedMeta
          ? direct
          : resolvePerson(o.clientId, o.email, o.phone, o.paidAt ?? o.createdAt);
      creditSale(match, Math.max(0, o.amountCents / 100));
    }

    // ── 3. Paid online gift vouchers ───────────────────────────────────────
    const vOrders = tdb
      .select({
        arrival: voucherOrders.arrival,
        buyerEmail: voucherOrders.buyerEmail,
        buyerPhone: voucherOrders.buyerPhone,
        valueCents: voucherOrders.valueCents,
        paidAt: voucherOrders.paidAt,
        createdAt: voucherOrders.createdAt,
      })
      .from(voucherOrders)
      .where(and(eq(voucherOrders.status, "paid"), gte(voucherOrders.paidAt, bounds.from), lt(voucherOrders.paidAt, bounds.to)))
      .all();
    for (const v of vOrders) {
      const direct = resolveMetaCampaignForArrival(parseArrival(v.arrival), index);
      const match =
        direct.campaignId || direct.isUnassignedMeta
          ? direct
          : resolvePerson(null, v.buyerEmail, v.buyerPhone, v.paidAt ?? v.createdAt);
      creditSale(match, v.valueCents / 100);
    }

    // ── 4. Desk treatments, clinic packages & Stripe/GoCardless memberships ─
    const payRows = tdb
      .select({
        id: payments.id,
        clientId: payments.clientId,
        amountEur: payments.amountEur,
        paymentMethod: payments.paymentMethod,
        notes: payments.notes,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(and(gte(payments.createdAt, new Date(bounds.from)), lt(payments.createdAt, new Date(bounds.to))))
      .all();
    for (const p of payRows) {
      if (!isRevenueMethod(p.paymentMethod) || !(p.amountEur > 0)) continue;
      if (offerPaymentIds.has(p.id) || (p.notes ?? "").startsWith("Online:")) continue;
      const contact = clientContactById.get(p.clientId);
      const match = resolvePerson(p.clientId, contact?.email, contact?.phone, p.createdAt.getTime());
      creditSale(match, p.amountEur);
    }

    // ── 5. Desk gift vouchers (staff-created, not cancelled) ───────────────
    const deskVouchers = tdb
      .select({
        purchaserClientId: giftVouchers.purchaserClientId,
        purchaserEmail: giftVouchers.purchaserEmail,
        purchaserPhone: giftVouchers.purchaserPhone,
        valueEur: giftVouchers.valueEur,
        createdAt: giftVouchers.createdAt,
      })
      .from(giftVouchers)
      .where(
        and(
          eq(giftVouchers.source, "staff"),
          isNull(giftVouchers.cancelledAt),
          gte(giftVouchers.createdAt, new Date(bounds.from)),
          lt(giftVouchers.createdAt, new Date(bounds.to)),
        ),
      )
      .all();
    for (const dv of deskVouchers) {
      const contact = dv.purchaserClientId != null ? clientContactById.get(dv.purchaserClientId) : undefined;
      const match = resolvePerson(
        dv.purchaserClientId,
        dv.purchaserEmail ?? contact?.email,
        dv.purchaserPhone ?? contact?.phone,
        dv.createdAt.getTime(),
      );
      creditSale(match, dv.valueEur);
    }

    // ── 6. Gym session packs (`client_packages`, non-cancelled) ────────────
    const gymPacks = tdb
      .select({
        clientId: clientPackages.clientId,
        priceCents: clientPackages.priceCents,
        createdAt: clientPackages.createdAt,
      })
      .from(clientPackages)
      .where(
        and(
          ne(clientPackages.status, "cancelled"),
          gte(clientPackages.createdAt, new Date(bounds.from)),
          lt(clientPackages.createdAt, new Date(bounds.to)),
        ),
      )
      .all();
    for (const gp of gymPacks) {
      if (!(gp.priceCents > 0)) continue;
      const contact = clientContactById.get(gp.clientId);
      const match = resolvePerson(gp.clientId, contact?.email, contact?.phone, gp.createdAt.getTime());
      creditSale(match, gp.priceCents / 100);
    }
  } catch (err) {
    console.error(`[ads] own results for tenant ${tenantId} failed:`, err instanceof Error ? err.message : err);
  }

  return { byCampaign, unassignedMeta };
}

/**
 * Leads and real attributed revenue in the period, per Meta campaign id, from
 * our own records. Wraps `ownResultsDetailed` to keep the simple Map interface.
 */
export function ownResults(
  tenantId: number,
  bounds: { from: number; to: number },
  index?: MetaCampaignIndex | null,
): Map<string, OwnResultsBucket> {
  return ownResultsDetailed(tenantId, bounds, index).byCampaign;
}
