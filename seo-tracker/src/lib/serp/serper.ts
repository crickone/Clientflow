import { normalizeDomain } from "@/lib/tracker/matcher";
import { formatSerperLocation } from "./locations";
import {
  SerpProviderError,
  type MapsEntry,
  type MapsSerpResult,
  type OrganicEntry,
  type OrganicSerpResult,
  type SerpProvider,
  type SerpQuery,
} from "./types";

const BASE_URL = "https://google.serper.dev";

interface SerperOrganicItem {
  title?: string;
  link?: string;
  snippet?: string;
  position?: number;
}

interface SerperPlaceItem {
  position?: number;
  title?: string;
  address?: string;
  rating?: number;
  ratingCount?: number;
  category?: string;
  type?: string;
  website?: string;
  cid?: string;
  placeId?: string;
}

interface SerperSearchResponse {
  organic?: SerperOrganicItem[];
  places?: SerperPlaceItem[];
  relatedSearches?: Array<{ query?: string }>;
  peopleAlsoAsk?: Array<{ question?: string }>;
}

interface SerperAutocompleteResponse {
  suggestions?: Array<{ value?: string }>;
}

export interface SerperOptions {
  apiKey?: string;
  unitCostUsd?: number;
  fetchImpl?: typeof fetch;
}

function mapSerperPlace(item: SerperPlaceItem, fallbackRank: number): MapsEntry {
  const url = item.website?.trim() || undefined;
  return {
    rank: typeof item.position === "number" ? item.position : fallbackRank,
    title: item.title?.trim() || "Unknown Business",
    url,
    domain: url ? normalizeDomain(url) : undefined,
    placeId: item.placeId?.trim() || undefined,
    cid: item.cid?.trim() || undefined,
    rating: typeof item.rating === "number" ? item.rating : null,
    reviewCount: typeof item.ratingCount === "number" ? item.ratingCount : null,
    address: item.address?.trim() || undefined,
    category: (item.category || item.type)?.trim() || undefined,
    isSponsored: false,
  };
}

