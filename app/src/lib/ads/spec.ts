/**
 * The ads manager's plan for one Meta campaign, and the pure translation of
 * that plan into Marketing API parameters. No I/O and no `server-only`, so the
 * rules (objective -> optimisation, budget minor units, targeting shape, what
 * each objective requires) are unit-tested directly.
 *
 * A plan is one campaign with one or more ad sets (budget, schedule,
 * audience), each holding one or more ads (a Content Studio design plus the
 * words around it). Budgets live on the ad sets. The campaign is created PAUSED
 * and only switched on once the whole tree exists (lib/ads/service.ts).
 */

export const OBJECTIVES = ["awareness", "traffic", "engagement", "leads", "website_leads", "sales", "messages"] as const;
export type Objective = (typeof OBJECTIVES)[number];

export const OBJECTIVE_LABEL: Record<Objective, string> = {
  awareness: "Awareness (reach people nearby)",
  traffic: "Traffic (visits to your website)",
  engagement: "Engagement (likes, comments, shares)",
  leads: "Leads (an instant form; leads land in your pipeline)",
  website_leads: "Website leads (enquiries on your website or a campaign page)",
  sales: "Sales (people likely to buy your offer online)",
  messages: "Messages (opens a Messenger or Instagram chat)",
};

/**
 * What a Sales campaign tells Meta to find more of, all measured by the
 * business's Pixel (and our server-side events, lib/facebook/capi.ts).
 * Meta learns best with dozens of a week; a small clinic sells far fewer, so
 * an earlier step of the same funnel gives it enough to learn from while the
 * ads still lead to the offer.
 */
export const CONVERSION_EVENTS = ["PURCHASE", "INITIATED_CHECKOUT", "CONTENT_VIEW"] as const;
export type ConversionEvent = (typeof CONVERSION_EVENTS)[number];

export const CONVERSION_EVENT_LABEL: Record<ConversionEvent, string> = {
  PURCHASE: "Purchases (best once the offer sells a few a week)",
  INITIATED_CHECKOUT: "Checkouts started (more to learn from while sales are few)",
  CONTENT_VIEW: "Offer page views (the most signal, the least intent)",
};

/**
 * The standard website events whose absence at Meta makes a Sales campaign
 * optimise for offer views instead (lib/facebook/capi.ts checkMetaCounts
 * finds them; Meta's health and wellness rules can drop them). Never
 * renamed to get past Meta: the campaign optimises for an event Meta counts.
 * Website leads keep optimising for Lead.
 */
const LOWER_FUNNEL: Record<string, string> = { InitiateCheckout: "checkouts", Purchase: "purchases" };

/** The lower-funnel events, of those Meta is not counting. */
export function blockedLowerFunnel(uncounted: readonly string[]): string[] {
  return Object.keys(LOWER_FUNNEL).filter((e) => uncounted.includes(e));
}

/**
 * A Sales campaign's default conversion event for a business: View content
 * (CONTENT_VIEW) while Meta is not counting its checkout or purchase events,
 * else none (Purchase as before). Meta does not let a published ad set's
 * event change, so it has to be right when the ad set is made.
 */
export function defaultConversionEvent(objective: Objective, uncounted: readonly string[]): "CONTENT_VIEW" | null {
  if (objective !== "sales") return null;
  return blockedLowerFunnel(uncounted).length ? "CONTENT_VIEW" : null;
}

/** The one line the builder shows when it defaults to View content, or null. */
export function conversionDefaultNote(objective: Objective, uncounted: readonly string[]): string | null {
  if (!defaultConversionEvent(objective, uncounted)) return null;
  const words = blockedLowerFunnel(uncounted).map((e) => LOWER_FUNNEL[e]);
  const list = words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  return `Meta is not counting ${list} from your site, so this optimises for people viewing the offer.`;
}

/** A plan with no conversion event chosen gets the business's default (the operator's choice always stands). */
export function withConversionDefault(spec: CampaignSpec, uncounted: readonly string[]): CampaignSpec {
  if (spec.conversionEvent) return spec;
  const d = defaultConversionEvent(spec.objective, uncounted);
  return d ? { ...spec, conversionEvent: d } : spec;
}

/** Objectives that send people to a website and are measured by the Pixel. */
export const PIXEL_OBJECTIVES: ReadonlySet<Objective> = new Set<Objective>(["sales", "website_leads"]);

/** Where the ads show. "both" leaves placements to Meta (Facebook, Instagram and their Stories and Reels). */
export const PLATFORMS = ["both", "facebook", "instagram"] as const;
export type Platforms = (typeof PLATFORMS)[number];

export const PLATFORM_LABEL: Record<Platforms, string> = {
  both: "Facebook and Instagram",
  facebook: "Facebook only",
  instagram: "Instagram only",
};

/** A plan's placement choice; plans saved before it existed show on both. */
export function platformsOf(spec: Pick<CampaignSpec, "platforms">): Platforms {
  return spec.platforms && (PLATFORMS as readonly string[]).includes(spec.platforms) ? spec.platforms : "both";
}

