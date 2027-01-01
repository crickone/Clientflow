"use server";

import { revalidatePath } from "next/cache";
import { getCurrentTenant } from "@/lib/db/tenant";
import { scheduleRedraft } from "@/lib/inbox/redraft";

import { eq } from "drizzle-orm";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { therapies } from "@/lib/db/schema";
import { discountedCents, parseEuroToCents, validateOffer } from "@/lib/offers/model";
import { deleteOffer, getOffer as getOfferById, listOffersForCampaign, saveOffer, setCampaignOffersActive, setCampaignOffersSchedule, setOfferActive } from "@/lib/offers/store";
import { getStripeConnection } from "@/lib/stripe/connection";
import { setOfferAccessKey } from "@/lib/offers/access";
import { deleteCampaign } from "@/lib/campaigns/deleteCampaign";
import { setCampaignBuildModel } from "@/lib/campaigns/buildModel";
import {
  STATIC_ADS_PER_PRODUCT,
  adProductFromTitle,
  addAssets,
  approveAsset,
  getAsset,
  getCampaign,
  linkAssetExternal,
  listAssets,
  setAssetDraft,
  setCampaignAdSpend,
  setCampaignStatus,
  staticAdAssetTitle,
} from "@/lib/campaigns/store";
import { startStaticAdsForAsset } from "@/lib/campaigns/materialise";
import { generateAsset } from "@/lib/campaigns/generate";
import { publishGooglePostAsset } from "@/lib/campaigns/launch";
import { enqueueImageAd, getAdCreative } from "@/lib/ads/creatives";
import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";
import { getDesignSystem } from "@/lib/design/system";
import { parseWhen } from "@/lib/agents/tools.schedule";
import { scheduleEmailCampaign, unscheduleEmailCampaign } from "@/lib/marketing/schedule";
import {
  cancelScheduledPost,
  normalizeChannels,
  rescheduleScheduledPost,
  schedulePost,
} from "@/lib/social/schedule";
import { getBlogPost } from "@/lib/blog/posts";
import { setPublishState } from "@/lib/cms/blog";
import { getCampaign as getEmailCampaign } from "@/lib/marketing/campaigns";
import { parseEmailBody } from "@/lib/campaigns/assetBody";
import { getCampaignLandingUrl } from "@/lib/campaigns/store";
import { voucherStoreUrlForAds } from "@/lib/ads/pageData";
import { designEmailWithAi } from "@/lib/ai/designEmail";
import { setEmailDesign } from "@/lib/marketing/emailDesignStore";

/**
 * Campaign Engine Slice 4, Task 5 — admin action behind the "Campaign build
 * model" selector on the campaigns hub (./page.tsx). Re-checks admin itself
 * (`requireAdmin`, the same guard every other actions.ts in this codebase
 * leads with — e.g. @/app/agents/actions.ts, @/app/settings/schedule/actions.ts)
 * rather than trusting the page's own `requireAdminPage()` render gate: a
 * server action is its own POST endpoint, reachable directly regardless of
 * what rendered the form that normally points at it.
 *
 * setCampaignBuildModel (Task 1) throws on any id outside CAMPAIGN_MODEL_CHOICES
 * (@/lib/campaigns/buildModel — the native-Anthropic Haiku/Sonnet/Opus subset
 * meteredCreate can actually run, NOT the full agent-chat MODEL_CATALOG).
 * Caught here — rather than left to propagate, as saveModel does in
 * agents/actions.ts — because those are called from CLIENT components that
 * wrap the call in try/catch and toast the error; this hub's selector is a
 * plain server-rendered `<form action={...}>` with no client JS to catch a
 * rejection. Its <select> only ever offers catalog ids, so a thrown error
 * here means a direct/tampered POST, not a normal user mistake: a silent
 * no-op (page just re-renders with the unchanged value) is correct, a 500
 * is not. The catch still logs (Task 5 review, M2) — an invalid id is one
 * expected cause, but so is a genuine DB-write failure in setKey, and those
 * two must not be indistinguishable in the logs.
 */
export async function setCampaignBuildModelAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const id = String(formData.get("model") ?? "");
  try {
    await setCampaignBuildModel(id);
  } catch (err) {
    console.error("[setCampaignBuildModelAction]", err);
    return;
  }
  revalidatePath("/marketing/campaigns");
}

