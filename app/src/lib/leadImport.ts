/**
 * The lead-list import's field model: which lead field each file column can
 * be matched to, header synonyms for the auto-match, and how one row becomes
 * a lead. The CSV parser and the suggester are the member import's
 * (lib/memberImport.ts), so both imports read a file the same way.
 *
 * Pure: no DB, no server-only, so the wizard runs it in the browser for the
 * preview and the import action runs it again on the server.
 */
import { splitFullName } from "./humanName";
import { EMAIL_RE, normalizeDate, suggestColumns } from "./memberImport";
import { isBlankValue, personPhoneKey } from "./people/samePersonModel";
import { normalizePhone } from "./whatsapp/phone";

export type LeadField =
  | "firstName"
  | "lastName"
  | "fullName"
  | "email"
  | "phone"
  | "campaign"
  | "source"
  | "therapyInterest"
  | "notes"
  | "dateAdded";

/** In the order the column dropdowns list them. */
export const LEAD_FIELDS: LeadField[] = [
  "firstName",
  "lastName",
  "fullName",
  "email",
  "phone",
  "campaign",
  "source",
  "therapyInterest",
  "notes",
  "dateAdded",
];

export const LEAD_FIELD_LABELS: Record<LeadField, string> = {
  firstName: "First name",
  lastName: "Last name",
  fullName: "Full name",
  email: "Email",
  phone: "Phone",
  campaign: "Campaign",
  source: "Source",
  therapyInterest: "Therapy interest",
  notes: "Notes",
  dateAdded: "Date added",
};

/** Which file column feeds each field. A field takes one column; a column feeds one field. */
export type LeadColumnMapping = Partial<Record<LeadField, number>>;

/** Header names from lead exports (GoHighLevel, Facebook lead forms, Mailchimp, spreadsheets), matched normalized. */
const LEAD_SYNONYMS: Record<LeadField, readonly string[]> = {
  firstName: ["first name", "firstname", "first", "given name", "fname", "forename", "contact first name", "lead first name"],
  lastName: ["last name", "lastname", "last", "surname", "family name", "lname", "contact last name", "lead last name"],
  fullName: ["full name", "fullname", "name", "contact name", "lead name", "client name", "customer name", "your name"],
  email: ["email", "email address", "e-mail", "e-mail address", "contact email", "primary email", "your email"],
  phone: ["phone", "phone number", "mobile", "mobile number", "mobile phone", "cell", "cell phone", "telephone", "tel", "contact number", "whatsapp", "primary phone"],
  campaign: ["campaign", "campaign name", "ad name", "ad set name", "adset name", "ad set", "form name", "utm campaign"],
  source: ["source", "lead source", "contact source", "channel", "utm source", "platform"],
  therapyInterest: ["therapy interest", "interest", "interested in", "treatment", "therapy", "service", "service interest"],
  notes: ["notes", "note", "comments", "comment", "message", "remarks"],
  dateAdded: ["date added", "created", "created at", "created date", "date created", "created time", "date", "submitted", "submitted at", "signup date"],
};

/** Order for the auto-match: specific fields before the generic ones ("Full name" and "Date" last). */
const SUGGEST_ORDER: LeadField[] = ["firstName", "lastName", "email", "phone", "campaign", "source", "therapyInterest", "notes", "dateAdded", "fullName"];

/** Generic words that only match a header exactly ("Name", never "Campaign name"). */
const EXACT_ONLY = ["name", "date", "first", "last", "interest", "message", "platform", "channel"];

export function suggestLeadMapping(headers: string[]): LeadColumnMapping {
  return suggestColumns(headers, SUGGEST_ORDER, LEAD_SYNONYMS, { exactOnly: EXACT_ONLY });
}

/** The field a column is matched to, or null (Skip). */
export function fieldForColumn(mapping: LeadColumnMapping, col: number): LeadField | null {
  for (const f of LEAD_FIELDS) if (mapping[f] === col) return f;
  return null;
}

/** Match column `col` to `field` (null = Skip). A field taken from another column leaves that column skipped. */
export function setColumnField(mapping: LeadColumnMapping, col: number, field: LeadField | null): LeadColumnMapping {
  const next: LeadColumnMapping = {};
  for (const f of LEAD_FIELDS) {
    const c = mapping[f];
    if (c === undefined || c === col || f === field) continue;
    next[f] = c;
  }
  if (field) next[field] = col;
  return next;
}

/** One file row as a lead. A full name is split when no first or last name column has a value. */
export interface LeadRow {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  campaign: string;
  source: string;
  therapyInterest: string;
  notes: string;
  dateAdded: string;
}

export function mapLeadRow(row: string[], mapping: LeadColumnMapping): LeadRow {
  const at = (f: LeadField) => {
    const i = mapping[f];
    return i === undefined ? "" : (row[i] ?? "").trim();
  };
  let firstName = at("firstName");
  let lastName = at("lastName");
  if (!firstName && !lastName) {
    const split = splitFullName(at("fullName"));
    firstName = split.firstName ?? "";
    lastName = split.lastName ?? "";
  }
  // "n/a" or "-" in a phone or email column says there is none.
  const email = isBlankValue(at("email")) ? "" : at("email");
  const phone = isBlankValue(at("phone")) ? "" : at("phone");
  return {
    firstName,
    lastName,
    email,
    phone,
    campaign: at("campaign"),
    source: at("source"),
    therapyInterest: at("therapyInterest"),
    notes: at("notes"),
    dateAdded: at("dateAdded"),
  };
}

/** A phone the app can use: digits (and the usual separators), 7 to 15 digits, not one digit repeated. */
export function isUsablePhone(raw: string): boolean {
  if (/[a-z]/i.test(raw)) return false;
  const digits = normalizePhone(raw);
  return digits.length <= 15 && personPhoneKey(raw) !== "";
}

export interface LeadRowCheck {
  ok: boolean;
  /** Why the row is skipped (shown in the preview). */
  errors: string[];
}

/** A row imports when it has a valid email or phone, and neither is malformed. */
export function validateLeadRow(r: LeadRow): LeadRowCheck {
  const errors: string[] = [];
  if (!r.email && !r.phone) errors.push("No email or phone");
  if (r.email && !EMAIL_RE.test(r.email)) errors.push("Invalid email");
  if (r.phone && !isUsablePhone(r.phone)) errors.push("Invalid phone");
  return { ok: errors.length === 0, errors };
}

/** The row's Date added as YYYY-MM-DD, or null when blank or not a date. */
export function leadRowDate(r: LeadRow): string | null {
  return r.dateAdded ? normalizeDate(r.dateAdded) : null;
}
