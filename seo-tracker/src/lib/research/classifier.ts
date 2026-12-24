import { normalizeBusinessName } from "@/lib/tracker/matcher";

export type ResearchIntent =
  | "local_commercial"
  | "transactional"
  | "informational"
  | "branded_rival";

export interface ClassifyContext {
  location: string;
  seeds: string[];
  ownBusinessNames?: string[];
  rivalNames?: string[];
}

export interface ClassificationResult {
  intent: ResearchIntent;
  isBrandedRival: boolean;
  matchedRivalName?: string;
  isWrongLocationDrift: boolean;
}

const GENERIC_CATEGORY_WORDS = new Set([
  "cafe",
  "cafes",
  "coffee",
  "coffeeshop",
  "shop",
  "shops",
  "restaurant",
  "restaurants",
  "deli",
  "delis",
  "delicatessen",
  "bakery",
  "bistro",
  "bar",
  "pub",
  "hotel",
  "kitchen",
  "house",
  "room",
  "rooms",
  "dining",
  "food",
  "eat",
  "eats",
  "place",
  "places",
  "spot",
  "spots",
  "gym",
  "gyms",
  "fitness",
  "club",
  "studio",
  "clinic",
  "centre",
  "center",
  "health",
  "wellness",
  "physio",
  "therapy",
  "massage",
  "salon",
  "barber",
  "dentist",
  "dental",
  "plumber",
  "electrician",
  "builder",
  "service",
  "services",
  "local",
  "the",
  "and",
  "of",
  "at",
  "in",
  "on",
  "by",
  "for",
  "to",
  "ireland",
  "county",
  "town",
  "city",
  "street",
  "road",
  "best",
  "top",
  "good",
  "great",
  "new",
  "old",
  "open",
  "now",
  "near",
  "me",
  "menu",
  "menus",
  "price",
  "prices",
  "cost",
  "costs",
  "review",
  "reviews",
  "hours",
  "times",
  "booking",
  "book",
  "order",
  "online",
  "delivery",
  "takeaway",
  "catering",
  "breakfast",
  "brunch",
  "lunch",
  "dinner",
  "tea",
  "afternoon",
  "sunday",
  "roast",
  "sandwich",
  "sandwiches",
  "organic",
  "fresh",
  "healthy",
  "vegan",
  "vegetarian",
  "gluten",
  "free",
  "dog",
  "friendly",
  "family",
  "kids",
  "outdoor",
  "seating",
  "parking",
  "wifi",
  "voucher",
  "vouchers",
  "gift",
]);

const KNOWN_CHAIN_BRANDS = new Set([
  "starbucks",
  "costa",
  "insomnia",
  "dunnes",
  "supervalu",
  "tesco",
  "aldi",
  "lidl",
  "mcdonalds",
  "subway",
  "kfc",
  "dominos",
  "apache",
  "spar",
  "centra",
  "mace",
  "boots",
  "esquires",
  "butlers",
  "obriens",
  "nandos",
  "wetherspoons",
  "flyefit",
  "ben dunne",
]);

const INFORMATIONAL_RE =
  /^(how|what|why|when|where|which|who|can|does|is|are|should|guide|tips)\b|\b(vs|versus|difference between|benefits of|worth it|how much|what is)\b/;

const TRANSACTIONAL_RE =
  /\b(book|booking|order|delivery|takeaway|menu|menus|price|prices|pricing|cost|catering|voucher|vouchers|gift card|open now|near me|buy|membership|join|appointment|reserve|reservation)\b/;