/**
 * Campaign Engine Slice 5, Task 4 — admin action behind the ad-spend editor
 * on the campaign hub (./[id]/page.tsx). Same `requireAdmin` re-check FIRST,
 * for the same reason as setCampaignBuildModelAction above: a server action
 * is its own reachable POST endpoint regardless of what rendered the form
 * that normally points at it, so the hub page's own requireAdminPage() gate
 * (which is what actually keeps the editor off a non-admin's screen — see
 * the hub page's comment) can't be the only thing standing between a
 * tampered request and a write.
 *
 * `eur` is guarded with `Number.isFinite` (not just `setCampaignAdSpend`'s
 * own `Math.max(0, Math.round(...))` clamp) because a non-numeric `adSpend`
 * field — an empty/tampered submit — turns `Number(...)` into `NaN`, and
 * `Math.max(0, NaN)` is itself `NaN`, not 0: better-sqlite3 binds a JS `NaN`
 * as SQL `NULL`, which would then fail `ad_spend_cents`' NOT NULL constraint
 * and throw instead of no-opping. Falling back to 0 here keeps that path a
 * plain "clear the spend" rather than a 500. `campaignId` needs no matching
 * guard: an invalid/NaN id also binds NULL, but only into the UPDATE's WHERE
 * clause, which just matches zero rows — an inherently safe no-op already.
 */
export async function setCampaignAdSpendAction(formData: FormData): Promise<void> {
  await requireAdmin();
  const campaignId = Number(formData.get("campaignId"));
  const eur = Number(formData.get("adSpend"));
  const cents = Math.round((Number.isFinite(eur) ? Math.max(0, eur) : 0) * 100);
  setCampaignAdSpend(campaignId, cents);
  revalidatePath(`/marketing/campaigns/${campaignId}`);
}

// ---- Selling an offer from the campaign's landing page ---------------------

export interface OfferFormInput {
  offerId: number | null;
  title: string;
  description: string;
  price: string;
  compareAt: string;
  items: { therapyId: number; sessions: number }[];
  quantityLimit: string;
  saleStartsAt: number | null;
  saleEndsAt: number | null;
  useByDate: string;
  useWithinDays: string;
  terms: string;
}

export async function saveOfferAction(campaignId: number, input: OfferFormInput): Promise<{ ok: true; offerId: number } | { ok: false; error: string }> {
  await requireAdmin();
  const campaign = getCampaign(Number(campaignId));
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const priceCents = parseEuroToCents(String(input.price ?? ""));
  if (priceCents === null) return { ok: false, error: "Enter the offer price, e.g. 99 or 99.50." };
  const compareRaw = String(input.compareAt ?? "").trim();
  const compareAtCents = compareRaw ? parseEuroToCents(compareRaw) : null;
  if (compareRaw && compareAtCents === null) return { ok: false, error: "The usual price isn't a price. Use e.g. 160, or leave it blank." };
  const withinRaw = String(input.useWithinDays ?? "").trim();
  const limitRaw = String(input.quantityLimit ?? "").trim();
  const quantityLimit = limitRaw ? Number(limitRaw) : null;
  const items = (Array.isArray(input.items) ? input.items : []).map((i) => ({ therapyId: Number(i.therapyId), sessions: Number(i.sessions) }));
  const active = new Set(db.select({ id: therapies.id }).from(therapies).where(eq(therapies.isActive, true)).all().map((t) => t.id));
  if (items.some((i) => !active.has(i.therapyId))) return { ok: false, error: "Pick a service for every line." };
  const v = validateOffer({
    title: String(input.title ?? ""),
    description: String(input.description ?? ""),
    priceCents,
    compareAtCents,
    items,
    quantityLimit,
    saleStartsAt: Number.isFinite(input.saleStartsAt) ? input.saleStartsAt : null,
    saleEndsAt: Number.isFinite(input.saleEndsAt) ? input.saleEndsAt : null,
    useByDate: String(input.useByDate ?? ""),
    useWithinDays: withinRaw ? Number(withinRaw) : null,
    terms: String(input.terms ?? ""),
  });
  if (!v.ok) return v;
  const existing = input.offerId ? getOfferById(Number(input.offerId)) : null;
  if (input.offerId && (!existing || existing.campaignId !== campaign.id)) return { ok: false, error: "That offer isn't on this campaign." };
  const offerId = saveOffer(existing ? existing.id : null, campaign.id, v.value);
  revalidatePath(`/marketing/campaigns/${campaign.id}`);
  // Waiting AI drafts should know about the offer as it is now.
  scheduleRedraft(getCurrentTenant().id);
  return { ok: true, offerId };
}

