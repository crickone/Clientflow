export const COUNTRY_NAMES: Record<string, string> = {
  IE: "Ireland",
  GB: "United Kingdom",
  UK: "United Kingdom",
  US: "United States",
  AU: "Australia",
  CA: "Canada",
  NZ: "New Zealand",
  DE: "Germany",
  FR: "France",
  ES: "Spain",
  IT: "Italy",
  NL: "Netherlands",
  BE: "Belgium",
  PT: "Portugal",
  SE: "Sweden",
  NO: "Norway",
  DK: "Denmark",
  CH: "Switzerland",
  AT: "Austria",
  PL: "Poland",
};

export function countryNameFromCode(countryCode: string): string {
  const code = countryCode.trim().toUpperCase();
  return COUNTRY_NAMES[code] || code;
}

/**
 * DataForSEO expects `location_name` formatted as comma-separated tokens
 * without spaces after commas, ending in the country name, e.g.
 * "Clonmel,County Tipperary,Ireland" or "Dublin,Ireland".
 */
export function formatDataForSeoLocation(
  location: string,
  countryCode: string,
): string {
  const country = countryNameFromCode(countryCode);
  const parts = location
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return country;

  const lastLower = parts[parts.length - 1].toLowerCase();
  if (
    lastLower !== country.toLowerCase() &&
    lastLower !== countryCode.trim().toLowerCase()
  ) {
    parts.push(country);
  } else {
    parts[parts.length - 1] = country;
  }

  return parts.join(",");
}

export function formatSerperLocation(
  location: string,
  countryCode: string,
): string {
  const country = countryNameFromCode(countryCode);
  const parts = location
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return country;

  const lastLower = parts[parts.length - 1].toLowerCase();
  if (
    lastLower !== country.toLowerCase() &&
    lastLower !== countryCode.trim().toLowerCase()
  ) {
    parts.push(country);
  } else {
    parts[parts.length - 1] = country;
  }

  return parts.join(", ");
}
