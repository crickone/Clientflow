export type ProviderId = "dataforseo" | "serper" | "demo";
export type DeviceType = "desktop" | "mobile";
export type SearchType = "organic" | "maps";

export interface DemoHints {
  domains?: string[];
  names?: string[];
}

export interface SerpQuery {
  term: string;
  location: string;
  countryCode: string;
  languageCode: string;
  device: DeviceType;
  organicDepth: number;
  demoHints?: DemoHints;
}

export interface OrganicEntry {
  rank: number;
  title: string;
  url: string;
  domain: string;
  displayUrl?: string;
  snippet?: string;
  isSponsored?: boolean;
}

export interface MapsEntry {
  rank: number;
  title: string;
  domain?: string;
  url?: string;
  placeId?: string;
  cid?: string;
  rating?: number | null;
  reviewCount?: number | null;
  address?: string;
  category?: string;
  isSponsored?: boolean;
}

export interface OrganicSerpResult {
  organicEntries: OrganicEntry[];
  localPackEntries: MapsEntry[];
  relatedSearches?: string[];
  peopleAlsoAsk?: string[];
  costUsd: number;
  provider: ProviderId;
  rawTotalResults?: number;
}

export interface AutocompleteResult {
  suggestions: string[];
  costUsd: number;
  provider: ProviderId;
}

export interface KeywordVolumeEntry {
  term: string;
  monthlyVolume: number | null;
  cpcUsd: number | null;
  competition: number | null;
}

export interface KeywordVolumeBatchResult {
  entries: KeywordVolumeEntry[];
  costUsd: number;
}

export interface MapsSerpResult {
  mapsEntries: MapsEntry[];
  costUsd: number;
  provider: ProviderId;
}

export type SerpErrorCode =
  | "UNCONFIGURED"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "INVALID_LOCATION"
  | "UPSTREAM_ERROR"
  | "NETWORK_ERROR";

export class SerpProviderError extends Error {
  readonly code: SerpErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;

  constructor(
    message: string,
    opts: { code: SerpErrorCode; retryable?: boolean; httpStatus?: number },
  ) {
    super(message);
    this.name = "SerpProviderError";
    this.code = opts.code;
    this.retryable = opts.retryable ?? false;
    this.httpStatus = opts.httpStatus;
  }
}

export interface SerpProvider {
  readonly id: ProviderId;
  readonly label: string;
  isConfigured(): boolean;
  fetchOrganic(query: SerpQuery): Promise<OrganicSerpResult>;
  fetchMaps(query: SerpQuery): Promise<MapsSerpResult>;
  fetchAutocomplete?(query: {
    term: string;
    countryCode: string;
    languageCode: string;
  }): Promise<AutocompleteResult>;
  testConnection(): Promise<{ ok: boolean; message: string }>;
}
