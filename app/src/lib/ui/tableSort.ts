/**
 * Pure table-cell parsing and sorting utilities shared by the global
 * `UniversalTableSort` enhancer and native React sortable tables.
 *
 * Handles currencies (€3,065.00, -€45.50), percentages (23.6%), fractions
 * ("2 of 10 20%", "12/12 approved"), durations ("7h 41m", "45 min"),
 * Irish/ISO/short dates ("25 Nov 2026", "1 Mar 2027 (expired)", "2026-12-03",
 * "24/11/2026"), and natural case-insensitive text, while keeping empty and
 * placeholder cells pinned to the bottom regardless of sort direction.
 */

export type SortDir = "asc" | "desc";
export type ColumnSortType = "date" | "number" | "text";

export type ParsedSortValue =
  | { kind: "empty"; raw: string }
  | { kind: "date"; value: number; raw: string }
  | { kind: "number"; value: number; tie: number; raw: string }
  | { kind: "text"; value: string; raw: string };

const EMPTY_PLACEHOLDERS = new Set([
  "",
  "-",
  "--",
  "—",
  "–",
  "n/a",
  "na",
  "none",
  "never",
  "no messages",
  "no phone",
  "no email",
  "no ad spend",
  "— no ad spend",
  "- no ad spend",
  "unscheduled",
  "not set",
]);

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const SKIP_HEADER_RE = /^(actions?|options?|menu|select|manage)$/i;

export function isSkippableHeaderLabel(label: string): boolean {
  const cleaned = label.replace(/\s+/g, " ").trim();
  if (!cleaned) return true;
  return SKIP_HEADER_RE.test(cleaned);
}

function normalizeText(raw: string): string {
  return raw
    .replace(/^[\s•·●○◦▪▫◆◇]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseTimeOffsetMs(timeStr?: string): number {
  if (!timeStr) return 0;
  const m = timeStr.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(am|pm))?$/i);
  if (!m) return 0;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  const ap = m[4]?.toLowerCase();
  if (ap === "pm" && hh < 12) hh += 12;
  if (ap === "am" && hh === 12) hh = 0;
  return ((hh * 60 + mm) * 60 + ss) * 1000;
}

function tryParseDate(text: string): number | null {
  // Strip trailing annotations like "(expired)" or "(in 3 days)"
  const cleaned = text
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .replace(/^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*,?\s+/i, "")
    .trim();
  if (!cleaned) return null;

  // ISO: YYYY-MM-DD with optional time
  const iso = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s,·]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?))?/i);
  if (iso) {
    const base = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return base + parseTimeOffsetMs(iso[4]);
  }

  // Day Month Year (optional time): "25 Nov 2026", "1 Mar 2027", "03 Dec 2026 · 14:20"
  const dmy = cleaned.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:[\s,·]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?))?$/i,
  );
  if (dmy) {
    const month = MONTHS[dmy[2].toLowerCase()];
    if (month !== undefined) {
      return Date.UTC(Number(dmy[3]), month, Number(dmy[1])) + parseTimeOffsetMs(dmy[4]);
    }
  }

  // Month Day, Year: "Nov 25, 2026"
  const mdy = cleaned.match(
    /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})(?:[\s,·]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?))?$/i,
  );
  if (mdy) {
    const month = MONTHS[mdy[1].toLowerCase()];
    if (month !== undefined) {
      return Date.UTC(Number(mdy[3]), month, Number(mdy[2])) + parseTimeOffsetMs(mdy[4]);
    }
  }

  // Irish/EU DD/MM/YYYY
  const slash = cleaned.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\s,·]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?))?$/i,
  );
  if (slash) {
    const day = Number(slash[1]);
    const month = Number(slash[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return Date.UTC(Number(slash[3]), month - 1, day) + parseTimeOffsetMs(slash[4]);
    }
  }

  // Day Month (no year), e.g. "25 Nov" or "1 Jan, 15:24"
  const dm = cleaned.match(/^(\d{1,2})\s+([A-Za-z]{3,9})(?:[\s,·]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?))?$/i);
  if (dm) {
    const month = MONTHS[dm[2].toLowerCase()];
    if (month !== undefined) {
      return Date.UTC(2000, month, Number(dm[1])) + parseTimeOffsetMs(dm[3]);
    }
  }

  return null;
}

