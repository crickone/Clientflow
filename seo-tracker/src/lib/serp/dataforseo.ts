import { normalizeDomain } from "@/lib/tracker/matcher";
import { countryNameFromCode, formatDataForSeoLocation } from "./locations";
import {
  SerpProviderError,
  type AutocompleteResult,
  type KeywordVolumeBatchResult,
  type KeywordVolumeEntry,
  type MapsEntry,
  type MapsSerpResult,
  type OrganicEntry,
  type OrganicSerpResult,
  type SerpProvider,
  type SerpQuery,
} from "./types";

const BASE_URL = "https://api.dataforseo.com/v3";

interface DataForSeoTaskResponse {
  status_code?: number;
  status_message?: string;
  cost?: number;
  tasks?: Array<{
    status_code?: number;
    status_message?: string;
    cost?: number;
    result?: Array<{
      se_results_count?: number;
      items?: Array<Record<string, unknown>>;
    }>;
  }>;
}

export interface DataForSeoOptions {
  login?: string;
  password?: string;
  fetchImpl?: typeof fetch;
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function parseRating(item: Record<string, unknown>): {
  rating: number | null;
  reviewCount: number | null;
} {
  const ratingObj = item.rating as Record<string, unknown> | undefined;
  if (ratingObj && typeof ratingObj === "object") {
    return {
      rating: asNumber(ratingObj.value),
      reviewCount: asNumber(ratingObj.votes_count),
    };
  }
  return {
    rating: asNumber(item.rating),
    reviewCount: asNumber(item.reviews_count),
  };
}

function parseLocalItem(
  item: Record<string, unknown>,
  fallbackRank: number,
): MapsEntry {
  const { rating, reviewCount } = parseRating(item);
  const url = asString(item.url);
  const rawDomain = asString(item.domain) || url;
  const rank =
    asNumber(item.rank_group) ?? asNumber(item.rank_absolute) ?? fallbackRank;
  return {
    rank,
    title: asString(item.title) || "Unknown Business",
    domain: rawDomain ? normalizeDomain(rawDomain) : undefined,
    url,
    placeId: asString(item.place_id),
    cid: asString(item.cid),
    rating,
    reviewCount,
    address: asString(item.address) || asString(item.description),
    category: asString(item.category),
    isSponsored: Boolean(item.is_paid),
  };
}

export function createDataForSeoProvider(
  opts: DataForSeoOptions = {},
): SerpProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;

  const getCreds = () => ({
    login: (opts.login ?? process.env.DATAFORSEO_LOGIN ?? "").trim(),
    password: (opts.password ?? process.env.DATAFORSEO_PASSWORD ?? "").trim(),
  });

  const authHeader = () => {
    const { login, password } = getCreds();
    if (!login || !password) {
      throw new SerpProviderError(
        "DataForSEO is not configured. Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD.",
        { code: "UNCONFIGURED", retryable: false },
      );
    }
    const encoded = Buffer.from(`${login}:${password}`).toString("base64");
    return `Basic ${encoded}`;
  };

