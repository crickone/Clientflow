"use server";

import { resolvePlace, suggestPlaces } from "@/lib/ads/geocode";
import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { invalidateAdsOverviewCache } from "@/lib/ads/accountInsights";
import { getAdCreative } from "@/lib/ads/creatives";
import { adSpecsFromCreative } from "@/lib/ads/fromCreative";
import { getBusinessProfile } from "@/lib/businessProfile";
import {
  AdsError,
  addAdsToCampaign,
  createAdDraft,
  deleteAdDraft,
  launchAdCampaign,
  listLeadForms,
  refreshAdInsights,
  searchAdCities,
  searchAdInterests,
  setAdCampaignMarketingCampaign,
  setAdCampaignPlatforms,
  setAdCampaignStatus,
  setAdSetBudget,
  setCampaignBudget,
  updateAdDraft,
} from "@/lib/ads/service";
import type { CampaignSpec, Platforms } from "@/lib/ads/spec";

/**
 * Server actions for the ads manager. Admin-only: launching, resuming and
 * budget changes spend the business's money on its own ad account. Every
 * result is typed; Meta's refusal reasons are passed through in plain words.
 */
export type AdsResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T> | T, opts: { revalidate?: boolean } = {}): Promise<AdsResult<T>> {
  try {
    await requireAdmin();
    const data = await fn();
    // Lookups (place suggestions on every keystroke) change nothing: skip it.
    if (opts.revalidate !== false) {
      invalidateAdsOverviewCache();
      revalidatePath("/marketing/ads");
    }
    return { ok: true, data };
  } catch (err) {
    if (err instanceof AdsError) return { ok: false, error: err.message };
    // Next's redirect() (from requireAdmin) must propagate.
    if (err && typeof err === "object" && "digest" in err) throw err;
    console.error("[ads] action failed:", err);
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong." };
  }
}

/** `marketingCampaignId`: the marketing campaign the ads are part of; null = none, undefined = leave it. */
export async function saveAdDraftAction(id: number | null, adAccountId: string, spec: CampaignSpec, marketingCampaignId?: number | null): Promise<AdsResult<{ id: number }>> {
  return run(async () => {
    const me = await requireAdmin();
    const row = id
      ? updateAdDraft(id, { adAccountId, spec, marketingCampaignId })
      : createAdDraft({ adAccountId, spec, createdBy: me.email ?? String(me.id), marketingCampaignId });
    return { id: row.id };
    // Drafts autosave as the operator types; the ads pages render fresh anyway.
  }, { revalidate: false });
}

export async function deleteAdDraftAction(id: number): Promise<AdsResult> {
  return run(() => { deleteAdDraft(id); return undefined; });
}

/** Where a campaign's ads show; on a live campaign every ad set is updated on Meta. */
export async function setAdPlacementsAction(id: number, platforms: Platforms): Promise<AdsResult> {
  return run(async () => { await setAdCampaignPlatforms(id, platforms); return undefined; });
}

/** The marketing campaign a launched ad campaign is part of (null = none). Changes nothing on Meta. */
export async function setAdMarketingCampaignAction(id: number, marketingCampaignId: number | null): Promise<AdsResult> {
  return run(async () => { setAdCampaignMarketingCampaign(id, marketingCampaignId); return undefined; });
}

export async function launchAdCampaignAction(id: number): Promise<AdsResult> {
  return run(async () => { await launchAdCampaign(id); return undefined; });
}

export async function setAdCampaignStatusAction(id: number, status: "active" | "paused" | "archived"): Promise<AdsResult> {
  return run(async () => { await setAdCampaignStatus(id, status); return undefined; });
}

export async function setAdSetBudgetAction(id: number, adSetIndex: number, dailyBudget: number): Promise<AdsResult> {
  return run(async () => { await setAdSetBudget(id, adSetIndex, Number(dailyBudget)); return undefined; });
}

export async function setCampaignBudgetAction(id: number, dailyBudget: number): Promise<AdsResult> {
  return run(async () => { await setCampaignBudget(id, Number(dailyBudget)); return undefined; });
}

export async function refreshAdInsightsAction(id: number): Promise<AdsResult> {
  return run(async () => { await refreshAdInsights(id); return undefined; });
}

export async function searchInterestsAction(q: string) {
  return run(() => searchAdInterests(String(q ?? "")));
}

export async function searchCitiesAction(q: string) {
  return run(() => searchAdCities(String(q ?? "")));
}

/** Place suggestions as the operator types, for the audience map. Admin-only like the rest. */
export async function suggestPlacesAction(q: string) {
  return run(() => suggestPlaces(String(q ?? "")), { revalidate: false });
}

/** Coordinates for a picked suggestion that came without them. */
export async function resolvePlaceAction(label: string) {
  return run(() => resolvePlace(String(label ?? "")), { revalidate: false });
}

/** The Page's own instant forms, for a leads campaign to reuse. */
export async function listLeadFormsAction() {
  return run(() => listLeadForms(), { revalidate: false });
}

/** Add a Content Studio ad to one ad set of an existing campaign. */
export async function addCreativeToCampaignAction(
  adId: number,
  campaignId: number,
  adSetIndex: number,
  variants?: number[] | null,
): Promise<AdsResult<{ added: number; live: boolean }>> {
  return run(async () => {
    const ad = getAdCreative(adId);
    if (!ad) throw new AdsError("That ad is no longer in Content Studio.");
    const ads = adSpecsFromCreative(ad, getBusinessProfile().website, Array.isArray(variants) ? variants.filter((n) => Number.isInteger(n)) : null);
    if (ads.length === 0) throw new AdsError("This ad has not finished being made yet.");
    const row = await addAdsToCampaign(campaignId, adSetIndex, ads);
    return { added: ads.length, live: row.status === "active" || row.status === "paused" };
  });
}
