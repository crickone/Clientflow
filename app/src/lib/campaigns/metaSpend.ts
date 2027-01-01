import "server-only";

import { eq } from "drizzle-orm";

import { getCurrentTenant, getTenantDbById } from "@/lib/db/tenant";
import { settings } from "@/lib/db/schema";
import { graph, MetaApiError } from "@/lib/facebook/graph";
import { getGrantToken, listAdAccounts } from "@/lib/facebook/grants";
import { metaCampaignSlugs } from "@/lib/ads/campaignLink";
import { spendBySlug, type MetaAd, type MetaAdSpend } from "./metaSpendModel";

/**
 * A campaign's lifetime ad spend on Meta, read from the business's connected
 * ad accounts: every ad whose link goes to the campaign's landing page, and
 * the ads with no such link (lead-form ads) of an ad campaign linked to it
 * (metaSpendModel, lib/ads/campaignLink.ts). Read-only on Meta.
 *
 * Cached in memory AND persisted in tenant `settings` with stale-while-revalidate:
 * - Fresh (< 15m): served immediately in 0ms.
 * - Stale (>= 15m, including right after a cold deploy): last saved snapshot is
 *   served immediately in 0ms while Meta refreshes in the background, so clicking
 *   Growth (/marketing/campaigns) never blocks for 5-10s on Meta Graph API.
 * - First-ever cold load (no saved snapshot yet): waits up to 1.2s for Meta, then
 *   renders immediately while the background fetch finishes populating the cache.
 */

const TTL_MS = 15 * 60 * 1000;
const FIRST_LOAD_WAIT_MS = 1200;
const PERSIST_KEY = "meta_spend_cache_v1";
const MAX_PAGES = 20;
/** Include deleted and archived ads: they spent money too. */
const ALL_STATUSES = [
  "ACTIVE",
  "PAUSED",
  "DELETED",
  "ARCHIVED",
  "CAMPAIGN_PAUSED",
  "ADSET_PAUSED",
  "DISAPPROVED",
  "PENDING_REVIEW",
  "IN_PROCESS",
  "WITH_ISSUES",
  "PREAPPROVED",
  "PENDING_BILLING_INFO",
];

export type MetaSpendResult =
  | { ok: true; bySlug: Map<string, { cents: number; ads: number }> }
  | { ok: false; reason: string };

/** What Meta returned, before it is split per campaign. */
type MetaRead = { ok: true; ads: MetaAd[]; spend: MetaAdSpend[] } | { ok: false; reason: string };
type Cached = { at: number; result: MetaRead };

const g = globalThis as unknown as {
  __campaignMetaSpendRaw?: Map<number, Cached>;
  __campaignMetaSpendRawInflight?: Map<number, Promise<MetaRead>>;
};
const cache = (g.__campaignMetaSpendRaw ??= new Map());
const inflight = (g.__campaignMetaSpendRawInflight ??= new Map());

function loadPersisted(tenantId: number): Cached | null {
  try {
    const tdb = getTenantDbById(tenantId);
    const row = tdb.select().from(settings).where(eq(settings.key, PERSIST_KEY)).get();
    if (!row) return null;
    const parsed = JSON.parse(row.value) as { at?: unknown; ads?: unknown; spend?: unknown };
    if (typeof parsed.at !== "number" || !Array.isArray(parsed.ads) || !Array.isArray(parsed.spend)) {
      return null;
    }
    return {
      at: parsed.at,
      result: { ok: true, ads: parsed.ads as MetaAd[], spend: parsed.spend as MetaAdSpend[] },
    };
  } catch {
    return null;
  }
}

