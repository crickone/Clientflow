export interface CsvRankingRow {
  businessName: string;
  keyword: string;
  location: string;
  countryCode: string;
  device: string;
  organicRank: number | null;
  organicDelta: number | null;
  organicUrl: string | null;
  localPackRank: number | null;
  mapsRank: number | null;
  mapsDelta: number | null;
  mapsRating: number | null;
  mapsReviewCount: number | null;
  checkedAt: string | null;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildRankingsCsv(rows: CsvRankingRow[]): string {
  const headers = [
    "Business",
    "Keyword",
    "Location",
    "Country",
    "Device",
    "Organic Rank",
    "Organic Change",
    "Organic URL",
    "Local 3-Pack Rank",
    "Maps Rank",
    "Maps Change",
    "Maps Rating",
    "Maps Reviews",
    "Last Checked (UTC)",
  ];

  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.businessName,
        row.keyword,
        row.location,
        row.countryCode,
        row.device,
        row.organicRank ?? "Not ranked",
        row.organicDelta === null
          ? ""
          : row.organicDelta > 0
            ? `+${row.organicDelta}`
            : String(row.organicDelta),
        row.organicUrl ?? "",
        row.localPackRank ?? "Not in pack",
        row.mapsRank ?? "Not ranked",
        row.mapsDelta === null
          ? ""
          : row.mapsDelta > 0
            ? `+${row.mapsDelta}`
            : String(row.mapsDelta),
        row.mapsRating ?? "",
        row.mapsReviewCount ?? "",
        row.checkedAt ?? "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  return `${lines.join("\r\n")}\r\n`;
}