export async function setOfferOnSaleAction(campaignId: number, offerId: number, onSale: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const offer = getOfferById(Number(offerId));
  if (!offer || offer.campaignId !== Number(campaignId)) return { ok: false, error: "Offer not found." };
  if (onSale && !getStripeConnection(getCurrentMembership()!.tenant.id)) {
    return { ok: false, error: "Connect Stripe first (Settings, Stripe), so buyers can pay." };
  }
  setOfferActive(offer.id, onSale === true);
  revalidatePath(`/marketing/campaigns/${campaignId}`);
  return { ok: true };
}

export interface DiscountOffersInput {
  therapyIds: number[];
  percentOff: number;
  sessions: number;
  titlePrefix: string;
  quantityLimit: string;
  saleStartsAt: number | null;
  saleEndsAt: number | null;
  useByDate: string;
  useWithinDays: string;
  terms: string;
}

/**
 * One offer per ticked service at a percentage off its usual price, e.g.
 * "Black Friday: Sports massage", €80 -> €64. Created switched off, so the
 * operator checks the list before putting them on sale.
 */
export async function createDiscountOffersAction(campaignId: number, input: DiscountOffersInput): Promise<{ ok: true; created: number } | { ok: false; error: string }> {
  await requireAdmin();
  const campaign = getCampaign(Number(campaignId));
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const pct = Number(input.percentOff);
  if (!Number.isFinite(pct) || pct < 1 || pct > 90) return { ok: false, error: "Enter a discount between 1% and 90%." };
  const ids = [...new Set((Array.isArray(input.therapyIds) ? input.therapyIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) return { ok: false, error: "Tick at least one service." };
  if (ids.length > 30) return { ok: false, error: "Up to 30 services at a time." };
  const sessions = Math.max(1, Math.min(50, Math.round(Number(input.sessions) || 1)));
  const services = db.select().from(therapies).where(eq(therapies.isActive, true)).all().filter((t) => ids.includes(t.id));
  if (services.length !== ids.length) return { ok: false, error: "One of those services isn't available any more." };
  const limitRaw = String(input.quantityLimit ?? "").trim();
  const withinRaw = String(input.useWithinDays ?? "").trim();
  const prefix = String(input.titlePrefix ?? "").trim().slice(0, 40);

  const prepared = [];
  for (const t of services) {
    const usual = Math.round(t.defaultPriceEur * 100) * sessions;
    const v = validateOffer({
      title: `${prefix ? `${prefix}: ` : ""}${sessions > 1 ? `${sessions} x ` : ""}${t.name}`,
      description: null,
      priceCents: discountedCents(usual, pct),
      compareAtCents: usual,
      items: [{ therapyId: t.id, sessions }],
      quantityLimit: limitRaw ? Number(limitRaw) : null,
      saleStartsAt: Number.isFinite(input.saleStartsAt) ? input.saleStartsAt : null,
      saleEndsAt: Number.isFinite(input.saleEndsAt) ? input.saleEndsAt : null,
      useByDate: String(input.useByDate ?? ""),
      useWithinDays: withinRaw ? Number(withinRaw) : null,
      terms: String(input.terms ?? ""),
    });
    if (!v.ok) return { ok: false, error: `${t.name}: ${v.error}` };
    prepared.push(v.value);
  }
  for (const v of prepared) saveOffer(null, campaign.id, v);
  revalidatePath(`/marketing/campaigns/${campaign.id}`);
  return { ok: true, created: prepared.length };
}

export async function setAllOffersOnSaleAction(campaignId: number, onSale: boolean): Promise<{ ok: true; changed: number } | { ok: false; error: string }> {
  await requireAdmin();
  const campaign = getCampaign(Number(campaignId));
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (onSale && !getStripeConnection(getCurrentMembership()!.tenant.id)) return { ok: false, error: "Connect Stripe first (Settings, Stripe), so buyers can pay." };
  const changed = setCampaignOffersActive(campaign.id, onSale === true);
  revalidatePath(`/marketing/campaigns/${campaign.id}`);
  return { ok: true, changed };
}

/** The same sale window and use-by date on every offer in the campaign. */
export async function setOffersScheduleAction(
  campaignId: number,
  input: { saleStartsAt: number | null; saleEndsAt: number | null; useByDate: string },
): Promise<{ ok: true; changed: number } | { ok: false; error: string }> {
  await requireAdmin();
  const campaign = getCampaign(Number(campaignId));
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const starts = Number.isFinite(input.saleStartsAt) ? (input.saleStartsAt as number) : null;
  const ends = Number.isFinite(input.saleEndsAt) ? (input.saleEndsAt as number) : null;
  const useBy = String(input.useByDate ?? "");
  if (starts !== null && ends !== null && ends <= starts) return { ok: false, error: "The sale has to end after it starts." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(useBy)) return { ok: false, error: "Pick the date the sessions must be used by." };
  const changed = setCampaignOffersSchedule(campaign.id, { saleStartsAt: starts, saleEndsAt: ends, useByDate: useBy });
  revalidatePath(`/marketing/campaigns/${campaign.id}`);
  return { ok: true, changed };
}

export async function deleteOfferAction(campaignId: number, offerId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  if (!deleteOffer(Number(offerId), Number(campaignId))) return { ok: false, error: "That offer has orders, so it can't be deleted. Take it off sale instead." };
  revalidatePath(`/marketing/campaigns/${campaignId}`);
  return { ok: true };
}

/** Ad-only on (a new private link code) or off (prices on the plain page). */
export async function setAdOnlyAction(campaignId: number, on: boolean): Promise<{ ok: true; key: string | null } | { ok: false; error: string }> {
  await requireAdmin();
  const campaign = getCampaign(Number(campaignId));
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const key = setOfferAccessKey(campaign.id, on === true);
  revalidatePath(`/marketing/campaigns/${campaign.id}`);
  return { ok: true, key };
}

/** Delete a campaign with no sales (lib/campaigns/deleteCampaign). */
export async function deleteCampaignAction(campaignId: number): Promise<{ ok: true; leadsMoved: number } | { ok: false; error: string }> {
  await requireAdmin();
  const r = deleteCampaign(Number(campaignId));
  if (r.ok) {
    revalidatePath("/marketing/campaigns");
    revalidatePath("/leads");
  }
  return r;
}

export async function completeCampaignAction(campaignId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(campaignId);
  if (!Number.isInteger(cid) || cid <= 0) return { ok: false, error: "Invalid campaign." };
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (campaign.status !== "active") {
    return { ok: false, error: `Only active campaigns can be marked complete (currently "${campaign.status}").` };
  }
  setCampaignStatus(cid, "complete");
  revalidatePath(`/marketing/campaigns/${cid}`);
  revalidatePath("/marketing/campaigns");
  revalidatePath("/dashboard");
  return { ok: true };
}

// ---- Dedicated static ads (3 versions per product, separate from social) ---

/**
 * Generate (or retry) 3 dedicated static ad designs for an existing `ad_copy`
 * campaign asset and link the resulting Content Studio `ad_creative`.
 */
export async function generateCampaignStaticAdsAction(
  campaignId: number,
  assetId: number,
): Promise<{ ok: true; adCreativeId: number } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(campaignId);
  const aid = Number(assetId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const asset = getAsset(aid);
  if (!asset || asset.campaignId !== cid || asset.kind !== "ad_copy") {
    return { ok: false, error: "Static ad asset not found on this campaign." };
  }

  const tenantId = getCurrentMembership()!.tenant.id;

  if (asset.externalKind === "ad_creative" && asset.externalId != null) {
    const existing = getAdCreative(asset.externalId);
    if (existing) {
      if (existing.status === "writing") return { ok: true, adCreativeId: existing.id };
      if (existing.status === "failed" || existing.versions.length === 0) {
        if (!getDesignSystem()) {
          return { ok: false, error: "Pick a design style first in Settings > Design direction." };
        }
        try {
          assertAiAllowed(tenantId);
        } catch (err) {
          return { ok: false, error: err instanceof AiCapError ? err.message : "AI is not available right now." };
        }
        enqueueImageAd(tenantId, existing.id);
        revalidatePath(`/marketing/campaigns/${cid}`);
        return { ok: true, adCreativeId: existing.id };
      }
      return { ok: true, adCreativeId: existing.id };
    }
  }

  const started = startStaticAdsForAsset(asset, campaign, tenantId);
  if (!started.ok) return started;
  linkAssetExternal(asset.id, started.externalKind, started.externalId);
  revalidatePath(`/marketing/campaigns/${cid}`);
  return { ok: true, adCreativeId: started.externalId };
}

/**
 * Add dedicated static ad sets (3 static ads per product) for one or more
 * products/services on an existing campaign, queueing background generation
 * sequentially so each product gets 3 distinct static ads in 4:5, 1:1 and 9:16.
 */
export async function addProductStaticAdsAction(
  campaignId: number,
  products: string[],
): Promise<{ ok: true; created: number; skipped: number } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(campaignId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };

  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of Array.isArray(products) ? products : []) {
    const p = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!p) continue;
    const k = p.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    cleaned.push(p);
    if (cleaned.length >= 12) break;
  }
  if (cleaned.length === 0) return { ok: false, error: "Pick or enter at least one product or service." };

  if (!getDesignSystem()) {
    return { ok: false, error: "Static ads are designed in your brand's style. Pick a design direction first in Settings > Design direction." };
  }
  const tenantId = getCurrentMembership()!.tenant.id;
  try {
    assertAiAllowed(tenantId);
  } catch (err) {
    return { ok: false, error: err instanceof AiCapError ? err.message : "AI is not available right now." };
  }

  const existingAssets = listAssets(cid);
  const coveredProducts = new Set(
    existingAssets
      .filter((a) => a.kind === "ad_copy")
      .map((a) => adProductFromTitle(a.title)?.toLowerCase())
      .filter((p): p is string => Boolean(p)),
  );
  let nextOrder = existingAssets.reduce((m, a) => Math.max(m, a.sortOrder), -1) + 1;

  let created = 0;
  let skipped = 0;

  for (const product of cleaned) {
    if (coveredProducts.has(product.toLowerCase())) {
      skipped++;
      continue;
    }
    const title = staticAdAssetTitle(product);
    const [row] = addAssets(cid, [{ kind: "ad_copy", title, sortOrder: nextOrder++ }]);
    if (!row) continue;
    const body = `Product: ${product}\n\n${STATIC_ADS_PER_PRODUCT} dedicated paid static ads for ${product} under "${campaign.name}".`;
    setAssetDraft(row.id, { title, body });
    const started = startStaticAdsForAsset({ id: row.id, title, body }, campaign, tenantId);
    if (!started.ok) {
      return created > 0 ? { ok: true, created, skipped } : started;
    }
    approveAsset(row.id, { externalKind: started.externalKind, externalId: started.externalId });
    coveredProducts.add(product.toLowerCase());
    created++;
  }

  revalidatePath(`/marketing/campaigns/${cid}`);
  return { ok: true, created, skipped };
}

