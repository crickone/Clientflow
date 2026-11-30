import "server-only";

import { getCurrentTenant } from "@/lib/db/tenant";
import { GRAPH_BASE } from "@/lib/facebook/graph";
import { getGrantToken, listAdAccounts } from "@/lib/facebook/grants";
import { metaCampaignSlugs } from "@/lib/ads/campaignLink";
import { spendBySlug, type MetaAd, type MetaAdSpend } from "./metaSpendModel";

/**
 * A campaign's lifetime ad spend on Meta, read from the business's connected
 * ad accounts: every ad whose link goes to the campaign's landing page, and
 * the ads with no such link (lead-form ads) of an ad campaign linked to it
 * (metaSpendModel, lib/ads/campaignLink.ts). Read-only on Meta. One read per
 * business covers every campaign, kept for 15 minutes so the campaign pages
 * stay quick; the links are applied on every call, so a new link shows at once.
 */

const TTL_MS = 15 * 60 * 1000;
const MAX_PAGES = 20;
/** Include deleted and archived ads: they spent money too. */
const ALL_STATUSES = ["ACTIVE", "PAUSED", "DELETED", "ARCHIVED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "DISAPPROVED", "PENDING_REVIEW", "IN_PROCESS", "WITH_ISSUES", "PREAPPROVED", "PENDING_BILLING_INFO"];

export type MetaSpendResult = { ok: true; bySlug: Map<string, { cents: number; ads: number }> } | { ok: false; reason: string };

/** What Meta returned, before it is split per campaign. */
type MetaRead = { ok: true; ads: MetaAd[]; spend: MetaAdSpend[] } | { ok: false; reason: string };
type Cached = { at: number; result: MetaRead };
const g = globalThis as unknown as { __campaignMetaSpendRaw?: Map<number, Cached>; __campaignMetaSpendRawInflight?: Map<number, Promise<MetaRead>> };
const cache = (g.__campaignMetaSpendRaw ??= new Map());
const inflight = (g.__campaignMetaSpendRawInflight ??= new Map());

async function readAll<T>(path: string, params: Record<string, string>, token: string): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = `${GRAPH_BASE}/${path}?${new URLSearchParams({ ...params, access_token: token })}`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const json = (await res.json().catch(() => ({}))) as { data?: T[]; paging?: { next?: string }; error?: { message?: string; code?: number } };
    if (!res.ok || json.error) throw new Error(`Meta refused ${path.replace(/^act_\d+/, "act_*")}: ${json.error?.code ?? res.status} ${json.error?.message ?? ""}`.trim());
    out.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
  }
  return out;
}

async function readTenant(tenantId: number): Promise<MetaRead> {
  const accounts = listAdAccounts(tenantId);
  if (accounts.length === 0) return { ok: false, reason: "No Meta ad account connected." };
  const token = getGrantToken(tenantId);
  if (!token) return { ok: false, reason: "Facebook is not connected for ads." };
  try {
    const ads: MetaAd[] = [];
    const spend: MetaAdSpend[] = [];
    for (const a of accounts) {
      const act = `act_${a.adAccountId.replace(/^act_/, "")}`;
      const [adRows, spendRows] = await Promise.all([
        readAll<MetaAd>(`${act}/ads`, {
          fields: "id,campaign_id,creative{link_url,object_story_spec,asset_feed_spec}",
          filtering: JSON.stringify([{ field: "effective_status", operator: "IN", value: ALL_STATUSES }]),
          limit: "200",
        }, token),
        readAll<MetaAdSpend>(`${act}/insights`, { level: "ad", fields: "ad_id,spend", date_preset: "maximum", limit: "500" }, token),
      ]);
      ads.push(...adRows);
      spend.push(...spendRows);
    }
    return { ok: true, ads, spend };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[campaigns] Meta ad spend for tenant ${tenantId} failed: ${msg}`);
    return { ok: false, reason: "Could not read ad spend from Meta just now." };
  }
}

/** Spend per campaign slug for the current business (Meta read cached 15 minutes). */
export async function metaSpendForTenant(): Promise<MetaSpendResult> {
  const read = await readCached(getCurrentTenant().id);
  if (!read.ok) return read;
  let links = new Map<string, string>();
  try {
    links = metaCampaignSlugs();
  } catch (err) {
    console.error("[campaigns] reading ad campaign links failed:", err);
  }
  return { ok: true, bySlug: spendBySlug(read.ads, read.spend, links) };
}

async function readCached(tenantId: number): Promise<MetaRead> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.result;
  const running = inflight.get(tenantId);
  if (running) return running;
  const p = readTenant(tenantId)
    .then((result) => {
      // A failed read is kept for a minute only, so it is retried soon.
      cache.set(tenantId, { at: result.ok ? Date.now() : Date.now() - TTL_MS + 60_000, result });
      return result;
    })
    .finally(() => inflight.delete(tenantId));
  inflight.set(tenantId, p);
  return p;
}

export type CampaignAdSpend = {
  /** Meta spend plus any other spend typed in by hand. */
  totalCents: number;
  metaCents: number;
  metaAds: number;
  otherCents: number;
  /** Why Meta spend could not be read, when it could not. */
  metaNote: string | null;
};

/** One campaign's ad spend: Meta (by its landing page or a linked ad campaign) plus the hand-typed other spend. */
export async function campaignAdSpend(c: { slug: string; adSpendCents: number }): Promise<CampaignAdSpend> {
  let meta: MetaSpendResult;
  try {
    meta = await metaSpendForTenant();
  } catch {
    meta = { ok: false, reason: "Could not read ad spend from Meta just now." };
  }
  const hit = meta.ok ? meta.bySlug.get(c.slug.toLowerCase()) : undefined;
  const metaCents = hit?.cents ?? 0;
  const otherCents = Math.max(0, c.adSpendCents || 0);
  return { totalCents: metaCents + otherCents, metaCents, metaAds: hit?.ads ?? 0, otherCents, metaNote: meta.ok ? null : meta.reason };
}
