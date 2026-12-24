import { normalizeDomain } from "@/lib/tracker/matcher";
import type {
  MapsEntry,
  MapsSerpResult,
  OrganicEntry,
  OrganicSerpResult,
  SerpProvider,
  SerpQuery,
} from "./types";

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRECTORY_DOMAINS = [
  { domain: "goldenpages.ie", title: "Top Local Listings - Golden Pages" },
  { domain: "whatclinic.com", title: "Compare Local Clinics & Reviews" },
  { domain: "yelp.ie", title: "Best Rated Local Businesses" },
  { domain: "tripadvisor.ie", title: "Traveller Picks & Reviews" },
  { domain: "trustpilot.com", title: "Verified Customer Reviews" },
  { domain: "reddit.com", title: "Local recommendations thread" },
  { domain: "facebook.com", title: "Local Community Page" },
  { domain: "instagram.com", title: "Local Studio & Client Results" },
  { domain: "linkedin.com", title: "Company Directory Profile" },
  { domain: "boards.ie", title: "Forum Discussion & Reviews" },
];

const LOCAL_RIVAL_PREFIXES = [
  "Harbour",
  "Valley",
  "Munster",
  "South East",
  "Premier",
  "Clonmel",
  "Suir",
  "Peak",
  "Core",
  "Vitality",
  "Apex",
  "Beacon",
  "Elmwood",
  "Riverview",
  "Cornerstone",
  "Oakridge",
];

const LOCAL_RIVAL_SUFFIXES = [
  "Wellness Centre",
  "Clinic",
  "Performance Studio",
  "Health Hub",
  "Physio & Recovery",
  "Therapy Rooms",
  "Fitness Club",
  "Specialists",
];