/** What is wrong with a placement choice for this plan, in plain words. */
export function placementProblems(spec: Pick<CampaignSpec, "platforms" | "objective" | "messageDestination">): string[] {
  if (spec.platforms !== undefined && !(PLATFORMS as readonly string[]).includes(spec.platforms)) return ["Pick where the ads show: Facebook and Instagram, Facebook only, or Instagram only."];
  const p = platformsOf(spec);
  if (spec.objective === "messages") {
    const dest = spec.messageDestination ?? "messenger";
    if (p === "facebook" && dest === "instagram") return ["An ad that opens an Instagram chat has to show on Instagram. Show it on Instagram, or on both."];
    if (p === "instagram" && dest === "messenger") return ["An ad that opens a Messenger chat has to show on Facebook. Show it on Facebook, or on both."];
  }
  return [];
}

export const CTAS = ["LEARN_MORE", "BOOK_NOW", "SIGN_UP", "CONTACT_US", "GET_OFFER", "SHOP_NOW", "MESSAGE_PAGE", "APPLY_NOW", "SUBSCRIBE"] as const;
export type Cta = (typeof CTAS)[number];

export interface InterestRef {
  id: string;
  name: string;
}

/** A city (Meta location key) with a radius, or a whole country. */
export type LocationRef =
  | { kind: "city"; key: string; name: string; radiusKm: number }
  | { kind: "country"; code: string; name: string }
  /** A pin dropped on the map with a radius: Meta's custom_locations. */
  | { kind: "point"; lat: number; lng: number; name: string; radiusKm: number };

export interface AudienceSpec {
  locations: LocationRef[];
  ageMin: number;
  ageMax: number;
  /** Empty = everyone. */
  genders: Array<"male" | "female">;
  interests: InterestRef[];
  /** Let Meta widen the audience beyond the interests when it finds better results. */
  advantageAudience: boolean;
  /**
   * Retargeting: only people who, on the business's Pixel in the last 30 days,
   * viewed an offer or started a checkout, and did not buy.
   */
  retarget?: Retarget | null;
  /** Leave out the business's existing clients (a customer-list audience). */
  excludeClients?: boolean;
  /** Meta audience ids, resolved at launch (lib/ads/service.ts); targeting carries them. */
  customAudienceIds?: string[];
  excludedAudienceIds?: string[];
}

export const RETARGETS = ["viewed_offer", "started_checkout"] as const;
export type Retarget = (typeof RETARGETS)[number];
export const RETARGET_LABEL: Record<Retarget, string> = {
  viewed_offer: "People who viewed an offer and did not buy",
  started_checkout: "People who started a checkout and did not buy",
};

/**
 * The rule for a Pixel audience: who did `event` in the last 30 days, minus
 * anyone who bought. Meta's website custom audience rule format.
 */
export function websiteAudienceRule(pixelId: string, retarget: Retarget): Record<string, unknown> {
  const days30 = 30 * 24 * 60 * 60;
  const source = [{ id: pixelId, type: "pixel" }];
  const event = retarget === "started_checkout" ? "InitiateCheckout" : "ViewContent";
  return {
    inclusions: { operator: "or", rules: [{ event_sources: source, retention_seconds: days30, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: event }] } }] },
    exclusions: { operator: "or", rules: [{ event_sources: source, retention_seconds: days30, filter: { operator: "and", filters: [{ field: "event", operator: "eq", value: "Purchase" }] } }] },
  };
}

export interface AdCreativeSpec {
  /**
   * Where the picture comes from: a Content Studio design's rendered slides
   * (the default), photos from the Content Studio library (uploads), a
   * Content Studio video ad, or a video the business uploaded to the library.
   */
  source?: "design" | "library" | "video" | "library_video";
  /** Content Studio design (carousel set) whose rendered slides are the images. */
  designId: number;
  /** source "library": the photos, in order. One = single image, more = carousel. */
  imageAssetIds?: number[];
  /** source "video": the Content Studio video ad (ad_creatives id) whose renders run. */
  adCreativeId?: number;
  /** source "library_video": the video in the Content Studio library (asset id), run as it was uploaded. */
  videoAssetId?: number;
  /**
   * With several images: "single" uses the first only; "carousel" shows them
   * all, in order, as carousel cards; "options" gives Meta every image to
   * pick the best one per person (Ads Manager's multiple media).
   */
  format: "single" | "carousel" | "options";
  primaryText: string;
  headline: string;
  /** Up to 4 more main texts and headlines for Meta to test (Ads Manager's text options). */
  extraTexts?: string[];
  extraHeadlines?: string[];
  description?: string;
  cta: Cta;
  /** Website link for traffic / awareness / engagement ads. */
  linkUrl?: string;
}

export interface AdSpec {
  name: string;
  creative: AdCreativeSpec;
}

export interface AdSetSpec {
  name: string;
  /** In the ad account's currency, major units (e.g. 10 = EUR 10.00 a day). */
  dailyBudget: number;
  /** ISO datetimes; start defaults to "when launched", end to "until paused". */
  startAt?: string | null;
  endAt?: string | null;
  audience: AudienceSpec;
  ads: AdSpec[];
}

export interface LeadFormSpec {
  /**
   * An instant form that already exists on the Page (made in Meta), by id.
   * When set, the ads use it as it is and the fields below are ignored.
   */
  existingFormId?: string | null;
  name: string;
  /** The intro shown at the top of the form. */
  headline: string;
  /** Which fields Meta pre-fills from the person's profile. */
  fields: Array<"FULL_NAME" | "EMAIL" | "PHONE">;
  privacyPolicyUrl: string;
  /** Where the "done" button sends people. */
  thankYouUrl: string;
}

