import type { DeviceType, MapsEntry, OrganicEntry } from "@/lib/serp/types";

const LEGAL_SUFFIXES = new Set([
  "ltd",
  "limited",
  "inc",
  "incorporated",
  "llc",
  "plc",
  "corp",
  "corporation",
  "co",
]);

export function normalizeDomain(input: string | null | undefined): string {
  if (!input) return "";
  const trimmed = input.trim();
  if (!trimmed) return "";

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith("www.")) {
      host = host.slice(4);
    }
    if (!host || !host.includes(".")) return "";
    return host;
  } catch {
    const fallback = trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split(/[/?#:]/)[0]
      .trim();
    return fallback.includes(".") ? fallback : "";
  }
}

export function normalizeBusinessName(
  input: string | null | undefined,
): string {
  if (!input) return "";
  const stripped = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!stripped) return "";

  const tokens = stripped
    .split(" ")
    .filter((token) => token.length > 0 && !LEGAL_SUFFIXES.has(token));

  return tokens.join(" ").trim();
}

export function domainMatches(
  entryDomainOrUrl: string | null | undefined,
  targetNormalizedDomain: string,
): boolean {
  const target = normalizeDomain(targetNormalizedDomain);
  const candidate = normalizeDomain(entryDomainOrUrl);
  if (!target || !candidate) return false;
  return candidate === target || candidate.endsWith(`.${target}`);
}

export interface OrganicMatch {
  rank: number;
  url: string;
}

export function matchOrganic(
  entries: OrganicEntry[],
  targetDomain: string,
): OrganicMatch | null {
  const normalizedTarget = normalizeDomain(targetDomain);
  if (!normalizedTarget) return null;

  const sorted = [...entries]
    .filter((e) => !e.isSponsored && Number.isFinite(e.rank) && e.rank > 0)
    .sort((a, b) => a.rank - b.rank);

  for (const entry of sorted) {
    const entryDom = entry.domain || entry.url;
    if (domainMatches(entryDom, normalizedTarget)) {
      return { rank: entry.rank, url: entry.url };
    }
  }
  return null;
}

export interface MatchTarget {
  name: string;
  domain?: string | null;
  normalizedDomain?: string | null;
  gbpName?: string | null;
  placeId?: string | null;
}

export interface MapsMatch {
  rank: number;
  rating: number | null;
  reviewCount: number | null;
  placeId: string | null;
  title: string;
}

function isWholeWordPhraseMatch(haystack: string, needle: string): boolean {
  if (!haystack || !needle) return false;
  const words = needle.split(" ").filter(Boolean);
  if (words.length < 2 || needle.length < 8) return false;
  const paddedHaystack = ` ${haystack} `;
  const paddedNeedle = ` ${needle} `;
  return paddedHaystack.includes(paddedNeedle);
}

function toMapsMatch(entry: MapsEntry): MapsMatch {
  return {
    rank: entry.rank,
    rating: entry.rating ?? null,
    reviewCount: entry.reviewCount ?? null,
    placeId: entry.placeId || entry.cid || null,
    title: entry.title,
  };
}

export function matchMaps(
  entries: MapsEntry[],
  target: MatchTarget,
): MapsMatch | null {
  const sorted = [...entries]
    .filter((e) => !e.isSponsored && Number.isFinite(e.rank) && e.rank > 0)
    .sort((a, b) => a.rank - b.rank);

  if (sorted.length === 0) return null;

  const targetPlaceId = target.placeId?.trim() || "";
  const targetDomain = normalizeDomain(target.normalizedDomain || target.domain);
  const targetNames = Array.from(
    new Set(
      [
        normalizeBusinessName(target.gbpName),
        normalizeBusinessName(target.name),
      ].filter(Boolean),
    ),
  );

  // Tier 1: exact Place ID or CID match
  if (targetPlaceId) {
    for (const entry of sorted) {
      if (
        (entry.placeId && entry.placeId.trim() === targetPlaceId) ||
        (entry.cid && entry.cid.trim() === targetPlaceId)
      ) {
        return toMapsMatch(entry);
      }
    }
  }

  // Tier 2: normalized website domain match
  if (targetDomain) {
    for (const entry of sorted) {
      if (domainMatches(entry.domain || entry.url, targetDomain)) {
        return toMapsMatch(entry);
      }
    }
  }

  // Tier 3: exact normalized business name match
  if (targetNames.length > 0) {
    for (const entry of sorted) {
      const entryName = normalizeBusinessName(entry.title);
      if (entryName && targetNames.includes(entryName)) {
        return toMapsMatch(entry);
      }
    }
  }

  // Tier 4: unambiguous whole-word phrase containment (>= 2 words and >= 8 chars)
  if (targetNames.length > 0) {
    for (const entry of sorted) {
      const entryName = normalizeBusinessName(entry.title);
      if (!entryName) continue;
      for (const candidateName of targetNames) {
        if (
          isWholeWordPhraseMatch(entryName, candidateName) ||
          isWholeWordPhraseMatch(candidateName, entryName)
        ) {
          return toMapsMatch(entry);
        }
      }
    }
  }

  return null;
}

export function buildQueryKey(q: {
  term: string;
  location: string;
  countryCode: string;
  languageCode: string;
  device: DeviceType;
}): string {
  return [
    q.term.trim().toLowerCase().replace(/\s+/g, " "),
    q.location.trim().toLowerCase().replace(/\s+/g, " "),
    q.countryCode.trim().toUpperCase(),
    q.languageCode.trim().toLowerCase(),
    q.device,
  ].join("|");
}
