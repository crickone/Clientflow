/**
 * Pure rules for changing single ads, ad sets and campaigns on Meta from
 * Adonis (lib/ads/service: listCampaignAdsLive, setMetaStatus,
 * setAdSetsEndDate). No IO here, so the rules are tested on their own.
 *
 * Objects are named by their Meta ids, so this works for campaigns built in
 * AdonisAgent and for ones made in Meta Ads Manager alike. Ownership is the
 * ad account: an id is only touched when Meta says it belongs to one of the
 * business's connected ad accounts.
 */
import type { CampaignSpec } from "./spec";

export type MetaLevel = "campaign" | "ad_set" | "ad";
export type MetaStatusChange = "active" | "paused" | "deleted";

export const META_STATUS: Record<MetaStatusChange, "ACTIVE" | "PAUSED" | "DELETED"> = {
  active: "ACTIVE",
  paused: "PAUSED",
  deleted: "DELETED",
};

/** At most this many objects in one approval, so a card stays readable. */
export const MAX_IDS_PER_CHANGE = 50;

/** "act_123" and "123" are the same ad account. */
export function sameAdAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (v: string | null | undefined) => String(v ?? "").trim().replace(/^act_/, "");
  return norm(a) !== "" && norm(a) === norm(b);
}

/** Meta object ids are digits. Anything else is refused before a call is made. */
export function cleanMetaIds(raw: unknown): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "Give at least one id (from list_campaign_ads)." };
  const ids = [...new Set(raw.map((v) => String(v ?? "").trim()))];
  const bad = ids.filter((id) => !/^\d{3,30}$/.test(id));
  if (bad.length) return { ok: false, error: `These are not Meta ids: ${bad.slice(0, 5).join(", ")}. Use the ids list_campaign_ads shows.` };
  if (ids.length > MAX_IDS_PER_CHANGE) return { ok: false, error: `At most ${MAX_IDS_PER_CHANGE} at a time.` };
  return { ok: true, ids };
}

/** What Meta returns when asked about an id, before anything is changed. */
export interface MetaObjectInfo {
  id: string;
  name: string;
  accountId: string | null;
  /** Set for ads and ad sets. */
  campaignId: string | null;
  /** Set for ads. */
  adSetId: string | null;
}

/**
 * Check every id is the level asked for and on one of the business's ad
 * accounts. All or nothing: one stranger id refuses the whole change.
 */
export function checkOwnership(
  level: MetaLevel,
  infos: Array<MetaObjectInfo | null>,
  ids: string[],
  adAccountIds: string[],
): { ok: true } | { ok: false; error: string } {
  for (const [i, info] of infos.entries()) {
    const id = ids[i];
    if (!info) return { ok: false, error: `Meta did not find ${id} as ${level === "ad_set" ? "an ad set" : level === "ad" ? "an ad" : "a campaign"}. Check the id and the level with list_campaign_ads.` };
    if (!adAccountIds.some((a) => sameAdAccount(a, info.accountId))) {
      return { ok: false, error: `${id} is not on this business's ad account.` };
    }
    // Ads have an ad set; ad sets have a campaign but no ad set; campaigns have neither.
    const isAd = info.adSetId !== null;
    const isAdSet = !isAd && info.campaignId !== null;
    const actual: MetaLevel = isAd ? "ad" : isAdSet ? "ad_set" : "campaign";
    if (actual !== level) {
      return { ok: false, error: `${id} ("${info.name}") is ${actual === "ad_set" ? "an ad set" : `a${actual === "ad" ? "n ad" : " campaign"}`}, not ${level === "ad_set" ? "an ad set" : `a${level === "ad" ? "n ad" : " campaign"}`}.` };
    }
  }
  return { ok: true };
}

type MetaIds = { campaignId?: string; leadFormId?: string; adSets?: Array<{ adSetId: string; adIds: string[] }> };

/**
 * A deleted ad comes out of the saved plan too, so indexes stay lined up: the plan's
 * ads and the Meta ad ids are kept in the same order. Returns null when the
 * ad is not in this campaign's plan.
 */