export interface StaticAdPollState {
  status: "writing" | "failed" | null;
  stage: string | null;
  error: string | null;
  versionCount: number;
}

/** Lightweight status check for static ad sets actively generating on a campaign page. */
export async function pollCampaignStaticAdsAction(
  adCreativeIds: number[],
): Promise<Record<number, StaticAdPollState>> {
  await requireAdmin();
  const out: Record<number, StaticAdPollState> = {};
  for (const rawId of (Array.isArray(adCreativeIds) ? adCreativeIds : []).slice(0, 20)) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) continue;
    const ad = getAdCreative(id);
    if (!ad) continue;
    out[id] = {
      status: ad.status,
      stage: ad.stage,
      error: ad.error,
      versionCount: ad.versions.length,
    };
  }
  return out;
}

// ---- Dedicated Google Business Profile post --------------------------------

/**
 * Generate (or add + generate on an existing campaign) a dedicated Google
 * Business Profile Offer/Update post matched with a real clinic photo.
 */
export async function generateCampaignGooglePostAction(
  campaignId: number,
): Promise<{ ok: true; assetId: number } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(campaignId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };

  const tenantId = getCurrentMembership()!.tenant.id;
  try {
    assertAiAllowed(tenantId);
  } catch (err) {
    return { ok: false, error: err instanceof AiCapError ? err.message : "AI is not available right now." };
  }

  const existingAssets = listAssets(cid);
  let target = existingAssets.find((a) => a.kind === "google_post") ?? null;
  if (!target) {
    const nextOrder = existingAssets.reduce((m, a) => Math.max(m, a.sortOrder), -1) + 1;
    const [inserted] = addAssets(cid, [{ kind: "google_post", title: "Google Business post", sortOrder: nextOrder }]);
    if (!inserted) return { ok: false, error: "Could not create the Google Business post asset." };
    target = inserted;
  }

  try {
    const draft = await generateAsset(target, campaign, { tenantId, agentKey: "marketing" });
    setAssetDraft(target.id, draft);
    if (campaign.status !== "building") {
      approveAsset(target.id);
    }
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true, assetId: target.id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to draft the Google Business post.",
    };
  }
}

