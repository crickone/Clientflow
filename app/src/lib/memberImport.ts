/**
 * Migration concierge — pure CSV helpers for the member-import wizard.
 *
 * Deliberately dependency-free and framework-free (NO `server-only`, no db, no
 * next imports) so it runs identically in the browser (instant wizard preview)
 * and in the server import action (source of truth), and is unit-testable under
 * the plain tsx runner. Everything here is a pure function.
 */

import { cleanCustomFieldValue, humanizeFieldLabel, isLikelySensitiveField, normalizeFieldKey } from "./customFields/model";

// ── field model ───────────────────────────────────────────────────────────────

/** The AdonisAgent fields a CSV/spreadsheet column can be mapped onto. */
export type MemberField =
  | "fullName"
  | "firstName"
  | "lastName"
  | "email"
  | "phone"
  | "joinDate"
  | "membershipPlan"
  | "notes";

export const MEMBER_FIELDS: MemberField[] = [
  "fullName",
  "firstName",
  "lastName",
  "email",
  "phone",
  "joinDate",
  "membershipPlan",
  "notes",
];

export const FIELD_LABELS: Record<MemberField, string> = {
  fullName: "Full name",
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  phone: "Phone",
  joinDate: "Join date",
  membershipPlan: "Membership plan",
  notes: "Notes",
};

/** Configuration for an extra spreadsheet column saved as a tenant custom field. */
export interface CustomFieldColumnMapping {
  colIndex: number;
  label: string;
  sensitive: boolean;
  include: boolean;
}

/** A single CSV row projected onto the AdonisAgent field model. */
export interface MappedRow {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  joinDate: string;
  membershipPlan: string;
  notes: string;
}

export type ColumnMapping = Partial<Record<MemberField, number>>;

/** The most rows one import takes (members and leads). */
export const MAX_IMPORT_ROWS = 20000;

// ── CSV parsing (RFC-4180-ish, delimiter-sniffing) ────────────────────────────

/** Pick the most likely delimiter by counting occurrences on the header line. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const candidates = [",", "\t", ";", "|"];
  let best = ",";
  let bestN = -1;
  for (const d of candidates) {
    // Count delimiters that aren't inside the first pair of quotes (best-effort).
    const n = firstLine.split(d).length - 1;
    if (n > bestN) {
      best = d;
      bestN = n;
    }
  }
  return best;
}

/** Split delimited text into records, honouring quoted fields (commas, newlines,
 *  escaped `""`). Returns raw records including the header record. */
function parseRecords(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  // Flush the trailing field/record.
  row.push(field);
  rows.push(row);
  return rows;
}

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

/**
 * Detect the real header row index in a sheet that may begin with report title
 * banners (e.g. row 0 = ["Clients\nOptimal Health...", "", ""], row 1 = blank,
 * row 2 = ["Name", "E-mail", "Phone", ...]).
 */