export interface CampaignSpec {
  name: string;
  objective: Objective;
  adSets: AdSetSpec[];
  /** Required when objective is "leads". */
  leadForm?: LeadFormSpec | null;
  /**
   * Who the ads promote and who pays, shown to people in the EU (Digital
   * Services Act; Meta's dsa_beneficiary / dsa_payor). Blank = the Page name.
   */
  advertiser?: string | null;
  /** For "messages": which inbox the ad opens. */
  messageDestination?: "messenger" | "instagram";
  /** Where the ads show. Absent = both (Meta places them). */
  platforms?: Platforms;
  /** For "sales": what Meta optimises for. Absent: the business default (withConversionDefault), else PURCHASE. */
  conversionEvent?: ConversionEvent;
  /**
   * One daily budget for the whole campaign (Meta's Advantage campaign budget),
   * in major units. Meta shares it across the ad sets, so the ad sets carry no
   * budget of their own. Absent or null = each ad set has its own dailyBudget.
   */
  campaignBudget?: number | null;
}

/** Whether the plan uses one campaign-level budget instead of one per ad set. */
export function usesCampaignBudget(spec: Pick<CampaignSpec, "campaignBudget">): boolean {
  return typeof spec.campaignBudget === "number" && spec.campaignBudget > 0;
}

const MIN_DAILY_BUDGET = 1;
const MAX_DAILY_BUDGET = 1000;