/** Publish a campaign's dedicated Google Business Profile post straight to Google Search & Maps. */
export async function publishCampaignGooglePostAction(
  campaignId: number,
  assetId: number,
): Promise<{ ok: true; publishedUrl: string } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(campaignId);
  const aid = Number(assetId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const asset = getAsset(aid);
  if (!asset || asset.campaignId !== cid || asset.kind !== "google_post") {
    return { ok: false, error: "Google Business post asset not found on this campaign." };
  }

  const tenantId = getCurrentMembership()!.tenant.id;
  const res = await publishGooglePostAsset(asset, campaign, tenantId);
  if (!res.ok) return res;
  revalidatePath(`/marketing/campaigns/${cid}`);
  return res;
}

// ---- Campaign calendar: schedule / reschedule / unschedule assets ----------

export interface ScheduleCampaignAssetInput {
  campaignId: number;
  assetId: number | null;
  kind: "email" | "social" | "blog";
  externalId: number | null;
  scheduledPostId?: number | null;
  siteId?: number | null;
  /** Irish local time "YYYY-MM-DDTHH:mm" (or ISO string). */
  whenLocal: string;
  channels?: string[];
}

export async function scheduleCampaignAssetAction(
  input: ScheduleCampaignAssetInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(input.campaignId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };

  const when = parseWhen(input.whenLocal);
  if (!when) return { ok: false, error: "Choose a valid date and time." };

  if (input.assetId != null) {
    const asset = getAsset(Number(input.assetId));
    if (!asset || asset.campaignId !== cid) {
      return { ok: false, error: "That asset does not belong to this campaign." };
    }
  }

  if (input.kind === "email") {
    const emailId = Number(input.externalId);
    if (!Number.isInteger(emailId) || emailId <= 0) {
      return { ok: false, error: "This email hasn't been created in Broadcasts yet. Launch the campaign first." };
    }
    const tid = getCurrentMembership()?.tenant.id ?? getCurrentTenant().id;
    const r = scheduleEmailCampaign(emailId, when, { tenantId: tid });
    if (!r.ok) return r;
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true };
  }

  if (input.kind === "social") {
    const channels = normalizeChannels(input.channels);
    const schedId = input.scheduledPostId ? Number(input.scheduledPostId) : null;
    if (schedId && Number.isInteger(schedId) && schedId > 0) {
      const r = rescheduleScheduledPost(schedId, when, channels);
      if (!r.ok) return r;
      revalidatePath(`/marketing/campaigns/${cid}`);
      return { ok: true };
    }
    const carouselId = Number(input.externalId);
    if (!Number.isInteger(carouselId) || carouselId <= 0) {
      return { ok: false, error: "This social post hasn't been designed in Content Studio yet." };
    }
    const r = schedulePost({ carouselSetId: carouselId, scheduledFor: when, channels, campaignId: cid });
    if (!r.ok) return r;
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true };
  }

  if (input.kind === "blog") {
    const postId = Number(input.externalId);
    if (!Number.isInteger(postId) || postId <= 0) {
      return { ok: false, error: "This blog post hasn't been created on your website yet." };
    }
    const post = getBlogPost(postId);
    if (!post || post.siteId == null) return { ok: false, error: "Blog post not found." };
    if (input.siteId != null && post.siteId !== Number(input.siteId)) {
      return { ok: false, error: "Blog post site mismatch." };
    }
    if (post.publishState === "published") {
      return { ok: false, error: "This blog post is already published." };
    }
    if (when.getTime() < Date.now() + 60_000) {
      return { ok: false, error: "Pick a time in the future." };
    }
    setPublishState(post.siteId, post.id, "scheduled", when);
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true };
  }

  return { ok: false, error: "Unsupported asset type." };
}