  async function postJson(
    endpoint: string,
    payload: unknown,
  ): Promise<DataForSeoTaskResponse> {
    let response: Response;
    try {
      response = await fetchImpl(`${BASE_URL}${endpoint}`, {
        method: "POST",
        headers: {
          Authorization: authHeader(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new SerpProviderError(
        `DataForSEO network error: ${err instanceof Error ? err.message : String(err)}`,
        { code: "NETWORK_ERROR", retryable: true },
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new SerpProviderError("DataForSEO authentication failed.", {
        code: "AUTH_FAILED",
        retryable: false,
        httpStatus: response.status,
      });
    }
    if (response.status === 429) {
      throw new SerpProviderError("DataForSEO rate limit reached.", {
        code: "RATE_LIMITED",
        retryable: true,
        httpStatus: 429,
      });
    }
    if (!response.ok) {
      throw new SerpProviderError(
        `DataForSEO HTTP ${response.status} error.`,
        {
          code: "UPSTREAM_ERROR",
          retryable: response.status >= 500,
          httpStatus: response.status,
        },
      );
    }

    const data = (await response.json()) as DataForSeoTaskResponse;
    const task = data.tasks?.[0];
    const taskCode = task?.status_code ?? data.status_code ?? 0;
    const taskMsg = task?.status_message || data.status_message || "Unknown error";

    if (taskCode !== 20000) {
      const lower = taskMsg.toLowerCase();
      if (taskCode === 40501 || lower.includes("location")) {
        throw new SerpProviderError(
          `DataForSEO could not resolve location: ${taskMsg}. Try "Town, County, Country" (e.g. "Dublin, Ireland").`,
          { code: "INVALID_LOCATION", retryable: false },
        );
      }
      if (taskCode === 40100 || taskCode === 40200 || taskCode === 40201) {
        throw new SerpProviderError(`DataForSEO account error: ${taskMsg}`, {
          code: "AUTH_FAILED",
          retryable: false,
        });
      }
      throw new SerpProviderError(`DataForSEO error (${taskCode}): ${taskMsg}`, {
        code: "UPSTREAM_ERROR",
        retryable: taskCode >= 50000,
      });
    }

    return data;
  }

  return {
    id: "dataforseo",
    label: "DataForSEO",

    isConfigured(): boolean {
      const { login, password } = getCreds();
      return Boolean(login && password);
    },

    async fetchOrganic(query: SerpQuery): Promise<OrganicSerpResult> {
      const locationName = formatDataForSeoLocation(
        query.location,
        query.countryCode,
      );
      const depth = Math.min(100, Math.max(10, query.organicDepth || 100));

      const data = await postJson("/serp/google/organic/live/advanced", [
        {
          keyword: query.term,
          location_name: locationName,
          language_code: query.languageCode.toLowerCase(),
          device: query.device,
          depth,
        },
      ]);

      const task = data.tasks?.[0];
      const result = task?.result?.[0];
      const items = result?.items ?? [];

      const organicEntries: OrganicEntry[] = [];
      const localPackEntries: MapsEntry[] = [];
      const relatedSearches: string[] = [];
      const peopleAlsoAsk: string[] = [];

      for (const item of items) {
        const type = asString(item.type);
        if (type === "organic") {
          const url = asString(item.url) || "";
          const rawDomain = asString(item.domain) || url;
          const rank =
            asNumber(item.rank_group) ??
            asNumber(item.rank_absolute) ??
            organicEntries.length + 1;
          organicEntries.push({
            rank,
            title: asString(item.title) || rawDomain || "Untitled",
            url,
            domain: normalizeDomain(rawDomain),
            displayUrl: asString(item.breadcrumb) || asString(item.domain),
            snippet: asString(item.description),
            isSponsored: false,
          });
        } else if (type === "local_pack") {
          const nested = Array.isArray(item.items)
            ? (item.items as Array<Record<string, unknown>>)
            : null;
          if (nested && nested.length > 0) {
            nested.forEach((sub, idx) => {
              if (!sub.is_paid) {
                localPackEntries.push(parseLocalItem(sub, idx + 1));
              }
            });
          } else if (!item.is_paid) {
            localPackEntries.push(
              parseLocalItem(item, localPackEntries.length + 1),
            );
          }
        } else if (type === "people_also_ask" && Array.isArray(item.items)) {
          for (const sub of item.items as Array<Record<string, unknown>>) {
            const q = asString(sub.title);
            if (q) peopleAlsoAsk.push(q);
          }
        } else if (type === "related_searches" && Array.isArray(item.items)) {
          for (const sub of item.items as Array<unknown>) {
            const q = typeof sub === "string" ? sub.trim() : "";
            if (q) relatedSearches.push(q);
          }
        }
      }

      // Normalize local pack ranks to sequential 1..N excluding paid entries
      const cleanedLocalPack = localPackEntries
        .filter((e) => !e.isSponsored)
        .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

      return {
        organicEntries,
        localPackEntries: cleanedLocalPack,
        relatedSearches,
        peopleAlsoAsk,
        costUsd: Number(task?.cost ?? data.cost ?? 0),
        provider: "dataforseo",
        rawTotalResults: asNumber(result?.se_results_count) ?? undefined,
      };
    },

    async fetchAutocomplete(query: {
      term: string;
      countryCode: string;
      languageCode: string;
    }): Promise<AutocompleteResult> {
      const data = await postJson("/serp/google/autocomplete/live/advanced", [
        {
          keyword: query.term,
          location_name: countryNameFromCode(query.countryCode),
          language_code: query.languageCode.toLowerCase(),
        },
      ]);
      const task = data.tasks?.[0];
      const items = task?.result?.[0]?.items ?? [];
      const suggestions = items
        .map((i) => asString(i.suggestion) || asString(i.title) || "")
        .filter(Boolean);
      return {
        suggestions,
        costUsd: Number(task?.cost ?? data.cost ?? 0),
        provider: "dataforseo",
      };
    },

    async fetchMaps(query: SerpQuery): Promise<MapsSerpResult> {
      const locationName = formatDataForSeoLocation(
        query.location,
        query.countryCode,
      );

      const data = await postJson("/serp/google/maps/live/advanced", [
        {
          keyword: query.term,
          location_name: locationName,
          language_code: query.languageCode.toLowerCase(),
          device: query.device,
          depth: 20,
        },
      ]);

      const task = data.tasks?.[0];
      const result = task?.result?.[0];
      const items = result?.items ?? [];

      const mapsEntries: MapsEntry[] = [];
      for (const item of items) {
        const type = asString(item.type);
        if (type && type !== "maps_search") continue;
        if (item.is_paid) continue;
        const parsed = parseLocalItem(item, mapsEntries.length + 1);
        mapsEntries.push({ ...parsed, rank: mapsEntries.length + 1 });
      }

      return {
        mapsEntries,
        costUsd: Number(task?.cost ?? data.cost ?? 0),
        provider: "dataforseo",
      };
    },

    async testConnection(): Promise<{ ok: boolean; message: string }> {
      if (!this.isConfigured()) {
        return {
          ok: false,
          message:
            "Missing DATAFORSEO_LOGIN or DATAFORSEO_PASSWORD in environment.",
        };
      }
      try {
        const response = await fetchImpl(`${BASE_URL}/appendix/user_data`, {
          method: "GET",
          headers: { Authorization: authHeader() },
        });
        if (!response.ok) {
          return {
            ok: false,
            message: `DataForSEO returned HTTP ${response.status}.`,
          };
        }
        const json = (await response.json()) as {
          tasks?: Array<{
            result?: Array<{ money?: { balance?: number } }>;
          }>;
        };
        const balance = json.tasks?.[0]?.result?.[0]?.money?.balance;
        return {
          ok: true,
          message:
            typeof balance === "number"
              ? `Connected to DataForSEO (account balance: $${balance.toFixed(2)}).`
              : "Connected to DataForSEO.",
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Connection failed.",
        };
      }
    },
  };
}

export async function fetchDataForSeoSearchVolumes(
  keywords: string[],
  opts: {
    countryCode: string;
    languageCode: string;
    login?: string;
    password?: string;
    fetchImpl?: typeof fetch;
  },
): Promise<KeywordVolumeBatchResult> {
  const login = (opts.login ?? process.env.DATAFORSEO_LOGIN ?? "").trim();
  const password = (opts.password ?? process.env.DATAFORSEO_PASSWORD ?? "").trim();
  if (!login || !password) {
    throw new SerpProviderError("DataForSEO credentials not configured.", {
      code: "UNCONFIGURED",
      retryable: false,
    });
  }

  const uniqueKeywords = Array.from(
    new Set(keywords.map((k) => k.trim()).filter(Boolean)),
  ).slice(0, 700);
  if (uniqueKeywords.length === 0) {
    return { entries: [], costUsd: 0 };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const encoded = Buffer.from(`${login}:${password}`).toString("base64");
  const response = await fetchImpl(
    `${BASE_URL}/keywords_data/google_ads/search_volume/live`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${encoded}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        {
          keywords: uniqueKeywords,
          location_name: countryNameFromCode(opts.countryCode),
          language_code: opts.languageCode.toLowerCase(),
        },
      ]),
    },
  );

  if (!response.ok) {
    throw new SerpProviderError(
      `DataForSEO Search Volume HTTP ${response.status} error.`,
      { code: "UPSTREAM_ERROR", retryable: response.status >= 500 },
    );
  }

  const data = (await response.json()) as {
    cost?: number;
    tasks?: Array<{
      status_code?: number;
      status_message?: string;
      cost?: number;
      result?: Array<{
        keyword?: string;
        search_volume?: number | null;
        cpc?: number | null;
        competition_index?: number | null;
        competition?: string | number | null;
      }>;
    }>;
  };

  const task = data.tasks?.[0];
  if (!task || task.status_code !== 20000) {
    throw new SerpProviderError(
      `DataForSEO Search Volume error: ${task?.status_message || "Unknown"}`,
      { code: "UPSTREAM_ERROR", retryable: false },
    );
  }

  const entries: KeywordVolumeEntry[] = (task.result ?? [])
    .filter((r) => typeof r.keyword === "string" && r.keyword.trim())
    .map((r) => {
      let comp: number | null = null;
      if (typeof r.competition_index === "number") {
        comp = Number((r.competition_index / 100).toFixed(2));
      } else if (typeof r.competition === "number") {
        comp = Number(r.competition.toFixed(2));
      }
      return {
        term: r.keyword!.trim(),
        monthlyVolume:
          typeof r.search_volume === "number" ? r.search_volume : null,
        cpcUsd: typeof r.cpc === "number" ? Number(r.cpc.toFixed(2)) : null,
        competition: comp,
      };
    });

  return {
    entries,
    costUsd: Number(task.cost ?? data.cost ?? 0),
  };
}