function savePersisted(tenantId: number, at: number, ads: MetaAd[], spend: MetaAdSpend[]): void {
  try {
    const tdb = getTenantDbById(tenantId);
    const value = JSON.stringify({ at, ads, spend });
    tdb
      .insert(settings)
      .values({ key: PERSIST_KEY, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run();
  } catch {
    // best-effort snapshot cache
  }
}

async function readAll<T>(path: string, params: Record<string, string>, token: string): Promise<T[]> {
  try {
    return await graph.pages<T>(path, token, params, { timeoutMs: 10_000, maxPages: MAX_PAGES });
  } catch (err) {
    if (!(err instanceof MetaApiError) || err.kind !== "refused") throw err;
    throw new Error(
      `Meta refused ${path.replace(/^act_\d+/, "act_*")}: ${err.code ?? err.status} ${err.metaMessage ?? ""}`.trim(),
    );
  }
}

async function readTenant(tenantId: number): Promise<MetaRead> {
  const accounts = listAdAccounts(tenantId);
  if (accounts.length === 0) return { ok: false, reason: "No Meta ad account connected." };
  const token = getGrantToken(tenantId);
  if (!token) return { ok: false, reason: "Facebook is not connected for ads." };
  try {
    const perAccount = await Promise.all(
      accounts.map(async (a) => {
        const act = `act_${a.adAccountId.replace(/^act_/, "")}`;
        const [adRows, spendRows] = await Promise.all([
          readAll<MetaAd>(
            `${act}/ads`,
            {
              fields: "id,campaign_id,creative{link_url,object_story_spec,asset_feed_spec}",
              filtering: JSON.stringify([{ field: "effective_status", operator: "IN", value: ALL_STATUSES }]),
              limit: "200",
            },
            token,
          ),
          readAll<MetaAdSpend>(
            `${act}/insights`,
            { level: "ad", fields: "ad_id,spend", date_preset: "maximum", limit: "500" },
            token,
          ),
        ]);
        return { adRows, spendRows };
      }),
    );
    const ads: MetaAd[] = [];
    const spend: MetaAdSpend[] = [];
    for (const r of perAccount) {
      ads.push(...r.adRows);
      spend.push(...r.spendRows);
    }
    return { ok: true, ads, spend };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[campaigns] Meta ad spend for tenant ${tenantId} failed: ${msg}`);
    return { ok: false, reason: "Could not read ad spend from Meta just now." };
  }
}

function startRefresh(tenantId: number): Promise<MetaRead> {
  const running = inflight.get(tenantId);
  if (running) return running;
  const p = readTenant(tenantId)
    .then((result) => {
      const now = Date.now();
      if (result.ok) {
        cache.set(tenantId, { at: now, result });
        savePersisted(tenantId, now, result.ads, result.spend);
      } else {
        // Keep any existing good snapshot for SWR; only store failure when we have nothing good.
        const existing = cache.get(tenantId);
        if (!existing || !existing.result.ok) {
          cache.set(tenantId, { at: now - TTL_MS + 60_000, result });
        } else {
          // Back off background retry for 2 minutes on transient Meta errors.
          cache.set(tenantId, { at: now - TTL_MS + 120_000, result: existing.result });
        }
      }
      return result;
    })
    .finally(() => inflight.delete(tenantId));
  inflight.set(tenantId, p);
  return p;
}

/** Spend per campaign slug for the current business (SWR cached 15 minutes + SQLite snapshot). */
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
  let hit = cache.get(tenantId);
  if (!hit) {
    const persisted = loadPersisted(tenantId);
    if (persisted) {
      cache.set(tenantId, persisted);
      hit = persisted;
    }
  }

  if (hit) {
    const age = Date.now() - hit.at;
    if (age < TTL_MS) return hit.result;
    // Stale-while-revalidate: return last known good snapshot immediately and
    // refresh in the background so Growth never stalls on Meta Graph API.
    if (hit.result.ok) {
      void startRefresh(tenantId);
      return hit.result;
    }
  }

  // No cached snapshot yet: fast-fail when Meta isn't connected so we skip the timer.
  const accounts = listAdAccounts(tenantId);
  if (accounts.length === 0) return { ok: false, reason: "No Meta ad account connected." };
  if (!getGrantToken(tenantId)) return { ok: false, reason: "Facebook is not connected for ads." };

  const refresh = startRefresh(tenantId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const raced = await Promise.race<MetaRead | null>([
      refresh,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), FIRST_LOAD_WAIT_MS);
        timer.unref?.();
      }),
    ]);
    if (raced) return raced;
    return { ok: false, reason: "Refreshing Meta ad spend in the background." };
  } finally {
    if (timer) clearTimeout(timer);
  }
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
  return {
    totalCents: metaCents + otherCents,
    metaCents,
    metaAds: hit?.ads ?? 0,
    otherCents,
    metaNote: meta.ok ? null : meta.reason,
  };
}