export interface UnscheduleCampaignAssetInput {
  campaignId: number;
  assetId: number | null;
  kind: "email" | "social" | "blog";
  externalId: number | null;
  scheduledPostId?: number | null;
  siteId?: number | null;
}

export async function unscheduleCampaignAssetAction(
  input: UnscheduleCampaignAssetInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(input.campaignId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };

  if (input.assetId != null) {
    const asset = getAsset(Number(input.assetId));
    if (!asset || asset.campaignId !== cid) {
      return { ok: false, error: "That asset does not belong to this campaign." };
    }
  }

  if (input.kind === "email") {
    const emailId = Number(input.externalId);
    if (!Number.isInteger(emailId) || emailId <= 0) return { ok: false, error: "Email not found." };
    const r = unscheduleEmailCampaign(emailId);
    if (!r.ok) return r;
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true };
  }

  if (input.kind === "social") {
    const schedId = Number(input.scheduledPostId);
    if (!Number.isInteger(schedId) || schedId <= 0) return { ok: false, error: "Scheduled post not found." };
    const r = cancelScheduledPost(schedId);
    if (!r.ok) return r;
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true };
  }

  if (input.kind === "blog") {
    const postId = Number(input.externalId);
    if (!Number.isInteger(postId) || postId <= 0) return { ok: false, error: "Blog post not found." };
    const post = getBlogPost(postId);
    if (!post || post.siteId == null) return { ok: false, error: "Blog post not found." };
    if (post.publishState !== "scheduled") {
      return { ok: false, error: "This blog post is not currently scheduled." };
    }
    setPublishState(post.siteId, post.id, "draft", null);
    revalidatePath(`/marketing/campaigns/${cid}`);
    return { ok: true };
  }

  return { ok: false, error: "Unsupported asset type." };
}