function townFromLocation(location: string): string {
  return location.split(",")[0]?.trim() || "Ireland";
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface DemoProviderOptions {
  nowFn?: () => Date;
}

export function createDemoProvider(opts: DemoProviderOptions = {}): SerpProvider {
  const nowFn = opts.nowFn ?? (() => new Date());

  function buildRivalPool(query: SerpQuery) {
    const town = townFromLocation(query.location);
    const baseSeed = hashString(`${query.term.toLowerCase()}|${town.toLowerCase()}`);
    const rand = mulberry32(baseSeed);

    const rivals: Array<{
      name: string;
      domain: string;
      placeId: string;
      rating: number;
      reviewCount: number;
      address: string;
      category: string;
    }> = [];

    for (let i = 0; i < 18; i++) {
      const prefix = LOCAL_RIVAL_PREFIXES[(i + Math.floor(rand() * 5)) % LOCAL_RIVAL_PREFIXES.length];
      const suffix = LOCAL_RIVAL_SUFFIXES[(i + Math.floor(rand() * 4)) % LOCAL_RIVAL_SUFFIXES.length];
      const name = `${prefix} ${suffix}`;
      const domSlug = slugify(`${prefix}-${suffix}`);
      const tld = query.countryCode.toUpperCase() === "IE" ? "ie" : "com";
      rivals.push({
        name,
        domain: `${domSlug}.${tld}`,
        placeId: `demo_place_${hashString(`${name}|${town}`).toString(16)}`,
        rating: Number((4.1 + rand() * 0.85).toFixed(1)),
        reviewCount: Math.floor(14 + rand() * 210),
        address: `${10 + i * 4} Main Street, ${town}`,
        category: "Local Business",
      });
    }
    return rivals;
  }

  function dayDrift(key: string): number {
    const day = nowFn().toISOString().slice(0, 10);
    const h = hashString(`${key}|${day}`);
    // Smooth small oscillation in [-2, +2]
    return (h % 5) - 2;
  }

  return {
    id: "demo",
    label: "Demo Mode",

    isConfigured(): boolean {
      return true;
    },

    async fetchOrganic(query: SerpQuery): Promise<OrganicSerpResult> {
      const town = townFromLocation(query.location);
      const slugTerm = slugify(query.term);
      const rivals = buildRivalPool(query);
      const depth = Math.min(100, Math.max(10, query.organicDepth || 30));

      const rawPool: Array<{
        title: string;
        url: string;
        domain: string;
        snippet: string;
      }> = [];

      // Insert hinted domains (tracked business + competitors) into deterministic slots
      const hintDomains = (query.demoHints?.domains ?? [])
        .map((d) => normalizeDomain(d))
        .filter(Boolean);
      const hintNames = query.demoHints?.names ?? [];

      const pinned = new Map<number, { title: string; url: string; domain: string; snippet: string }>();

      hintDomains.forEach((dom, idx) => {
        const displayName = hintNames[idx] || dom;
        const basePos = 1 + (hashString(`${query.term}|${dom}|${query.device}`) % 18);
        let pos = Math.max(1, Math.min(depth, basePos + dayDrift(`${query.term}|${dom}`)));
        while (pinned.has(pos) && pos < depth) pos++;
        if (!pinned.has(pos)) {
          pinned.set(pos, {
            title: `${displayName} | ${query.term} in ${town}`,
            url: `https://${dom}/${slugTerm}`,
            domain: dom,
            snippet: `Trusted ${query.term} services in ${town}. Book online or call ${displayName} today.`,
          });
        }
      });

      // Fill remaining pool with directories & local rivals
      for (const rival of rivals) {
        if (hintDomains.includes(rival.domain)) continue;
        rawPool.push({
          title: `${rival.name} - ${query.term} (${town})`,
          url: `https://${rival.domain}/${slugTerm}`,
          domain: rival.domain,
          snippet: `Experienced team offering ${query.term} across ${town} and surrounding areas.`,
        });
      }
      for (const dir of DIRECTORY_DOMAINS) {
        rawPool.push({
          title: `${query.term} in ${town} | ${dir.title}`,
          url: `https://${dir.domain}/search/${slugTerm}-${slugify(town)}`,
          domain: dir.domain,
          snippet: `Browse ratings, pricing, and opening hours for ${query.term} near ${town}.`,
        });
      }

      const organicEntries: OrganicEntry[] = [];
      let poolIdx = 0;
      for (let rank = 1; rank <= depth; rank++) {
        const pin = pinned.get(rank);
        if (pin) {
          organicEntries.push({ rank, ...pin, displayUrl: pin.domain, isSponsored: false });
          continue;
        }
        const item = rawPool[poolIdx % rawPool.length];
        poolIdx++;
        organicEntries.push({
          rank,
          title: item.title,
          url: item.url,
          domain: item.domain,
          displayUrl: item.domain,
          snippet: item.snippet,
          isSponsored: false,
        });
      }

      // Derive Local 3-Pack from Maps entries (top 3)
      const mapsRes = await this.fetchMaps(query);
      const localPackEntries = mapsRes.mapsEntries.slice(0, 3);

      const cleanTerm = query.term.trim();
      const relatedSearches = [
        `best ${cleanTerm}`,
        `${cleanTerm} open now`,
        `${cleanTerm} prices`,
        `${cleanTerm} reviews`,
      ];
      const peopleAlsoAsk = [
        `What is the best ${cleanTerm}?`,
        `How much does ${cleanTerm} cost?`,
        `Where can I book ${cleanTerm}?`,
      ];

      return {
        organicEntries,
        localPackEntries,
        relatedSearches,
        peopleAlsoAsk,
        costUsd: 0,
        provider: "demo",
        rawTotalResults: 48200,
      };
    },

    async fetchAutocomplete(query: {
      term: string;
      countryCode: string;
      languageCode: string;
    }) {
      const base = query.term.trim();
      const suggestions = [
        base,
        `${base} open now`,
        `best ${base}`,
        `${base} menu`,
        `${base} prices`,
        `${base} near me`,
        `${base} reviews`,
        `harbour ${base}`,
      ];
      return {
        suggestions,
        costUsd: 0,
        provider: "demo" as const,
      };
    },

    async fetchMaps(query: SerpQuery): Promise<MapsSerpResult> {
      const town = townFromLocation(query.location);
      const rivals = buildRivalPool(query);
      const hintDomains = (query.demoHints?.domains ?? []).map((d) => normalizeDomain(d));
      const hintNames = (query.demoHints?.names ?? []).filter(Boolean);

      const pinned = new Map<number, Omit<MapsEntry, "rank">>();
      const maxHints = Math.max(hintDomains.length, hintNames.length);

      for (let idx = 0; idx < maxHints; idx++) {
        const name = hintNames[idx] || hintDomains[idx];
        if (!name) continue;
        const dom = hintDomains[idx] || undefined;
        const basePos = 1 + (hashString(`maps|${query.term}|${name}|${town}`) % 11);
        let pos = Math.max(1, Math.min(20, basePos + dayDrift(`maps|${query.term}|${name}`)));
        while (pinned.has(pos) && pos < 20) pos++;
        if (!pinned.has(pos)) {
          const ratingSeed = hashString(`rating|${name}`);
          pinned.set(pos, {
            title: name,
            domain: dom,
            url: dom ? `https://${dom}` : undefined,
            placeId: `demo_place_${hashString(`${name}|${town}`).toString(16)}`,
            rating: Number((4.5 + (ratingSeed % 5) * 0.1).toFixed(1)),
            reviewCount: 28 + (ratingSeed % 140),
            address: `${12 + idx * 7} Gladstone Street, ${town}`,
            category: "Local Business",
            isSponsored: false,
          });
        }
      }

      const mapsEntries: MapsEntry[] = [];
      let rIdx = 0;
      for (let rank = 1; rank <= 20; rank++) {
        const pin = pinned.get(rank);
        if (pin) {
          mapsEntries.push({ rank, ...pin });
          continue;
        }
        const rival = rivals[rIdx % rivals.length];
        rIdx++;
        mapsEntries.push({
          rank,
          title: rival.name,
          domain: rival.domain,
          url: `https://${rival.domain}`,
          placeId: rival.placeId,
          rating: rival.rating,
          reviewCount: rival.reviewCount,
          address: rival.address,
          category: rival.category,
          isSponsored: false,
        });
      }

      return {
        mapsEntries,
        costUsd: 0,
        provider: "demo",
      };
    },

    async testConnection(): Promise<{ ok: boolean; message: string }> {
      return {
        ok: true,
        message: "Demo provider is active (offline deterministic data, $0 cost).",
      };
    },
  };
}