export function detectHeaderRowIndex(records: string[][]): number {
  if (records.length <= 1) return 0;
  const nonEmptyCount = (r: string[]) => r.filter((c) => String(c ?? "").trim() !== "").length;
  // If row 0 already has 2+ populated cells, treat it as the header row.
  if (nonEmptyCount(records[0]) >= 2) return 0;

  const limit = Math.min(records.length, 10);
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < limit; i++) {
    const row = records[i];
    const count = nonEmptyCount(row);
    if (count < 2) continue;
    const mapped = suggestMapping(row.map((c) => String(c ?? "").trim()));
    const matchCount = Object.keys(mapped).length;
    const score = matchCount * 100 + count;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Normalize raw 2D tabular rows (from CSV or Excel) into `{ headers, rows }`,
 * skipping report title banners and fully blank rows.
 */
export function normalizeTabularRows(rawRows: string[][], delimiter = ","): ParsedCsv {
  const cleaned = rawRows
    .map((r) => r.map((c) => String(c ?? "")))
    .filter((r) => r.some((c) => c.trim() !== ""));
  if (cleaned.length === 0) return { headers: [], rows: [], delimiter };
  const headerIdx = detectHeaderRowIndex(cleaned);
  const header = cleaned[headerIdx].map((h) => h.trim());
  const rows = cleaned.slice(headerIdx + 1);
  return { headers: header, rows, delimiter };
}

/**
 * Parse a CSV/TSV/semicolon file into `{ headers, rows }`. Sniffs the delimiter,
 * strips a UTF-8 BOM, skips banner rows, and drops fully-blank records.
 */
export function parseCsv(text: string): ParsedCsv {
  const clean = (text ?? "").replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(clean);
  const records = parseRecords(clean, delimiter);
  return normalizeTabularRows(records, delimiter);
}

// ── mapping auto-suggestion (competitor header names) ─────────────────────────

const norm = (s: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Header synonyms for common gym-software exports (Mindbody, Glofox, LegitFit,
 * TeamUp). Matched normalized (lowercased, alphanumerics only), so "Mobile
 * Phone" and "mobile_phone" both collapse to "mobilephone".
 */
const SYNONYMS: Record<MemberField, string[]> = {
  fullName: [
    "name",
    "full name",
    "fullname",
    "client name",
    "member name",
    "contact name",
    "customer name",
  ],
  firstName: [
    "first name",
    "firstname",
    "first",
    "given name",
    "givenname",
    "fname",
    "member first name",
    "client first name",
    "forename",
  ],
  lastName: [
    "last name",
    "lastname",
    "last",
    "surname",
    "family name",
    "familyname",
    "lname",
    "member last name",
    "client last name",
  ],
  email: [
    "email",
    "email address",
    "emailaddress",
    "e-mail",
    "member email",
    "client email",
    "primary email",
    "contact email",
  ],
  phone: [
    "phone",
    "phone number",
    "mobile",
    "mobile phone",
    "mobile number",
    "mobilephone",
    "cell",
    "cell phone",
    "telephone",
    "tel",
    "contact number",
    "contact phone",
  ],
  joinDate: [
    "join date",
    "joined",
    "date joined",
    "member since",
    "start date",
    "startdate",
    "signup date",
    "sign up date",
    "registration date",
    "registered",
    "created",
    "created date",
    "date added",
    "membership start",
  ],
  membershipPlan: [
    "membership",
    "membership plan",
    "membership type",
    "membership name",
    "plan",
    "plan name",
    "package",
    "product",
    "pricing option",
    "subscription",
    "tier",
  ],
  notes: ["notes", "note", "comments", "comment", "remarks", "memo"],
};

/**
 * Best-effort auto-map of CSV columns onto fields, for any import that names
 * its fields and their header synonyms (members here, leads in
 * lib/leadImport.ts). Each column and each field is used at most once. Two
 * passes: exact normalized match first, then a `contains` fallback (e.g.
 * "MemberEmailAddress" -> email). Synonyms listed in `exactOnly` (a generic
 * word like "name" or "date") only match a header exactly. Fields are tried
 * in the order given, so put the specific ones first.
 */
export function suggestColumns<F extends string>(
  headers: string[],
  fields: readonly F[],
  synonyms: Record<F, readonly string[]>,
  opts: { exactOnly?: readonly string[] } = {},
): Partial<Record<F, number>> {
  const normHeaders = headers.map(norm);
  const exactOnly = new Set((opts.exactOnly ?? []).map(norm));
  const mapping: Partial<Record<F, number>> = {};
  const usedCols = new Set<number>();

  const claim = (field: F, col: number) => {
    mapping[field] = col;
    usedCols.add(col);
  };

  // Pass 1 — exact normalized equality.
  for (const field of fields) {
    const syns = synonyms[field].map(norm);
    for (let i = 0; i < normHeaders.length; i++) {
      if (usedCols.has(i)) continue;
      if (normHeaders[i] && syns.includes(normHeaders[i])) {
        claim(field, i);
        break;
      }
    }
  }

  // Pass 2 — header contains a synonym (longest synonyms first to avoid a short
  // token like "tel" grabbing a header meant for something more specific).
  for (const field of fields) {
    if (mapping[field] !== undefined) continue;
    const syns = synonyms[field]
      .map(norm)
      .filter((s) => s.length >= 3 && !exactOnly.has(s))
      .sort((a, b) => b.length - a.length);
    for (let i = 0; i < normHeaders.length; i++) {
      if (usedCols.has(i)) continue;
      const h = normHeaders[i];
      if (h && syns.some((s) => h.includes(s))) {
        claim(field, i);
        break;
      }
    }
  }

  return mapping;
}

/** Best-effort auto-map of a member export's columns (suggestColumns over the member synonyms). */
export function suggestMapping(headers: string[]): ColumnMapping {
  const withoutFullName = MEMBER_FIELDS.filter((f) => f !== "fullName");
  const base = suggestColumns(headers, withoutFullName, SYNONYMS);
  if (base.firstName !== undefined || base.lastName !== undefined) return base;
  const full = suggestColumns(headers, ["fullName"], { fullName: SYNONYMS.fullName }, { exactOnly: ["name"] });
  if (full.fullName !== undefined) {
    const used = new Set(Object.values(base));
    if (!used.has(full.fullName)) {
      return { ...base, fullName: full.fullName };
    }
  }
  return base;
}

/**
 * Suggest dynamic custom field definitions for any columns not mapped onto a
 * built-in `MemberField`. Pre-checks columns that carry at least one non-placeholder value.
 */
export function suggestCustomFieldColumns(
  headers: string[],
  mapping: ColumnMapping,
  rows: string[][],
): CustomFieldColumnMapping[] {
  const usedCols = new Set(
    Object.values(mapping).filter((v): v is number => typeof v === "number"),
  );
  const sampleRows = rows.slice(0, 200);
  const out: CustomFieldColumnMapping[] = [];
  for (let i = 0; i < headers.length; i++) {
    if (usedCols.has(i)) continue;
    const rawHeader = (headers[i] ?? "").trim();
    if (!rawHeader || !normalizeFieldKey(rawHeader)) continue;
    const label = humanizeFieldLabel(rawHeader);
    const hasValue = sampleRows.some((r) => cleanCustomFieldValue(r[i]) !== null);
    out.push({
      colIndex: i,
      label,
      sensitive: isLikelySensitiveField(`${rawHeader} ${label}`),
      include: hasValue,
    });
  }
  return out;
}

// ── row projection + validation ───────────────────────────────────────────────

/** Split "Aoife O'Connor" or "O'Connor, Aoife" cleanly into first & last name. */
export function splitFullName(full: string): { firstName: string; lastName: string } {
  const trimmed = (full ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) return { firstName: "", lastName: "" };
  if (trimmed.includes(",")) {
    const [last, first] = trimmed.split(",", 2).map((s) => s.trim());
    return { firstName: first || last, lastName: first ? last : "" };
  }
  const idx = trimmed.indexOf(" ");
  if (idx === -1) return { firstName: trimmed, lastName: "" };
  return {
    firstName: trimmed.slice(0, idx).trim(),
    lastName: trimmed.slice(idx + 1).trim(),
  };
}

/** Strip leading Excel text-escape apostrophes (e.g. `'+353873362655` -> `+353873362655`). */
export function cleanSpreadsheetPhone(raw: string): string {
  return (raw ?? "").trim().replace(/^'+/, "").trim();
}

/** Project a raw CSV/spreadsheet row onto the field model using a column mapping. */
export function mapRow(row: string[], mapping: ColumnMapping): MappedRow {
  const at = (field: MemberField) => {
    const i = mapping[field];
    return i === undefined ? "" : (row[i] ?? "").trim();
  };
  let firstName = at("firstName");
  let lastName = at("lastName");
  const fullName = at("fullName");
  if (!firstName && !lastName && fullName) {
    const split = splitFullName(fullName);
    firstName = split.firstName;
    lastName = split.lastName;
  }
  return {
    firstName,
    lastName,
    email: at("email"),
    phone: cleanSpreadsheetPhone(at("phone")),
    joinDate: at("joinDate"),
    membershipPlan: at("membershipPlan"),
    notes: at("notes"),
  };
}

/** A plausible email address: something@something.tld, no spaces. */
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface RowValidation {
  /** True when the row can be imported (no blocking errors). */
  ok: boolean;
  /** Blocking problems (row would be skipped). */
  errors: string[];
  /** Non-blocking flags (row imports, but worth surfacing in the preview). */
  warnings: string[];
}

/**
 * Validate a mapped row. Blocking: no name at all, or a present-but-malformed
 * email (would create junk). Non-blocking warnings: missing email, missing
 * phone, unparseable join date.
 */
export function validateRow(m: MappedRow): RowValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!m.firstName && !m.lastName) errors.push("Missing name");
  if (m.email && !EMAIL_RE.test(m.email)) errors.push("Invalid email address");

  if (!m.email) warnings.push("No email");
  if (!m.phone) warnings.push("No phone");
  if (m.joinDate && normalizeDate(m.joinDate) === null) warnings.push("Unrecognised join date");

  return { ok: errors.length === 0, errors, warnings };
}

// ── dedupe keys ───────────────────────────────────────────────────────────────

/** Digits only — so "+353 (85) 123-4567" and "0851234567" compare fairly. */
export function normalizePhone(phone: string): string {
  return (phone ?? "").replace(/\D/g, "");
}

export function normalizeEmail(email: string): string {
  return (email ?? "").trim().toLowerCase();
}

/**
 * Normalized dedupe key for a row. Email is case-insensitive; phone is reduced
 * to digits. Either may be null when absent. Dedupe policy (see the import
 * action) is "match on email, then phone".
 */
export function dedupeKey(m: { email?: string | null; phone?: string | null }): {
  email: string | null;
  phone: string | null;
} {
  const email = normalizeEmail(m.email ?? "") || null;
  const phone = normalizePhone(m.phone ?? "") || null;
  return { email, phone };
}

// ── date normalization ────────────────────────────────────────────────────────

function isoOrNull(y: number, mo: number, d: number): string | null {
  if (!Number.isFinite(y) || y < 1900 || y > 2200) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/**
 * Best-effort parse of the many date shapes competitor exports emit into
 * `YYYY-MM-DD`, or null when it can't be understood. Ambiguous numeric dates
 * (e.g. 05/06/2024) default to DD/MM/YYYY (UK/IE convention — this is an Irish
 * product), unless a component > 12 forces the interpretation.
 */
export function normalizeDate(raw: string): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;

  // ISO / YYYY-MM-DD (optionally with a time component).
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return isoOrNull(+m[1], +m[2], +m[3]);

  // D/M/Y, M/D/Y, D-M-Y, D.M.Y (2- or 4-digit year).
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    let y = +m[3];
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    let day: number;
    let month: number;
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    } else if (b > 12 && a <= 12) {
      month = a;
      day = b;
    } else {
      day = a; // ambiguous → DD/MM
      month = b;
    }
    return isoOrNull(y, month, day);
  }

  // Textual months, e.g. "5 Jan 2024" / "January 5, 2024".
  const t = Date.parse(s);
  if (!Number.isNaN(t)) {
    const d = new Date(t);
    return isoOrNull(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  return null;
}