/**
 * One-click Editorial Email Studio upgrade straight from a Campaign Kit email
 * row (/marketing/campaigns/[id]) — designs the linked email_campaigns record
 * with Adonis + studio photos and saves it immediately (works on draft AND
 * scheduled campaign emails).
 */
export async function designCampaignKitEmailAction(
  campaignId: number,
  assetId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const cid = Number(campaignId);
  const aid = Number(assetId);
  const campaign = getCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  const asset = getAsset(aid);
  if (!asset || asset.campaignId !== cid || asset.kind !== "email") {
    return { ok: false, error: "Email asset not found on this campaign." };
  }
  if (asset.externalKind !== "email_campaign" || asset.externalId == null) {
    return { ok: false, error: "Launch the campaign first to create the email in Broadcasts." };
  }
  const emailRow = getEmailCampaign(asset.externalId);
  if (!emailRow) return { ok: false, error: "Linked broadcast email not found." };
  if (emailRow.status !== "draft" && emailRow.status !== "scheduled") {
    return { ok: false, error: `This email is already "${emailRow.status}" and cannot be redesigned.` };
  }

  const tenantId = getCurrentMembership()!.tenant.id;
  const parsed = parseEmailBody(asset.body);
  const subject = emailRow.subject.trim() || parsed?.subject || asset.title;
  const bodyText = emailRow.bodyHtml.trim() || parsed?.content || asset.body;
  const landingUrl = await getCampaignLandingUrl(campaign.slug).catch(() => null);
  const voucherUrl = await voucherStoreUrlForAds(tenantId).catch(() => null);
  const defaultCtaUrl =
    /voucher/i.test(`${campaign.name} ${subject} ${bodyText}`) && voucherUrl
      ? voucherUrl
      : landingUrl && /^https:\/\//i.test(landingUrl)
        ? landingUrl
        : voucherUrl;

  try {
    const { design } = await designEmailWithAi(
      {
        subject,
        bodyText,
        goalHint: `Part of the "${campaign.name}" campaign (${campaign.offer || ""}).`,
        defaultCtaUrl,
      },
      { tenantId, agentKey: "email_design" },
    );
    setEmailDesign(emailRow.id, design);
    revalidatePath(`/marketing/campaigns/${cid}`);
    revalidatePath(`/campaigns/${emailRow.id}`);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof AiCapError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not design this email right now.",
    };
  }
}