export function normalizeKeywordTerm(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractLocationTokens(location: string): string[] {
  return normalizeKeywordTerm(location)
    .split(/[\s-]+/)
    .filter((t) => t.length >= 2 && t !== "county" && t !== "co");
}

function buildBrandSignatures(
  names: string[],
  locationTokens: Set<string>,
  seedTokens: Set<string>,
): Array<{ raw: string; signature: string }> {
  const results: Array<{ raw: string; signature: string }> = [];
  const seen = new Set<string>();

  for (const raw of names) {
    const norm = normalizeBusinessName(raw);
    if (!norm) continue;
    const distinctive = norm
      .split(" ")
      .filter(
        (tok) =>
          tok.length >= 3 &&
          !GENERIC_CATEGORY_WORDS.has(tok) &&
          !locationTokens.has(tok) &&
          !seedTokens.has(tok),
      );
    if (distinctive.length === 0) continue;

    // First distinctive token (e.g. "bodega", "junction", "galileo") if >= 4 chars, plus full distinctive phrase
    const fullSig = distinctive.join(" ");
    if (!seen.has(fullSig)) {
      seen.add(fullSig);
      results.push({ raw, signature: fullSig });
    }
    if (distinctive[0].length >= 4 && !seen.has(distinctive[0])) {
      seen.add(distinctive[0]);
      results.push({ raw, signature: distinctive[0] });
    }
  }

  return results;
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

/**
 * Detects Google Autocomplete town-prefix drift like "cafe clonmellon"
 * when the target town is "clonmel".
 */
export function hasWrongLocationDrift(term: string, location: string): boolean {
  const primaryTown = normalizeKeywordTerm(location.split(",")[0] || "");
  if (!primaryTown || primaryTown.length < 4 || primaryTown.includes(" ")) {
    return false;
  }
  const tokens = normalizeKeywordTerm(term).split(" ");
  for (const tok of tokens) {
    if (
      tok !== primaryTown &&
      tok !== `${primaryTown}s` &&
      tok.startsWith(primaryTown) &&
      tok.length >= primaryTown.length + 2
    ) {
      return true;
    }
  }
  return false;
}

export function classifyKeyword(
  term: string,
  ctx: ClassifyContext,
): ClassificationResult {
  const norm = normalizeKeywordTerm(term);
  const wrongDrift = hasWrongLocationDrift(norm, ctx.location);
  const locationTokens = new Set(extractLocationTokens(ctx.location));
  const seedTokens = new Set(
    ctx.seeds
      .flatMap((s) => normalizeKeywordTerm(s).split(" "))
      .filter((t) => t.length >= 2),
  );

  // Check if term explicitly references the user's own business
  const ownSigs = buildBrandSignatures(
    ctx.ownBusinessNames ?? [],
    locationTokens,
    seedTokens,
  );
  const matchesOwn = ownSigs.some((s) => containsWholePhrase(norm, s.signature));

  if (!matchesOwn) {
    // Check known chains first
    for (const chain of KNOWN_CHAIN_BRANDS) {
      if (containsWholePhrase(norm, chain)) {
        return {
          intent: "branded_rival",
          isBrandedRival: true,
          matchedRivalName: chain,
          isWrongLocationDrift: wrongDrift,
        };
      }
    }

    // Check spotted local competitor brand signatures
    const rivalSigs = buildBrandSignatures(
      ctx.rivalNames ?? [],
      locationTokens,
      seedTokens,
    );
    for (const sig of rivalSigs) {
      if (containsWholePhrase(norm, sig.signature)) {
        return {
          intent: "branded_rival",
          isBrandedRival: true,
          matchedRivalName: sig.raw,
          isWrongLocationDrift: wrongDrift,
        };
      }
    }
  }

  if (INFORMATIONAL_RE.test(norm)) {
    return {
      intent: "informational",
      isBrandedRival: false,
      isWrongLocationDrift: wrongDrift,
    };
  }

  if (TRANSACTIONAL_RE.test(norm)) {
    return {
      intent: "transactional",
      isBrandedRival: false,
      isWrongLocationDrift: wrongDrift,
    };
  }

  return {
    intent: "local_commercial",
    isBrandedRival: false,
    isWrongLocationDrift: wrongDrift,
  };
}