export function dropAd(spec: CampaignSpec, metaIds: MetaIds, adId: string): { spec: CampaignSpec; metaIds: MetaIds } | null {
  const sets = metaIds.adSets ?? [];
  for (const [i, entry] of sets.entries()) {
    const j = entry.adIds.indexOf(adId);
    if (j === -1) continue;
    const nextSets = sets.map((e, k) => (k === i ? { ...e, adIds: e.adIds.filter((_, n) => n !== j) } : e));
    const nextSpec: CampaignSpec = {
      ...spec,
      adSets: spec.adSets.map((s, k) => (k === i ? { ...s, ads: s.ads.filter((_, n) => n !== j) } : s)),
    };
    return { spec: nextSpec, metaIds: { ...metaIds, adSets: nextSets } };
  }
  return null;
}

/** A deleted ad set comes out of the plan, keeping plan and Meta ids lined up. */
export function dropAdSet(spec: CampaignSpec, metaIds: MetaIds, adSetId: string): { spec: CampaignSpec; metaIds: MetaIds } | null {
  const sets = metaIds.adSets ?? [];
  const i = sets.findIndex((e) => e.adSetId === adSetId);
  if (i === -1) return null;
  return {
    spec: { ...spec, adSets: spec.adSets.filter((_, k) => k !== i) },
    metaIds: { ...metaIds, adSets: sets.filter((_, k) => k !== i) },
  };
}

/** The index of a Meta ad set in the saved plan, or -1. */
export function adSetIndexOf(metaIds: MetaIds, adSetId: string): number {
  return (metaIds.adSets ?? []).findIndex((e) => e.adSetId === adSetId);
}

/**
 * A new end date for ad sets: a real date, in the future, after the ad set's
 * start when it has one. Returns the ISO string Meta takes.
 */
export function checkEndDate(endAt: unknown, now: number, startAt?: string | null): { ok: true; iso: string } | { ok: false; error: string } {
  const t = Date.parse(String(endAt ?? ""));
  if (!Number.isFinite(t)) return { ok: false, error: "endAt must be a date and time, e.g. 2026-12-07T23:59:00+00:00." };
  if (t <= now) return { ok: false, error: "The end date has to be in the future." };
  if (startAt && Number.isFinite(Date.parse(startAt)) && t <= Date.parse(startAt)) return { ok: false, error: "The end date has to be after the ad set starts." };
  return { ok: true, iso: new Date(t).toISOString() };
}

/** Plain status words for the chat, from Meta's effective_status. */
export function statusWord(effective: string | null | undefined): string {
  switch (String(effective ?? "").toUpperCase()) {
    case "ACTIVE":
      return "running";
    case "PAUSED":
      return "paused";
    case "ADSET_PAUSED":
      return "paused (its ad set is paused)";
    case "CAMPAIGN_PAUSED":
      return "paused (its campaign is paused)";
    case "PENDING_REVIEW":
    case "IN_PROCESS":
      return "in review";
    case "DISAPPROVED":
      return "rejected by Meta";
    case "WITH_ISSUES":
      return "has issues";
    case "ARCHIVED":
      return "archived";
    case "DELETED":
      return "deleted";
    case "":
      return "unknown";
    default:
      return String(effective).toLowerCase().replace(/_/g, " ");
  }
}

// ── What an ad set optimises for ─────────────────────────────────────────

/**
 * What an ad set can be told to optimise for. The pixel events keep the ad
 * set on OFFSITE_CONVERSIONS and change promoted_object.custom_event_type;
 * the last two are optimisation goals of their own, which Meta allows for
 * some campaign objectives only (a Sales campaign usually refuses them).
 */
export const AD_SET_OPTIMISATIONS = [
  "view_content",
  "initiate_checkout",
  "purchase",
  "lead",
  "complete_registration",
  "add_to_cart",
  "landing_page_views",
  "link_clicks",
] as const;
export type AdSetOptimisation = (typeof AD_SET_OPTIMISATIONS)[number];

export const AD_SET_OPTIMISATION_LABEL: Record<AdSetOptimisation, string> = {
  view_content: "View content",
  initiate_checkout: "Initiate checkout",
  purchase: "Purchase",
  lead: "Lead",
  complete_registration: "Complete registration",
  add_to_cart: "Add to cart",
  landing_page_views: "Landing page views",
  link_clicks: "Link clicks",
};