function isHttpsUrl(v: string | undefined | null): boolean {
  if (!v) return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

/** Every problem with a plan, in plain words; empty when it can be launched. */
export function validateSpec(spec: CampaignSpec): string[] {
  const errors: string[] = [];
  if (!spec.name?.trim()) errors.push("The campaign needs a name.");
  if (!OBJECTIVES.includes(spec.objective)) errors.push("Pick an objective.");
  if (!spec.adSets?.length) errors.push("Add at least one ad set.");
  errors.push(...placementProblems(spec));

  const sharedBudget = usesCampaignBudget(spec);
  if (spec.campaignBudget !== undefined && spec.campaignBudget !== null) {
    const cap = MAX_DAILY_BUDGET * Math.max(1, spec.adSets?.length ?? 1);
    if (!(spec.campaignBudget >= MIN_DAILY_BUDGET)) errors.push(`The campaign budget must be at least ${MIN_DAILY_BUDGET} a day.`);
    else if (spec.campaignBudget > cap) errors.push(`The campaign budget is capped at ${cap} a day here; raise it in Ads Manager if you really mean it.`);
  }

  if (spec.objective === "leads") {
    const f = spec.leadForm;
    if (!f) errors.push("A leads campaign needs an instant form.");
    else if (f.existingFormId !== undefined && f.existingFormId !== null) {
      if (!String(f.existingFormId).trim()) errors.push("Pick the instant form from your Page.");
    } else {
      if (!f.name?.trim()) errors.push("The instant form needs a name.");
      if (!f.fields?.length) errors.push("The instant form needs at least one field.");
      if (!isHttpsUrl(f.privacyPolicyUrl)) errors.push("The instant form needs your privacy policy link (https).");
      if (!isHttpsUrl(f.thankYouUrl)) errors.push("The instant form needs a website link for its thank-you button (https).");
    }
  }

  (spec.adSets ?? []).forEach((set, i) => {
    const where = `Ad set ${i + 1}${set.name ? ` ("${set.name}")` : ""}`;
    if (!set.name?.trim()) errors.push(`${where} needs a name.`);
    if (!sharedBudget && !(set.dailyBudget >= MIN_DAILY_BUDGET)) errors.push(`${where}: the daily budget must be at least ${MIN_DAILY_BUDGET}.`);
    if (!sharedBudget && set.dailyBudget > MAX_DAILY_BUDGET) errors.push(`${where}: the daily budget is capped at ${MAX_DAILY_BUDGET} a day here; raise it in Ads Manager if you really mean it.`);
    if (set.startAt && set.endAt && Date.parse(set.endAt) <= Date.parse(set.startAt)) errors.push(`${where}: the end must be after the start.`);
    if (set.endAt && Date.parse(set.endAt) <= Date.now()) errors.push(`${where}: the end date is in the past.`);
    const a = set.audience;
    if (!a?.locations?.length) errors.push(`${where} needs at least one location.`);
    if (!(a?.ageMin >= 18 && a?.ageMax <= 65 && a.ageMin <= a.ageMax)) errors.push(`${where}: ages must be between 18 and 65, youngest first.`);
    for (const loc of a?.locations ?? []) {
      if ((loc.kind === "city" || loc.kind === "point") && !(loc.radiusKm >= 1 && loc.radiusKm <= 80)) errors.push(`${where}: a radius around ${loc.name} must be 1 to 80 km.`);
      if (loc.kind === "point" && !(Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180)) errors.push(`${where}: the pin "${loc.name}" is not a real place.`);
    }
    if (!set.ads?.length) errors.push(`${where} needs at least one ad.`);
    (set.ads ?? []).forEach((ad, j) => {
      const at = `${where}, ad ${j + 1}`;
      const c = ad.creative;
      if (!ad.name?.trim()) errors.push(`${at} needs a name.`);
      if (c?.source === "library") {
        const n = c.imageAssetIds?.length ?? 0;
        if (n === 0) errors.push(`${at} needs at least one photo.`);
        if (n > 10) errors.push(`${at}: at most 10 photos in one ad.`);
      } else if (c?.source === "video") {
        if (!c.adCreativeId) errors.push(`${at} needs a video ad from Content Studio.`);
      } else if (c?.source === "library_video") {
        if (!(Number(c.videoAssetId) > 0)) errors.push(`${at} needs a video from your library.`);
      } else if (!c?.designId) errors.push(`${at} needs a Content Studio design.`);
      if ((c?.extraTexts?.length ?? 0) > 4) errors.push(`${at}: at most 5 main texts.`);
      if ((c?.extraHeadlines?.length ?? 0) > 4) errors.push(`${at}: at most 5 headlines.`);
      if (c?.extraTexts?.some((t) => !t.trim()) || c?.extraHeadlines?.some((t) => !t.trim())) errors.push(`${at} has an empty text option: fill it in or remove it.`);
      if (!c?.primaryText?.trim()) errors.push(`${at} needs its main text.`);
      if (!c?.headline?.trim()) errors.push(`${at} needs a headline.`);
      if ((spec.objective === "traffic" || spec.objective === "awareness" || spec.objective === "engagement" || PIXEL_OBJECTIVES.has(spec.objective)) && !isHttpsUrl(c?.linkUrl)) {
        errors.push(`${at} needs a website link (https).`);
      }
    });
  });
  return errors;
}

/** Meta's ad set settings for an objective. */
export function objectiveSettings(spec: CampaignSpec): {
  metaObjective: string;
  optimizationGoal: string;
  billingEvent: string;
  destinationType?: string;
  needsPagePromotedObject: boolean;
  /** For website conversions: the Pixel event Meta optimises for (promoted_object.custom_event_type). */
  pixelEvent?: string;
} {
  switch (spec.objective) {
    case "sales":
      return {
        metaObjective: "OUTCOME_SALES",
        optimizationGoal: "OFFSITE_CONVERSIONS",
        billingEvent: "IMPRESSIONS",
        destinationType: "WEBSITE",
        needsPagePromotedObject: false,
        pixelEvent: spec.conversionEvent && (CONVERSION_EVENTS as readonly string[]).includes(spec.conversionEvent) ? spec.conversionEvent : "PURCHASE",
      };
    case "website_leads":
      return { metaObjective: "OUTCOME_LEADS", optimizationGoal: "OFFSITE_CONVERSIONS", billingEvent: "IMPRESSIONS", destinationType: "WEBSITE", needsPagePromotedObject: false, pixelEvent: "LEAD" };
    case "awareness":
      return { metaObjective: "OUTCOME_AWARENESS", optimizationGoal: "REACH", billingEvent: "IMPRESSIONS", needsPagePromotedObject: false };
    case "traffic":
      return { metaObjective: "OUTCOME_TRAFFIC", optimizationGoal: "LINK_CLICKS", billingEvent: "IMPRESSIONS", destinationType: "WEBSITE", needsPagePromotedObject: false };
    case "engagement":
      return { metaObjective: "OUTCOME_ENGAGEMENT", optimizationGoal: "POST_ENGAGEMENT", billingEvent: "IMPRESSIONS", destinationType: "ON_POST", needsPagePromotedObject: false };
    case "leads":
      return { metaObjective: "OUTCOME_LEADS", optimizationGoal: "LEAD_GENERATION", billingEvent: "IMPRESSIONS", destinationType: "ON_AD", needsPagePromotedObject: true };
    case "messages":
      return {
        metaObjective: "OUTCOME_ENGAGEMENT",
        optimizationGoal: "CONVERSATIONS",
        billingEvent: "IMPRESSIONS",
        destinationType: spec.messageDestination === "instagram" ? "INSTAGRAM_DIRECT" : "MESSENGER",
        needsPagePromotedObject: true,
      };
  }
}

/** Major units -> the minor units Meta expects for budgets (EUR 10.50 -> 1050). */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

/** The targeting object for an ad set. A placement other than "both" limits it to that platform (all its positions). */
export function buildTargeting(a: AudienceSpec, platforms: Platforms = "both"): Record<string, unknown> {
  const cities = a.locations.filter((l): l is Extract<LocationRef, { kind: "city" }> => l.kind === "city");
  const countries = a.locations.filter((l): l is Extract<LocationRef, { kind: "country" }> => l.kind === "country");
  const geo: Record<string, unknown> = {};
  if (cities.length) geo.cities = cities.map((c) => ({ key: c.key, radius: c.radiusKm, distance_unit: "kilometer" }));
  if (countries.length) geo.countries = countries.map((c) => c.code);
  const points = a.locations.filter((l): l is Extract<LocationRef, { kind: "point" }> => l.kind === "point");
  if (points.length) {
    geo.custom_locations = points.map((p) => ({
      latitude: Number(p.lat.toFixed(6)),
      longitude: Number(p.lng.toFixed(6)),
      radius: p.radiusKm,
      distance_unit: "kilometer",
    }));
  }
  const t: Record<string, unknown> = {
    geo_locations: geo,
    age_min: a.ageMin,
    age_max: a.ageMax,
    targeting_automation: { advantage_audience: a.advantageAudience ? 1 : 0 },
  };
  // With Advantage+ audience, Meta treats ages as a SUGGESTION: the hard
  // limits must stay wide (minimum no higher than 25, maximum 65+) and the
  // preferred range goes in age_range. A narrower hard range is refused with
  // "This ad set can't be published" (code 100 / subcode 3858196).
  if (a.advantageAudience && (a.ageMin > 25 || a.ageMax < 65)) {
    t.age_min = Math.min(a.ageMin, 25);
    t.age_max = 65;
    t.age_range = [a.ageMin, a.ageMax];
  }
  if (a.genders.length === 1) t.genders = [a.genders[0] === "male" ? 1 : 2];
  if (a.interests.length) t.flexible_spec = [{ interests: a.interests.map((i) => ({ id: i.id, name: i.name })) }];
  if (a.customAudienceIds?.length) t.custom_audiences = a.customAudienceIds.map((id) => ({ id }));
  if (a.excludedAudienceIds?.length) t.excluded_custom_audiences = a.excludedAudienceIds.map((id) => ({ id }));
  if (platforms !== "both") t.publisher_platforms = [platforms];
  return t;
}

export interface AdSetContext {
  campaignId: string;
  pageId: string;
  /** Fallback for spec.advertiser: the ad account's registered beneficiary, or the Page name. */
  advertiser?: string | null;
  /** Who pays, when the ad account registers a different payer. Defaults to the advertiser. */
  payor?: string | null;
  /** The business's Meta Pixel, for website conversion objectives (sales, website_leads). */
  pixelId?: string | null;
}

/** POST /act_<id>/adsets parameters for one ad set (its campaign is the on/off switch). */
export function buildAdSetParams(spec: CampaignSpec, set: AdSetSpec, ctx: AdSetContext): Record<string, unknown> {
  const o = objectiveSettings(spec);
  const params: Record<string, unknown> = {
    name: set.name,
    campaign_id: ctx.campaignId,
    billing_event: o.billingEvent,
    optimization_goal: o.optimizationGoal,
    targeting: buildTargeting(set.audience, platformsOf(spec)),
    // ACTIVE under a campaign that stays PAUSED until the whole tree exists, so
    // switching the campaign on is the single launch switch.
    status: "ACTIVE",
  };
  // With a campaign budget, Meta shares it across the ad sets: the budget and
  // bid strategy live on the campaign and an ad set carrying them is refused.
  if (!usesCampaignBudget(spec)) {
    params.daily_budget = toMinorUnits(set.dailyBudget);
    params.bid_strategy = "LOWEST_COST_WITHOUT_CAP";
  }
  if (o.destinationType) params.destination_type = o.destinationType;
  if (o.needsPagePromotedObject) params.promoted_object = { page_id: ctx.pageId };
  if (o.pixelEvent) params.promoted_object = { pixel_id: ctx.pixelId, custom_event_type: o.pixelEvent };
  // EU Digital Services Act: every ad set says who it promotes and who paid.
  // Meta refuses EU-targeted ad sets without them ("Enter the person or
  // organization being promoted by an ad").
  const advertiser = (spec.advertiser ?? "").trim() || (ctx.advertiser ?? "").trim();
  if (advertiser) {
    params.dsa_beneficiary = advertiser;
    params.dsa_payor = (spec.advertiser ?? "").trim() || (ctx.payor ?? "").trim() || advertiser;
  }
  if (set.startAt) params.start_time = new Date(set.startAt).toISOString();
  if (set.endAt) params.end_time = new Date(set.endAt).toISOString();
  return params;
}

/**
 * POST /act_<id>/campaigns parameters (created PAUSED). Budgets live on the ad
 * sets, unless the plan has a campaign budget: then the campaign carries the
 * daily budget and bid strategy, and is_adset_budget_sharing_enabled (which is
 * only for ad-set budgets) is left out.
 */
export function buildCampaignParams(spec: CampaignSpec): Record<string, unknown> {
  const params: Record<string, unknown> = {
    name: spec.name,
    objective: objectiveSettings(spec).metaObjective,
    status: "PAUSED",
    buying_type: "AUCTION",
    special_ad_categories: [],
  };
  if (usesCampaignBudget(spec)) {
    params.daily_budget = toMinorUnits(spec.campaignBudget as number);
    params.bid_strategy = "LOWEST_COST_WITHOUT_CAP";
  } else {
    params.is_adset_budget_sharing_enabled = false;
  }
  return params;
}

export type AdTrackingSpec = { "action.type": ["offsite_conversion"]; fb_pixel: [string] };

/**
 * Ad-level `tracking_specs` for Meta Website events (the "Website events"
 * checkbox in Ads Manager). Passed on POST /act_<id>/ads so Meta attributes
 * website conversions to the ad regardless of objective or account defaults.
 */
export function buildAdTrackingSpecs(pixelId: string | null | undefined): AdTrackingSpec[] | undefined {
  const id = (pixelId ?? "").trim();
  if (!id) return undefined;
  return [{ "action.type": ["offsite_conversion"], fb_pixel: [id] }];
}

export interface CreativeContext {
  pageId: string;
  instagramUserId: string | null;
  /** Uploaded image hashes in slide order (one for a single-image ad). */
  imageHashes: string[];
  leadFormId: string | null;
}

const MESSENGER_LINK = "https://fb.com/messenger_doc/";

/** POST /act_<id>/adcreatives parameters for one ad. */
export function buildCreativeParams(spec: CampaignSpec, ad: AdSpec, ctx: CreativeContext): Record<string, unknown> {
  const c = ad.creative;
  let link = c.linkUrl ?? "";
  // Meta's own "Get offer" button on a website link is GET_OFFER_VIEW; plain
  // GET_OFFER shows as "Unknown" in Ads Manager on these ads (lead forms keep it).
  let callToAction: Record<string, unknown> = { type: c.cta === "GET_OFFER" ? "GET_OFFER_VIEW" : c.cta, value: { link } };
  if (spec.objective === "leads") {
    // Meta needs a link on a lead ad even though the button opens the form;
    // fb.me is Meta's own placeholder for exactly this.
    link = c.linkUrl || spec.leadForm?.thankYouUrl || "https://fb.me/";
    callToAction = { type: c.cta === "MESSAGE_PAGE" ? "SIGN_UP" : c.cta, value: { lead_gen_form_id: ctx.leadFormId } };
  } else if (spec.objective === "messages") {
    link = MESSENGER_LINK;
    callToAction = {
      type: "MESSAGE_PAGE",
      value: { app_destination: spec.messageDestination === "instagram" ? "INSTAGRAM_DIRECT" : "MESSENGER" },
    };
  }

  const linkData: Record<string, unknown> = {
    link,
    message: c.primaryText,
    call_to_action: callToAction,
  };
  // Library photos: several make a carousel. A design follows its format.
  if (c.format !== "options" && (c.source === "library" || c.format === "carousel") && ctx.imageHashes.length > 1) {
    linkData.child_attachments = ctx.imageHashes.slice(0, 10).map((hash) => ({
      image_hash: hash,
      link,
      name: c.headline,
      ...(c.description ? { description: c.description } : {}),
      call_to_action: callToAction,
    }));
    linkData.multi_share_optimized = true;
  } else {
    linkData.image_hash = ctx.imageHashes[0];
    linkData.name = c.headline;
    if (c.description) linkData.description = c.description;
  }

  const storySpec: Record<string, unknown> = { page_id: ctx.pageId, link_data: linkData };
  if (ctx.instagramUserId) storySpec.instagram_user_id = ctx.instagramUserId;
  return { name: ad.name, object_story_spec: storySpec };
}

/** POST /<page-id>/leadgen_forms parameters for the campaign's instant form. */
/** The ad's main texts and headlines, the first being the one shown by default. */
export function textOptions(c: AdCreativeSpec): { texts: string[]; headlines: string[] } {
  const clean = (a: Array<string | undefined>) => a.map((t) => (t ?? "").trim()).filter(Boolean).slice(0, 5);
  return { texts: clean([c.primaryText, ...(c.extraTexts ?? [])]), headlines: clean([c.headline, ...(c.extraHeadlines ?? [])]) };
}

/** Whether Meta gets choices to test: several texts, headlines, or images as options. */
export function hasVariants(c: AdCreativeSpec, imageCount: number): boolean {
  const { texts, headlines } = textOptions(c);
  return texts.length > 1 || headlines.length > 1 || (c.format === "options" && imageCount > 1);
}

/**
 * The creative as Ads Manager builds it when you add text options or several
 * images: one creative whose asset_feed_spec lists the choices, and Meta
 * picks the best combination per person (optimization_type
 * DEGREES_OF_FREEDOM; up to 5 texts, 5 headlines, 10 images).
 */
export function buildAssetFeedCreativeParams(spec: CampaignSpec, ad: AdSpec, ctx: CreativeContext): Record<string, unknown> {
  const c = ad.creative;
  const { texts, headlines } = textOptions(c);
  const base = buildCreativeParams(spec, ad, ctx) as { object_story_spec: { link_data: { link: string; call_to_action: { type: string; value: Record<string, unknown> } } } };
  const ld = base.object_story_spec.link_data;
  const storySpec: Record<string, unknown> = { page_id: ctx.pageId };
  if (ctx.instagramUserId) storySpec.instagram_user_id = ctx.instagramUserId;
  const feed: Record<string, unknown> = {
    images: ctx.imageHashes.slice(0, 10).map((hash) => ({ hash })),
    bodies: texts.map((text) => ({ text })),
    titles: headlines.map((text) => ({ text })),
    link_urls: [{ website_url: ld.link }],
    call_to_action_types: [ld.call_to_action.type],
    ad_formats: [ctx.imageHashes.length > 1 && c.format === "carousel" ? "CAROUSEL_IMAGE" : "SINGLE_IMAGE"],
    optimization_type: "DEGREES_OF_FREEDOM",
  };
  if (c.description) feed.descriptions = [{ text: c.description }];
  // Lead form / chat destination travel with the call to action.
  if (Object.keys(ld.call_to_action.value ?? {}).some((k) => k !== "link")) {
    feed.call_to_actions = [{ type: ld.call_to_action.type, value: ld.call_to_action.value }];
  }
  return { name: ad.name, object_story_spec: storySpec, asset_feed_spec: feed };
}

/**
 * The fallback when Meta will not take an asset feed for this kind of ad:
 * the same choices as separate ads (text i with headline i and image i,
 * cycling), which Meta then tests against each other. At most 5.
 */
export function splitVariants(ad: AdSpec, imageHashes: string[]): Array<{ ad: AdSpec; imageHashes: string[] }> {
  const c = ad.creative;
  const { texts, headlines } = textOptions(c);
  const imgOptions = c.format === "options" && imageHashes.length > 1 ? imageHashes : [];
  const n = Math.min(5, Math.max(texts.length, headlines.length, imgOptions.length, 1));
  return Array.from({ length: n }, (_, i) => ({
    ad: {
      name: n > 1 ? `${ad.name} · version ${i + 1}` : ad.name,
      creative: {
        ...c,
        primaryText: texts[i % texts.length] ?? c.primaryText,
        headline: headlines[i % headlines.length] ?? c.headline,
        extraTexts: [],
        extraHeadlines: [],
        format: c.format === "options" ? "single" : c.format,
      },
    },
    imageHashes: imgOptions.length ? [imgOptions[i % imgOptions.length]] : imageHashes,
  }));
}

export function buildLeadFormParams(form: LeadFormSpec): Record<string, unknown> {
  return {
    name: form.name,
    locale: "en_GB",
    questions: form.fields.map((type) => ({ type })),
    privacy_policy: { url: form.privacyPolicyUrl, link_text: "Privacy policy" },
    context_card: { title: form.headline, style: "PARAGRAPH_STYLE", content: [form.headline] },
    thank_you_page: {
      title: "Thanks, we'll be in touch.",
      body: "We have your details and will contact you shortly.",
      button_type: "VIEW_WEBSITE",
      button_text: "Visit our website",
      website_url: form.thankYouUrl,
    },
  };
}

/** Total daily spend: the campaign budget when set, else the ad sets' budgets added up, for the confirm-before-launch line. */
export function totalDailyBudget(spec: CampaignSpec): number {
  if (usesCampaignBudget(spec)) return spec.campaignBudget as number;
  return (spec.adSets ?? []).reduce((sum, s) => sum + (Number(s.dailyBudget) || 0), 0);
}

// ── Placement sizes ───────────────────────────────────────────────────────
//
// An ad made in Content Studio comes in a feed size and a 9:16 size. Meta's
// placement asset customization shows each where it fits: the feed size in
// feeds, the tall one in Stories and Reels. Built as an asset_feed_spec with
// labelled media and one rule per group of placements. If Meta refuses it,
// the launcher falls back to a plain single-image or single-video ad.

const FEED_POSITIONS = {
  publisher_platforms: ["facebook", "instagram"],
  facebook_positions: ["feed", "marketplace", "video_feeds", "search", "profile_feed"],
  instagram_positions: ["stream", "explore", "explore_home", "profile_feed"],
};
const TALL_POSITIONS = {
  publisher_platforms: ["facebook", "instagram"],
  facebook_positions: ["story", "facebook_reels"],
  instagram_positions: ["story", "reels"],
};

/** A placement rule narrowed to the campaign's platform, so a Facebook-only ad never names Instagram positions (and the reverse). */
function positionsFor(base: typeof FEED_POSITIONS, platforms: Platforms): Record<string, unknown> {
  if (platforms === "facebook") return { publisher_platforms: ["facebook"], facebook_positions: base.facebook_positions };
  if (platforms === "instagram") return { publisher_platforms: ["instagram"], instagram_positions: base.instagram_positions };
  return base;
}

function placementFeed(spec: CampaignSpec, ad: AdSpec, ctx: CreativeContext) {
  const c = ad.creative;
  const { texts, headlines } = textOptions(c);
  const base = buildCreativeParams(spec, ad, { ...ctx, imageHashes: ctx.imageHashes.length ? ctx.imageHashes : ["x"] }) as {
    object_story_spec: { link_data: { link: string; call_to_action: { type: string; value: Record<string, unknown> } } };
  };
  const ld = base.object_story_spec.link_data;
  const feed: Record<string, unknown> = {
    bodies: texts.map((text) => ({ text })),
    titles: headlines.map((text) => ({ text })),
    link_urls: [{ website_url: ld.link }],
    call_to_action_types: [ld.call_to_action.type],
  };
  if (c.description) feed.descriptions = [{ text: c.description }];
  if (Object.keys(ld.call_to_action.value ?? {}).some((k) => k !== "link")) {
    feed.call_to_actions = [{ type: ld.call_to_action.type, value: ld.call_to_action.value }];
  }
  const storySpec: Record<string, unknown> = { page_id: ctx.pageId };
  if (ctx.instagramUserId) storySpec.instagram_user_id = ctx.instagramUserId;
  return { feed, storySpec };
}

/** One image ad, the feed image in feeds and the 9:16 image in Stories and Reels. */
export function buildPlacementImageParams(spec: CampaignSpec, ad: AdSpec, ctx: CreativeContext, hashes: { feed: string; tall: string }): Record<string, unknown> {
  const { feed, storySpec } = placementFeed(spec, ad, ctx);
  feed.images = [
    { hash: hashes.feed, adlabels: [{ name: "feed_image" }] },
    { hash: hashes.tall, adlabels: [{ name: "tall_image" }] },
  ];
  feed.ad_formats = ["SINGLE_IMAGE"];
  feed.asset_customization_rules = [
    { customization_spec: positionsFor(FEED_POSITIONS, platformsOf(spec)), image_label: { name: "feed_image" }, priority: 1 },
    { customization_spec: positionsFor(TALL_POSITIONS, platformsOf(spec)), image_label: { name: "tall_image" }, priority: 2 },
  ];
  return { name: ad.name, object_story_spec: storySpec, asset_feed_spec: feed };
}

export interface VideoAsset {
  videoId: string;
  /** A still from the video, uploaded as an ad image. */
  thumbnailHash?: string | null;
  /** Meta's own thumbnail for the video, used when no still could be taken. */
  thumbnailUrl?: string | null;
}

/** The thumbnail Meta takes beside a video: our still's hash, else Meta's own picture. */
function thumbFields(v: VideoAsset, hashKey: "image_hash" | "thumbnail_hash", urlKey: "image_url" | "thumbnail_url"): Record<string, string> {
  if (v.thumbnailHash) return { [hashKey]: v.thumbnailHash };
  if (v.thumbnailUrl) return { [urlKey]: v.thumbnailUrl };
  return {};
}

/** One video ad, the square video in feeds and the 9:16 one in Stories and Reels. */
export function buildPlacementVideoParams(spec: CampaignSpec, ad: AdSpec, ctx: CreativeContext, videos: { feed: VideoAsset; tall: VideoAsset }): Record<string, unknown> {
  const { feed, storySpec } = placementFeed(spec, ad, ctx);
  feed.videos = [
    { video_id: videos.feed.videoId, ...thumbFields(videos.feed, "thumbnail_hash", "thumbnail_url"), adlabels: [{ name: "feed_video" }] },
    { video_id: videos.tall.videoId, ...thumbFields(videos.tall, "thumbnail_hash", "thumbnail_url"), adlabels: [{ name: "tall_video" }] },
  ];
  feed.ad_formats = ["SINGLE_VIDEO"];
  feed.asset_customization_rules = [
    { customization_spec: positionsFor(FEED_POSITIONS, platformsOf(spec)), video_label: { name: "feed_video" }, priority: 1 },
    { customization_spec: positionsFor(TALL_POSITIONS, platformsOf(spec)), video_label: { name: "tall_video" }, priority: 2 },
  ];
  return { name: ad.name, object_story_spec: storySpec, asset_feed_spec: feed };
}

/** The fallback: one video everywhere, as a plain video ad. */
export function buildSingleVideoParams(spec: CampaignSpec, ad: AdSpec, ctx: CreativeContext, video: VideoAsset): Record<string, unknown> {
  const base = buildCreativeParams(spec, ad, { ...ctx, imageHashes: ["x"] }) as {
    object_story_spec: { link_data: { link: string; message: string; name: string; description?: string; call_to_action: Record<string, unknown> } };
  };
  const ld = base.object_story_spec.link_data;
  return buildVideoCreativeParams({
    name: ad.name,
    pageId: ctx.pageId,
    instagramUserId: ctx.instagramUserId,
    video,
    message: ld.message,
    title: ad.creative.headline,
    description: ad.creative.description ?? null,
    callToAction: ld.call_to_action,
  });
}

/**
 * A plain video ad from its parts: the video and its thumbnail, the main
 * text, headline, optional description and the button (type and value as
 * Meta takes them: a link, a lead form or a Messenger destination).
 */
export function buildVideoCreativeParams(p: {
  name: string;
  pageId: string;
  instagramUserId: string | null;
  video: VideoAsset;
  message: string;
  title: string;
  description?: string | null;
  callToAction: Record<string, unknown>;
}): Record<string, unknown> {
  const videoData: Record<string, unknown> = {
    video_id: p.video.videoId,
    ...thumbFields(p.video, "image_hash", "image_url"),
    message: p.message,
    title: p.title,
    call_to_action: p.callToAction,
  };
  if (p.description) videoData.link_description = p.description;
  const storySpec: Record<string, unknown> = { page_id: p.pageId, video_data: videoData };
  if (p.instagramUserId) storySpec.instagram_user_id = p.instagramUserId;
  return { name: p.name, object_story_spec: storySpec };
}

/**
 * Tags Meta adds to every ad link (url_tags on the creative), so a lead or an
 * order that came from an ad says which campaign and ad: lib/arrival.ts reads
 * them as utm_campaign / utm_content, and the Ads page matches orders to
 * campaigns by them for revenue and return on spend. Meta fills the {{...}}.
 */
export const AD_URL_TAGS = "utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}";

/**
 * Guarantee Meta dynamic UTM tracking on every creative launched or copied by
 * AdonisAgent. Preserves any extra custom parameters an operator added in Meta
 * Ads Manager, while enforcing utm_campaign={{campaign.id}}, utm_term={{adset.id}},
 * and utm_content={{ad.id}} (and utm_source/utm_medium defaults) without
 * percent-encoding Meta's {{...}} macros.
 */
export function ensureAdUrlTags(existing?: string | null): string {
  const raw = (existing ?? "").trim().replace(/^\?+/, "");
  if (!raw) return AD_URL_TAGS;
  const pairs: Array<[string, string]> = [];
  const seen = new Set<string>();
  const required = new Map<string, string>([
    ["utm_source", "facebook"],
    ["utm_medium", "paid"],
    ["utm_campaign", "{{campaign.id}}"],
    ["utm_term", "{{adset.id}}"],
    ["utm_content", "{{ad.id}}"],
  ]);
  const forcedMacros = new Set(["utm_campaign", "utm_term", "utm_content"]);
  for (const part of raw.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const key = (eq >= 0 ? part.slice(0, eq) : part).trim();
    const val = (eq >= 0 ? part.slice(eq + 1) : "").trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    if (forcedMacros.has(lower)) {
      pairs.push([lower, required.get(lower)!]);
    } else if (required.has(lower)) {
      pairs.push([lower, val || required.get(lower)!]);
    } else {
      pairs.push([key, val]);
    }
  }
  for (const [k, v] of required) {
    if (!seen.has(k)) pairs.push([k, v]);
  }
  return pairs.map(([k, v]) => (v ? `${k}=${v}` : k)).join("&");
}