function tryParseNumber(text: string): { value: number; tie: number } | null {
  // Never treat phone numbers (e.g. +353 87 123 4567 or 083 867 2844) as numeric values.
  if (/^\+?\d[\d\s()-]{6,}$/.test(text) && /\s/.test(text) && !/[€$£%]/.test(text)) {
    return null;
  }

  // Fractions with percentage: "2 of 10 20%", "1 of 1 100%"
  const ofPct = text.match(/^(-?\d[\d,]*(?:\.\d+)?)\s+of\s+(\d[\d,]*(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)%$/i);
  if (ofPct) {
    const num = Number(ofPct[1].replace(/,/g, ""));
    const pct = Number(ofPct[3]);
    if (Number.isFinite(pct)) return { value: pct, tie: Number.isFinite(num) ? num : 0 };
  }

  // Currency "€100.00 of €100.00" -> leading currency amount
  const moneyOf = text.match(/^([-+]?)\s*[€$£]\s*(\d[\d,]*(?:\.\d+)?)\s+of\s+[€$£]\s*\d/i);
  if (moneyOf) {
    const sign = moneyOf[1] === "-" ? -1 : 1;
    const val = Number(moneyOf[2].replace(/,/g, "")) * sign;
    if (Number.isFinite(val)) return { value: val, tie: 0 };
  }

  // Ratio / count: "12/12 approved", "3 / 10", "2 of 5"
  const ratio = text.match(/^(\d[\d,]*)\s*(?:\/|\bof\b)\s*(\d[\d,]*)(?:\s+[a-z]+)?$/i);
  if (ratio) {
    const num = Number(ratio[1].replace(/,/g, ""));
    const den = Number(ratio[2].replace(/,/g, ""));
    if (Number.isFinite(num) && Number.isFinite(den)) {
      return { value: den > 0 ? num / den : num, tie: num };
    }
  }

  // Duration: "7h 41m", "45 min", "2d 3h", "30s"
  const dur = text.match(/^(?:(\d+(?:\.\d+)?)\s*d\b)?\s*(?:(\d+(?:\.\d+)?)\s*h(?:rs?)?\b)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:ins?)?\b)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ecs?)?\b)?$/i);
  if (dur && (dur[1] || dur[2] || dur[3] || dur[4])) {
    const mins =
      Number(dur[1] || 0) * 1440 +
      Number(dur[2] || 0) * 60 +
      Number(dur[3] || 0) +
      Number(dur[4] || 0) / 60;
    return { value: mins, tie: 0 };
  }

  // Plain currency / percentage / multiplier / compact K/M / integer/float
  // Matches: "€10,753.00", "-€45.50", "€0", "23.6%", "11.0×", "1,234", "4.2k", "+12%"
  const num = text.match(
    /^([-+−]?)\s*([€$£]?)\s*([-+−]?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*([kmb])?\s*(%|×|x|kg|cm|lbs?|pts?)?$/i,
  );
  if (num) {
    const signStr = num[1] || num[3];
    const sign = signStr === "-" || signStr === "−" ? -1 : 1;
    const rawDigits = `${num[4].replace(/,/g, "")}${num[5] ? `.${num[5]}` : ""}`;
    let val = Number(rawDigits) * sign;
    const mult = num[6]?.toLowerCase();
    if (mult === "k") val *= 1e3;
    else if (mult === "m") val *= 1e6;
    else if (mult === "b") val *= 1e9;
    if (Number.isFinite(val)) return { value: val, tie: 0 };
  }

  return null;
}

export function parseSortableValue(raw: string): ParsedSortValue {
  const cleaned = normalizeText(raw);
  if (EMPTY_PLACEHOLDERS.has(cleaned.toLowerCase())) {
    return { kind: "empty", raw: cleaned };
  }

  const dateMs = tryParseDate(cleaned);
  if (dateMs !== null) {
    return { kind: "date", value: dateMs, raw: cleaned };
  }

  const num = tryParseNumber(cleaned);
  if (num !== null) {
    return { kind: "number", value: num.value, tie: num.tie, raw: cleaned };
  }

  return { kind: "text", value: cleaned, raw: cleaned };
}

export function inferColumnSortType(values: readonly ParsedSortValue[]): ColumnSortType {
  let dates = 0;
  let numbers = 0;
  let nonEmpty = 0;
  for (const v of values) {
    if (v.kind === "empty") continue;
    nonEmpty++;
    if (v.kind === "date") dates++;
    else if (v.kind === "number") numbers++;
  }
  if (nonEmpty === 0) return "text";
  if (dates / nonEmpty >= 0.7) return "date";
  if (numbers / nonEmpty >= 0.7) return "number";
  return "text";
}

export function defaultDirForType(type: ColumnSortType): SortDir {
  return type === "text" ? "asc" : "desc";
}

const TEXT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function compareParsedValues(
  a: ParsedSortValue,
  b: ParsedSortValue,
  type: ColumnSortType,
  dir: SortDir,
): number {
  const aEmpty = a.kind === "empty";
  const bEmpty = b.kind === "empty";
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  const mult = dir === "asc" ? 1 : -1;

  if (type === "date" && a.kind === "date" && b.kind === "date") {
    if (a.value !== b.value) return (a.value - b.value) * mult;
    return 0;
  }

  if (type === "number" && a.kind === "number" && b.kind === "number") {
    if (a.value !== b.value) return (a.value - b.value) * mult;
    if (a.tie !== b.tie) return (a.tie - b.tie) * mult;
    return 0;
  }

  // Type mismatch within a mostly numeric/date column: keep parsed values ahead of text fallbacks.
  if (type === "date" && (a.kind === "date") !== (b.kind === "date")) {
    return a.kind === "date" ? -1 : 1;
  }
  if (type === "number" && (a.kind === "number") !== (b.kind === "number")) {
    return a.kind === "number" ? -1 : 1;
  }

  return TEXT_COLLATOR.compare(a.raw, b.raw) * mult;
}