/** The Pixel event (promoted_object.custom_event_type) for each pixel optimisation. */
export const PIXEL_EVENT_OF: Partial<Record<AdSetOptimisation, string>> = {
  view_content: "CONTENT_VIEW",
  initiate_checkout: "INITIATED_CHECKOUT",
  purchase: "PURCHASE",
  lead: "LEAD",
  complete_registration: "COMPLETE_REGISTRATION",
  add_to_cart: "ADD_TO_CART",
};

const GOAL_OF: Partial<Record<AdSetOptimisation, string>> = {
  landing_page_views: "LANDING_PAGE_VIEWS",
  link_clicks: "LINK_CLICKS",
};

export function isAdSetOptimisation(v: unknown): v is AdSetOptimisation {
  return typeof v === "string" && (AD_SET_OPTIMISATIONS as readonly string[]).includes(v);
}

/** A readable name for what an ad set optimises for now, from Meta's fields. */
export function describeOptimisation(goal: string | null | undefined, promoted: Record<string, unknown> | null | undefined): string {
  const g = String(goal ?? "");
  const event = typeof promoted?.custom_event_type === "string" ? promoted.custom_event_type : "";
  if (g === "OFFSITE_CONVERSIONS" && event) {
    const key = (Object.keys(PIXEL_EVENT_OF) as AdSetOptimisation[]).find((k) => PIXEL_EVENT_OF[k] === event);
    return key ? AD_SET_OPTIMISATION_LABEL[key] : event.toLowerCase().replace(/_/g, " ");
  }
  const key = (Object.keys(GOAL_OF) as AdSetOptimisation[]).find((k) => GOAL_OF[k] === g);
  if (key) return AD_SET_OPTIMISATION_LABEL[key];
  return g ? g.toLowerCase().replace(/_/g, " ") : "unknown";
}

/**
 * The fields to POST on an ad set to make it optimise for `target`. A pixel
 * event keeps every other promoted_object key (pixel_id, smart_pse_enabled,
 * ...) and only swaps custom_event_type; fallbackPixelId is used when the ad
 * set has no pixel yet. Null pixel = cannot optimise for a pixel event.
 */
export function optimisationParams(
  target: AdSetOptimisation,
  promoted: Record<string, unknown> | null | undefined,
  fallbackPixelId: string | null,
): { ok: true; params: Record<string, unknown> } | { ok: false; error: string } {
  const goal = GOAL_OF[target];
  if (goal) return { ok: true, params: { optimization_goal: goal } };
  const event = PIXEL_EVENT_OF[target]!;
  const base = promoted && typeof promoted === "object" ? { ...promoted } : {};
  if (!base.pixel_id) {
    if (!fallbackPixelId) return { ok: false, error: "This ad set has no Meta Pixel, so it cannot optimise for a Pixel event. Add the Pixel to the website first: Website, Domains, Tracking." };
    base.pixel_id = fallbackPixelId;
  }
  return { ok: true, params: { optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { ...base, custom_event_type: event } } };
}

/**
 * Meta does not let a published ad set's conversion event or optimisation
 * change ("You can't edit your pixel, conversion event, custom conversion or
 * optimization for an ad set after the ad set is published"). The way
 * forward is new ad sets with the same ads, built as a draft.
 */
export const PUBLISHED_OPTIMISATION_REFUSAL =
  "Meta does not allow changing what a published ad set optimises for. I can build new ad sets with the same ads, saved as a draft.";

const PUBLISHED_STATUSES = new Set(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"]);

/** Published: on or paused (or archived, deleted) on Meta, or it has ever delivered (impressions). */
export function isPublishedAdSet(o: { status?: string | null; effective_status?: string | null; impressions?: number | null }): boolean {
  if (PUBLISHED_STATUSES.has(String(o.status ?? "").toUpperCase())) return true;
  if (PUBLISHED_STATUSES.has(String(o.effective_status ?? "").toUpperCase())) return true;
  return Number(o.impressions ?? 0) > 0;
}
