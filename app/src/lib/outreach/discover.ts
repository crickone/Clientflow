import "server-only";

import { getBusinessProfile } from "@/lib/businessProfile";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getResearchCentre, isSameBusiness } from "@/lib/research/discovery";
import { haversineKm, type LatLng } from "@/lib/research/distance";
import { geocodeAddress, placesConfigured } from "@/lib/research/places";
import {
  ResearchCapError,
  UNIT_COST_CENTS,
  assertUnderResearchCap,
  recordResearchSpend,
} from "@/lib/research/spend";
import { OUTREACH_MAX_KEYWORDS, normalizeDomain } from "./model";
import {
  getOutreachCampaign,
  updateOutreachCampaign,
  upsertOutreachProspect,
} from "./store";

const PLACES_TEXT_SEARCH_URL =
  "https://places.googleapis.com/v1/places:searchText";
const TEXT_SEARCH_FIELD_MASK =
  "places.id,places.displayName,places.formattedAddress,places.location,places.primaryTypeDisplayName,places.rating,places.userRatingCount,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.businessStatus";

const MAX_KEYWORDS = OUTREACH_MAX_KEYWORDS;
const MIN_RADIUS_KM = 1;
const MAX_RADIUS_KM = 50;
const DEFAULT_RADIUS_KM = 15;
const TEXT_SEARCH_PAGE_SIZE = 20;
const PLACES_TIMEOUT_MS = 15_000;
const NOT_CONFIGURED_ERROR = "not_configured";
const CAP_REACHED_ERROR = "cap_reached";

export type DiscoverBusinessesResult =
  | {
      ok: true;
      discovered: number;
      newCount: number;
      skippedClosed: number;
      cappedKeywords: number;
    }
  | { ok: false; error: string };

interface TextSearchPlace {
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  category: string;
  rating: number | null;
  reviewCount: number | null;
  phone: string | null;
  websiteUri: string | null;
  googleMapsUri: string | null;
  businessStatus: string | null;
}

function prop(obj: unknown, key: string): unknown {
  return obj && typeof obj === "object"
    ? (obj as Record<string, unknown>)[key]
    : undefined;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function safeErrorText(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    return (text || res.statusText || `HTTP ${res.status}`).slice(0, 500);
  } catch {
    return res.statusText || `HTTP ${res.status}`;
  }
}

function clampRadiusKm(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RADIUS_KM;
  return Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, value));
}

function parseKeywords(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
      if (out.length >= MAX_KEYWORDS) break;
    }
    return out;
  } catch {
    return [];
  }
}

function mapTextSearchPlace(raw: unknown): TextSearchPlace | null {
  const placeId = prop(raw, "id");
  const name = prop(prop(raw, "displayName"), "text");
  const location = prop(raw, "location");
  const lat = prop(location, "latitude");
  const lng = prop(location, "longitude");
  if (
    typeof placeId !== "string" ||
    !placeId.trim() ||
    typeof name !== "string" ||
    !name.trim() ||
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    typeof lng !== "number" ||
    !Number.isFinite(lng)
  ) {
    return null;
  }

  const address = prop(raw, "formattedAddress");
  const rawCategory = prop(raw, "primaryTypeDisplayName");
  const categoryText =
    typeof rawCategory === "string"
      ? rawCategory
      : prop(rawCategory, "text");
  const rating = prop(raw, "rating");
  const reviewCount = prop(raw, "userRatingCount");
  const phone = prop(raw, "nationalPhoneNumber");
  const websiteUri = prop(raw, "websiteUri");
  const googleMapsUri = prop(raw, "googleMapsUri");
  const businessStatus = prop(raw, "businessStatus");

  return {
    placeId: placeId.trim(),
    name: name.trim(),
    address: typeof address === "string" ? address.trim() : "",
    lat,
    lng,
    category: typeof categoryText === "string" ? categoryText.trim() : "",
    rating: typeof rating === "number" && Number.isFinite(rating) ? rating : null,
    reviewCount:
      typeof reviewCount === "number" && Number.isFinite(reviewCount)
        ? Math.round(reviewCount)
        : null,
    phone: typeof phone === "string" && phone.trim() ? phone.trim() : null,
    websiteUri:
      typeof websiteUri === "string" && websiteUri.trim()
        ? websiteUri.trim()
        : null,
    googleMapsUri:
      typeof googleMapsUri === "string" && googleMapsUri.trim()
        ? googleMapsUri.trim()
        : null,
    businessStatus:
      typeof businessStatus === "string" && businessStatus.trim()
        ? businessStatus.trim()
        : null,
  };
}

