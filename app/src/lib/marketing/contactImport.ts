/**
 * Email marketing — pure CSV helpers for the contacts-import wizard.
 * Shares the RFC-4180 CSV parser, column auto-matcher, and email helpers from
 * `lib/memberImport.ts` (both are pure, browser-safe modules).
 */
import {
  EMAIL_RE,
  normalizeEmail,
  parseCsv,
  suggestColumns,
  type ParsedCsv,
} from "@/lib/memberImport";

export { normalizeEmail, parseCsv, type ParsedCsv };

// ── field model ───────────────────────────────────────────────────────────────

/** The contact fields a CSV column can be mapped onto. Email is the only
 *  required field — a contacts row with no email can't be emailed. */
export type ContactField = "email" | "name" | "phone" | "tags";

export const CONTACT_FIELDS: ContactField[] = ["email", "name", "phone", "tags"];

export const CONTACT_FIELD_LABELS: Record<ContactField, string> = {
  email: "Email",
  name: "Name",
  phone: "Phone",
  tags: "Tags",
};

/** A single CSV row projected onto the contact field model. `tags` is the
 *  RAW cell text (e.g. "vip, lead") — see `parseTags` to split it. */
export interface MappedContactRow {
  email: string;
  name: string;
  phone: string;
  tags: string;
}

export type ContactColumnMapping = Partial<Record<ContactField, number>>;

// ── mapping auto-suggestion (competitor header names) ─────────────────────────

/**
 * Header synonyms for common CRM/ESP exports (Mailchimp, GoHighLevel, HubSpot,
 * plus the CSV shapes memberImport.ts already recognises). `name` deliberately
 * excludes "first name"/"firstname" and marks bare "name" exact-only so split
 * First Name / Last Name columns aren't partially captured.
 */
const SYNONYMS: Record<ContactField, string[]> = {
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
  name: [
    "name",
    "full name",
    "fullname",
    "contact name",
    "customer name",
    "lead name",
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
  tags: [
    "tags",
    "tag",
    "labels",
    "label",
    "segment",
    "segments",
    "lists",
    "list",
    "category",
    "categories",
  ],
};

/** Best-effort auto-map of CSV columns onto contact fields. */
export function suggestMapping(headers: string[]): ContactColumnMapping {
  return suggestColumns(headers, CONTACT_FIELDS, SYNONYMS, { exactOnly: ["name"] });
}

// ── row projection + validation ───────────────────────────────────────────────

/** Project a raw CSV row onto the contact field model using a column mapping. */
export function mapRow(row: string[], mapping: ContactColumnMapping): MappedContactRow {
  const at = (field: ContactField) => {
    const i = mapping[field];
    return i === undefined ? "" : (row[i] ?? "").trim();
  };
  return {
    email: at("email"),
    name: at("name"),
    phone: at("phone"),
    tags: at("tags"),
  };
}

export interface RowValidation {
  /** True when the row can be imported (no blocking errors). */
  ok: boolean;
  /** Blocking problems (row would be skipped). */
  errors: string[];
  /** Non-blocking flags (row imports, but worth surfacing in the preview). */
  warnings: string[];
}

/**
 * Validate a mapped row. Blocking: no email, or a malformed email (a contact
 * that can't be emailed defeats the point of the list). Non-blocking
 * warnings: missing name, missing phone.
 */
export function validateRow(m: MappedContactRow): RowValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!m.email) errors.push("Missing email");
  else if (!EMAIL_RE.test(m.email)) errors.push("Invalid email address");

  if (!m.name) warnings.push("No name");
  if (!m.phone) warnings.push("No phone");

  return { ok: errors.length === 0, errors, warnings };
}

// ── tags ──────────────────────────────────────────────────────────────────────

/**
 * Split a free-text tags cell ("vip, lead; newsletter") into a clean array —
 * comma, semicolon or pipe separated, trimmed, de-duplicated case-insensitively
 * (first-seen casing wins), empties dropped.
 */
export function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (raw ?? "").split(/[,;|]+/)) {
    const t = part.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

// ── dedupe key (email only) ────────────────────────────────────────────────────

/**
 * Normalized dedupe key for a row — email only (contacts have no secondary
 * identifier like members' phone fallback). Null when absent.
 */
export function dedupeKey(m: { email?: string | null }): string | null {
  return normalizeEmail(m.email ?? "") || null;
}