export function createSerperProvider(opts: SerperOptions = {}): SerpProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const unitCostUsd = opts.unitCostUsd ?? 0.001;

  const getKey = () => (opts.apiKey ?? process.env.SERPER_API_KEY ?? "").trim();

  async function postSerper<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const key = getKey();
    if (!key) {
      throw new SerpProviderError(
        "Serper.dev is not configured. Set SERPER_API_KEY.",
        { code: "UNCONFIGURED", retryable: false },
      );
    }

    let response: Response;
    try {
      response = await fetchImpl(`${BASE_URL}${path}`, {
        method: "POST",
        headers: {
          "X-API-KEY": key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new SerpProviderError(
        `Serper.dev network error: ${err instanceof Error ? err.message : String(err)}`,
        { code: "NETWORK_ERROR", retryable: true },
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new SerpProviderError("Serper.dev API key rejected.", {
        code: "AUTH_FAILED",
        retryable: false,
        httpStatus: response.status,
      });
    }
    if (response.status === 429) {
      throw new SerpProviderError("Serper.dev rate limit reached.", {
        code: "RATE_LIMITED",
        retryable: true,
        httpStatus: 429,
      });
    }
    if (!response.ok) {
      throw new SerpProviderError(`Serper.dev HTTP ${response.status} error.`, {
        code: "UPSTREAM_ERROR",
        retryable: response.status >= 500,
        httpStatus: response.status,
      });
    }

    return (await response.json()) as T;
  }

  return {
    id: "serper",
    label: "Serper.dev",

    isConfigured(): boolean {
      return Boolean(getKey());
    },

    async fetchOrganic(query: SerpQuery): Promise<OrganicSerpResult> {
      const location = formatSerperLocation(query.location, query.countryCode);
      const gl = query.countryCode.trim().toLowerCase();
      const hl = query.languageCode.trim().toLowerCase();
      const maxDepth = Math.min(100, Math.max(10, query.organicDepth || 30));
      const totalPages = Math.ceil(maxDepth / 10);

      const organicEntries: OrganicEntry[] = [];
      const seenOrganicUrls = new Set<string>();
      let localPackEntries: MapsEntry[] = [];
      let relatedSearches: string[] = [];
      let peopleAlsoAsk: string[] = [];
      let callsMade = 0;

      for (let page = 1; page <= totalPages; page++) {
        const payload = await postSerper<SerperSearchResponse>("/search", {
          q: query.term,
          gl,
          hl,
          location,
          num: 10,
          page,
        });
        callsMade++;

        if (page === 1) {
          if (Array.isArray(payload.places)) {
            localPackEntries = payload.places.map((p, idx) =>
              mapSerperPlace(p, idx + 1),
            );
          }
          if (Array.isArray(payload.relatedSearches)) {
            relatedSearches = payload.relatedSearches
              .map((r) => r.query?.trim() || "")
              .filter(Boolean);
          }
          if (Array.isArray(payload.peopleAlsoAsk)) {
            peopleAlsoAsk = payload.peopleAlsoAsk
              .map((q) => q.question?.trim() || "")
              .filter(Boolean);
          }
        }

        const pageOrganic = Array.isArray(payload.organic) ? payload.organic : [];
        if (pageOrganic.length === 0) {
          break;
        }

        for (const item of pageOrganic) {
          if (organicEntries.length >= maxDepth) break;
          const url = item.link?.trim() || "";
          const dedupKey = url.toLowerCase().replace(/\/+$/, "");
          if (dedupKey && seenOrganicUrls.has(dedupKey)) {
            continue;
          }
          if (dedupKey) {
            seenOrganicUrls.add(dedupKey);
          }
          organicEntries.push({
            rank: organicEntries.length + 1,
            title: item.title?.trim() || url || "Untitled",
            url,
            domain: normalizeDomain(url),
            snippet: item.snippet?.trim(),
            isSponsored: false,
          });
        }

        if (organicEntries.length >= maxDepth) {
          break;
        }
      }

      // Serper's /search frequently omits embedded local pack results; fall back
      // to /places (top 3) so Local 3-Pack tracking reflects Google's live pack.
      if (localPackEntries.length === 0) {
        try {
          const placesPayload = await postSerper<{ places?: SerperPlaceItem[] }>(
            "/places",
            { q: query.term, gl, hl, location },
          );
          callsMade++;
          if (Array.isArray(placesPayload.places)) {
            localPackEntries = placesPayload.places
              .slice(0, 3)
              .map((p, idx) => ({ ...mapSerperPlace(p, idx + 1), rank: idx + 1 }));
          }
        } catch {
          // Keep organic result even if /places is unavailable
        }
      }

      return {
        organicEntries,
        localPackEntries,
        relatedSearches,
        peopleAlsoAsk,
        costUsd: Number((callsMade * unitCostUsd).toFixed(6)),
        provider: "serper",
      };
    },

    async fetchAutocomplete(query: {
      term: string;
      countryCode: string;
      languageCode: string;
    }) {
      const payload = await postSerper<SerperAutocompleteResponse>(
        "/autocomplete",
        {
          q: query.term,
          gl: query.countryCode.trim().toLowerCase(),
          hl: query.languageCode.trim().toLowerCase(),
        },
      );
      const suggestions = Array.isArray(payload.suggestions)
        ? payload.suggestions
            .map((s) => s.value?.trim() || "")
            .filter(Boolean)
        : [];
      return {
        suggestions,
        costUsd: Number(unitCostUsd.toFixed(6)),
        provider: "serper" as const,
      };
    },

    async fetchMaps(query: SerpQuery): Promise<MapsSerpResult> {
      const location = formatSerperLocation(query.location, query.countryCode);
      const payload = await postSerper<{ places?: SerperPlaceItem[] }>("/maps", {
        q: query.term,
        gl: query.countryCode.trim().toLowerCase(),
        hl: query.languageCode.trim().toLowerCase(),
        location,
      });

      const places = Array.isArray(payload.places) ? payload.places.slice(0, 20) : [];
      const mapsEntries = places.map((p, idx) => ({
        ...mapSerperPlace(p, idx + 1),
        rank: idx + 1,
      }));

      return {
        mapsEntries,
        costUsd: Number(unitCostUsd.toFixed(6)),
        provider: "serper",
      };
    },

    async testConnection(): Promise<{ ok: boolean; message: string }> {
      if (!this.isConfigured()) {
        return {
          ok: false,
          message: "Missing SERPER_API_KEY in environment.",
        };
      }
      try {
        await postSerper("/search", { q: "google", gl: "ie", num: 1 });
        return { ok: true, message: "Connected to Serper.dev." };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Connection failed.",
        };
      }
    },
  };
}