async function searchPlacesText(
  apiKey: string,
  textQuery: string,
  centre: LatLng,
  radiusKm: number,
): Promise<
  { ok: true; places: TextSearchPlace[] } | { ok: false; error: string }
> {
  try {
    const res = await fetch(PLACES_TEXT_SEARCH_URL, {
      method: "POST",
      signal: AbortSignal.timeout(PLACES_TIMEOUT_MS),
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": TEXT_SEARCH_FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery,
        pageSize: TEXT_SEARCH_PAGE_SIZE,
        locationBias: {
          circle: {
            center: { latitude: centre.lat, longitude: centre.lng },
            radius: Math.min(radiusKm, MAX_RADIUS_KM) * 1000,
          },
        },
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        error: `Places textSearch failed (${res.status}): ${await safeErrorText(res)}`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const rawPlaces = Array.isArray(data.places) ? data.places : [];
    const places: TextSearchPlace[] = [];
    for (const raw of rawPlaces) {
      const mapped = mapTextSearchPlace(raw);
      if (mapped) places.push(mapped);
    }
    return { ok: true, places };
  } catch (err) {
    return {
      ok: false,
      error: `Places textSearch failed: ${errorMessage(err)}`,
    };
  }
}

function isNonOperational(businessStatus: string | null): boolean {
  if (!businessStatus) return false;
  return (
    businessStatus !== "OPERATIONAL" &&
    businessStatus !== "BUSINESS_STATUS_UNSPECIFIED"
  );
}

/**
 * Discover local businesses for an outreach campaign using Google Places Text
 * Search (New). Geocodes the campaign location if lat/lng are unset, meters
 * every successful paid Google call against the tenant's research cap, filters
 * closed businesses / self / out-of-radius hits, and upserts kept places into
 * `outreach_prospects`. Never throws.
 */
export async function discoverBusinessesForCampaign(
  campaignId: number,
): Promise<DiscoverBusinessesResult> {
  try {
    if (!placesConfigured()) {
      return { ok: false, error: NOT_CONFIGURED_ERROR };
    }
    const apiKey = process.env.GOOGLE_PLACES_API_KEY;
    if (!apiKey) {
      return { ok: false, error: NOT_CONFIGURED_ERROR };
    }

    const campaign = getOutreachCampaign(campaignId);
    if (!campaign) {
      return { ok: false, error: "Campaign not found." };
    }

    const keywords = parseKeywords(campaign.keywordsJson);
    if (keywords.length === 0) {
      return {
        ok: false,
        error: "Campaign has no search keywords configured.",
      };
    }

    const radiusKm = clampRadiusKm(campaign.radiusKm);
    const locationQuery = campaign.locationQuery.trim();
    const tenantId = getCurrentTenant().id;

    let lat = campaign.lat;
    let lng = campaign.lng;
    if (
      lat == null ||
      lng == null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      if (!locationQuery) {
        return { ok: false, error: "Campaign has no location query to geocode." };
      }
      assertUnderResearchCap(tenantId);
      const geo = await geocodeAddress(locationQuery);
      if (!geo.ok) {
        return { ok: false, error: geo.error };
      }
      recordResearchSpend(tenantId, UNIT_COST_CENTS.geocode, "geocode");
      lat = geo.lat;
      lng = geo.lng;
      updateOutreachCampaign(campaign.id, { lat, lng });
    }

    const centre: LatLng = { lat, lng };
    const selfBusinessName = getBusinessProfile().businessName.trim();
    let selfCentre: LatLng | null = null;
    try {
      selfCentre = await getResearchCentre();
    } catch {
      selfCentre = null;
    }

    const seenPlaceIds = new Set<string>();
    let discovered = 0;
    let newCount = 0;
    let skippedClosed = 0;
    let cappedKeywords = 0;
    let succeededKeywords = 0;
    let firstError: string | null = null;

    for (let i = 0; i < keywords.length; i++) {
      const keyword = keywords[i]!;

      try {
        assertUnderResearchCap(tenantId);
      } catch (err) {
        if (err instanceof ResearchCapError) {
          cappedKeywords = keywords.length - i;
          if (succeededKeywords === 0) {
            return { ok: false, error: CAP_REACHED_ERROR };
          }
          break;
        }
        throw err;
      }

      const textQuery =
        locationQuery &&
        !keyword.toLowerCase().includes(locationQuery.toLowerCase())
          ? `${keyword} in ${locationQuery}`
          : keyword;

      const searchRes = await searchPlacesText(
        apiKey,
        textQuery,
        centre,
        radiusKm,
      );
      if (!searchRes.ok) {
        firstError ??= searchRes.error;
        console.error(
          `[outreach/discover] textSearch failed for campaign ${campaign.id} keyword "${keyword}":`,
          searchRes.error,
        );
        if (succeededKeywords > 0) {
          break;
        }
        return { ok: false, error: firstError };
      }

      recordResearchSpend(tenantId, UNIT_COST_CENTS.textSearch, "textSearch");
      succeededKeywords++;

      for (const place of searchRes.places) {
        if (seenPlaceIds.has(place.placeId)) continue;
        seenPlaceIds.add(place.placeId);

        if (isNonOperational(place.businessStatus)) {
          skippedClosed++;
          continue;
        }

        const distanceKm = haversineKm(centre, {
          lat: place.lat,
          lng: place.lng,
        });
        if (distanceKm > radiusKm) continue;

        if (selfBusinessName) {
          const matchesCampaignCentre = isSameBusiness(
            place.name,
            selfBusinessName,
            distanceKm,
          );
          const matchesSelfCentre =
            selfCentre !== null &&
            isSameBusiness(
              place.name,
              selfBusinessName,
              haversineKm(selfCentre, { lat: place.lat, lng: place.lng }),
            );
          if (matchesCampaignCentre || matchesSelfCentre) {
            continue;
          }
        }

        const websiteUrl = place.websiteUri;
        const websiteDomain = normalizeDomain(websiteUrl);
        const hasWebsite = Boolean(websiteUrl);

        const { created } = upsertOutreachProspect({
          campaignId: campaign.id,
          placeId: place.placeId,
          businessName: place.name,
          category: place.category || keyword,
          address: place.address,
          distanceKm: Math.round(distanceKm * 100) / 100,
          rating: place.rating,
          reviewCount: place.reviewCount,
          phone: place.phone,
          websiteUrl,
          websiteDomain,
          googleMapsUrl: place.googleMapsUri,
          enrichStatus: hasWebsite ? "pending" : "no_email",
          channel: hasWebsite ? "email" : "call",
          status: hasWebsite ? "discovered" : "call_list",
          callStatus: hasWebsite ? null : "to_call",
        });

        discovered++;
        if (created) newCount++;
      }
    }

    if (succeededKeywords === 0) {
      return {
        ok: false,
        error: firstError ?? "Places discovery failed.",
      };
    }

    return {
      ok: true,
      discovered,
      newCount,
      skippedClosed,
      cappedKeywords,
    };
  } catch (err) {
    if (err instanceof ResearchCapError) {
      return { ok: false, error: CAP_REACHED_ERROR };
    }
    console.error("[outreach/discover] discoverBusinessesForCampaign failed:", err);
    return { ok: false, error: errorMessage(err) };
  }
}
