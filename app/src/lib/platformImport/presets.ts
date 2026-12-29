import {
  EMAIL_RE,
  normalizeDate,
  parseCsv,
  splitFullName,
  type ParsedCsv,
} from "@/lib/memberImport";

export { splitFullName };

export type MigrationPlatformId = "legitfit" | "fresha" | "mindbody" | "glofox" | "cliniko" | "teamup";

export interface MigrationPlatformSpec {
  id: MigrationPlatformId;
  name: string;
  tagline: string;
  entityLabel: string;
  supportsMemberships: boolean;
  howToExport: string[];
  /** Signature headers used to auto-detect an uploaded CSV. */
  signatures: string[];
}

export const MIGRATION_PLATFORMS: readonly MigrationPlatformSpec[] = [
  {
    id: "legitfit",
    name: "LegitFit",
    tagline: "Members, active memberships, class credits, join dates and PAR-Q health notes.",
    entityLabel: "members",
    supportsMemberships: true,
    howToExport: [
      "Open the LegitFit Dashboard and go to Clients -> All Clients (or Active Members).",
      "Click Export CSV in the top right and download the spreadsheet.",
      "Upload the CSV below to match plans, preserve PAR-Q notes, and import members cleanly.",
    ],
    signatures: ["legitfit", "par-q", "credits left", "date joined", "membership plan", "active pass"],
  },
  {
    id: "fresha",
    name: "Fresha",
    tagline: "Clients, mobile numbers, notes, referral sources and medical alerts.",
    entityLabel: "clients",
    supportsMemberships: false,
    howToExport: [
      "In Fresha, open Clients -> Client list from the left menu.",
      "Click Options (top right) -> Export -> CSV to download your client database.",
      "Upload the CSV below to move your clients, contact details, and notes with zero commission lock-in.",
    ],
    signatures: ["fresha", "accepts marketing", "accepts sms marketing", "referral source", "added", "block reason"],
  },
  {
    id: "mindbody",
    name: "Mindbody",
    tagline: "Client Directory and active pricing options or memberships.",
    entityLabel: "clients",
    supportsMemberships: true,
    howToExport: [
      "Open Reports -> Clients -> Mailing Lists or Client Directory in Mindbody.",
      "Include Active and Inactive clients, then click Export to Excel / CSV.",
      "Upload the exported CSV below to preview every client and active membership.",
    ],
    signatures: ["client id", "yellow alert", "red alert", "pricing option", "mindbody", "home studio"],
  },
  {
    id: "glofox",
    name: "Glofox",
    tagline: "Members list, active memberships, credits and join dates.",
    entityLabel: "members",
    supportsMemberships: true,
    howToExport: [
      "In the Glofox Dashboard, open Manage -> Members.",
      "Click Export CSV in the top right (all statuses or Active members).",
      "Upload the CSV below to match plans and import members in one step.",
    ],
    signatures: ["credits remaining", "membership name", "glofox", "branch name", "member status"],
  },
  {
    id: "cliniko",
    name: "Cliniko",
    tagline: "Patients, contact details, medical alerts and clinical notes.",
    entityLabel: "patients",
    supportsMemberships: false,
    howToExport: [
      "In Cliniko, go to Settings -> Data & Documents -> Data Exports.",
      "Export Patients as CSV and download the file.",
      "Upload below — medical alerts are preserved inside staff-only medical notes.",
    ],
    signatures: ["medical alerts", "patient notes", "medicare number", "concession type", "referring doctor"],
  },
  {
    id: "teamup",
    name: "TeamUp",
    tagline: "Customers, active memberships, statuses and join dates.",
    entityLabel: "customers",
    supportsMemberships: true,
    howToExport: [
      "In TeamUp, go to Customers -> Customer List (or Reporting -> Memberships).",
      "Click Export -> Download CSV.",
      "Upload below to map customer names, phone numbers and active memberships.",
    ],
    signatures: ["customer name", "customer id", "membership status", "teamup", "waiver signed"],
  },
] as const;

export function getMigrationPlatform(id: string): MigrationPlatformSpec | null {
  return MIGRATION_PLATFORMS.find((p) => p.id === id) ?? null;
}

const norm = (s: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Detect the most likely source platform from CSV header names, or null if ambiguous. */
export function detectMigrationPlatform(headers: string[]): MigrationPlatformId | null {
  const normalized = new Set(headers.map((h) => h.trim().toLowerCase()));
  let best: MigrationPlatformId | null = null;
  let bestScore = 0;

  for (const spec of MIGRATION_PLATFORMS) {
    let score = 0;
    for (const sig of spec.signatures) {
      for (const h of normalized) {
        if (h === sig || h.includes(sig)) {
          score += h === sig ? 2 : 1;
          break;
        }
      }
    }
    if (score > bestScore) {
      best = spec.id;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}

interface FieldRule {
  firstName: string[];
  lastName: string[];
  fullName: string[];
  email: string[];
  mobilePhone: string[];
  fallbackPhone: string[];
  joinDate: string[];
  membershipPlan: string[];
  membershipStatus: string[];
  medicalAlerts: string[];
  notes: string[];
}

const PLATFORM_RULES: Record<MigrationPlatformId, FieldRule> = {
  legitfit: {
    firstName: ["first name", "firstname", "member first name", "client first name"],
    lastName: ["last name", "lastname", "member last name", "client last name", "surname"],
    fullName: ["name", "full name", "member name", "client name"],
    email: ["email", "email address", "member email", "client email"],
    mobilePhone: ["mobile", "mobile phone", "phone number", "phone"],
    fallbackPhone: ["telephone", "contact number", "home phone"],
    joinDate: ["date joined", "joined date", "join date", "created at", "start date", "member since"],
    membershipPlan: ["membership plan", "membership", "active membership", "active pass", "plan", "package"],
    membershipStatus: ["membership status", "status", "member status", "account status"],
    medicalAlerts: ["par-q", "parq", "medical notes", "health notes", "injuries", "medical alerts"],
    notes: ["notes", "client notes", "member notes", "credits left", "comments"],
  },
  fresha: {
    firstName: ["first name", "firstname", "client first name"],
    lastName: ["last name", "lastname", "surname", "client last name"],
    fullName: ["full name", "client name", "name"],
    email: ["email", "email address"],
    mobilePhone: ["mobile number", "mobile", "mobile phone", "phone", "phone number"],
    fallbackPhone: ["telephone", "telephone number", "other phone", "home phone"],
    joinDate: ["added", "date added", "created at", "created date", "first visit"],
    membershipPlan: ["membership", "plan", "package"],
    membershipStatus: ["status", "block reason"],
    medicalAlerts: ["alert", "alerts", "medical alerts", "allergies", "health notes", "important info"],
    notes: ["notes", "client notes", "additional info", "referral source", "comments"],
  },
  mindbody: {
    firstName: ["first name", "firstname", "client first name"],
    lastName: ["last name", "lastname", "client last name", "surname"],
    fullName: ["client", "client name", "full name", "name"],
    email: ["email", "email address", "client email"],
    mobilePhone: ["mobile phone", "mobile", "cell phone", "cell"],
    fallbackPhone: ["home phone", "phone", "work phone", "telephone"],
    joinDate: ["creation date", "first appointment date", "join date", "start date", "member since"],
    membershipPlan: ["active membership", "membership", "pricing option", "membership name", "autopay"],
    membershipStatus: ["membership status", "status", "account status"],
    medicalAlerts: ["red alert", "yellow alert", "medical alert", "alerts"],
    notes: ["notes", "client notes", "comments"],
  },
  glofox: {
    firstName: ["first name", "firstname", "member first name"],
    lastName: ["last name", "lastname", "member last name", "surname"],
    fullName: ["member name", "full name", "name"],
    email: ["email", "email address", "member email"],
    mobilePhone: ["mobile", "mobile phone", "phone", "phone number"],
    fallbackPhone: ["telephone", "contact number", "home phone"],
    joinDate: ["joined date", "join date", "start date", "created date", "created at", "member since"],
    membershipPlan: ["membership name", "membership", "plan", "membership plan", "package"],
    membershipStatus: ["membership status", "member status", "status"],
    medicalAlerts: ["medical notes", "health notes", "alerts"],
    notes: ["notes", "comments", "credits remaining"],
  },
  cliniko: {
    firstName: ["first name", "firstname", "given name", "patient first name"],
    lastName: ["last name", "lastname", "surname", "family name", "patient last name"],
    fullName: ["patient name", "full name", "name"],
    email: ["email", "email address", "patient email"],
    mobilePhone: ["mobile", "mobile phone", "mobile number"],
    fallbackPhone: ["phone", "home phone", "work phone", "telephone", "other phone"],
    joinDate: ["created at", "date created", "first appointment", "created", "join date"],
    membershipPlan: ["membership", "plan", "package"],
    membershipStatus: ["status"],
    medicalAlerts: ["medical alerts", "medical alert", "allergies", "clinical alerts"],
    notes: ["patient notes", "notes", "extra information", "comments"],
  },
  teamup: {
    firstName: ["first name", "firstname", "customer first name"],
    lastName: ["last name", "lastname", "customer last name", "surname"],
    fullName: ["customer name", "full name", "member name", "name"],
    email: ["email", "email address", "customer email"],
    mobilePhone: ["mobile", "mobile phone", "phone", "phone number"],
    fallbackPhone: ["telephone", "home phone", "contact number"],
    joinDate: ["joined", "join date", "created", "created at", "start date", "membership start"],
    membershipPlan: ["membership", "active membership", "membership name", "plan", "pack"],
    membershipStatus: ["membership status", "status", "customer status"],
    medicalAlerts: ["medical notes", "health notes", "alerts"],
    notes: ["notes", "customer notes", "comments"],
  },
};

const INACTIVE_STATUS_RE = /\b(cancel+ed|expired|terminated|inactive|declined|suspended|ended|archived|deleted|former)\b/i;

function findCol(headers: string[], synonyms: string[]): number | undefined {
  const normHeaders = headers.map(norm);
  const syns = synonyms.map(norm);
  for (const s of syns) {
    const exact = normHeaders.findIndex((h) => h === s);
    if (exact >= 0) return exact;
  }
  for (const s of syns) {
    if (s.length < 4) continue;
    const partial = normHeaders.findIndex((h) => h.includes(s));
    if (partial >= 0) return partial;
  }
  return undefined;
}

export interface PlatformImportRow {
  rowNumber: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  joinDateIso: string | null;
  membershipPlan: string | null;
  membershipActive: boolean;
  medicalNotes: string | null;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface PlatformImportPreview {
  platform: MigrationPlatformId;
  detectedPlatform: MigrationPlatformId | null;
  headers: string[];
  rows: PlatformImportRow[];
  totals: {
    total: number;
    valid: number;
    invalid: number;
    withActiveMembership: number;
    withMedicalNotes: number;
  };
  distinctPlans: Array<{ name: string; activeCount: number }>;
}

/**
 * Parse and normalize a Mindbody, Glofox, Cliniko, or TeamUp CSV export into
 * clean AdonisAgent client + membership records. Pure and deterministic.
 */
export function parsePlatformCsv(
  platform: MigrationPlatformId,
  csvText: string,
): PlatformImportPreview {
  const parsed: ParsedCsv = parseCsv(csvText);
  const { headers, rows: rawRows } = parsed;
  const rules = PLATFORM_RULES[platform];
  const detectedPlatform = detectMigrationPlatform(headers);

  const col = {
    firstName: findCol(headers, rules.firstName),
    lastName: findCol(headers, rules.lastName),
    fullName: findCol(headers, rules.fullName),
    email: findCol(headers, rules.email),
    mobilePhone: findCol(headers, rules.mobilePhone),
    fallbackPhone: findCol(headers, rules.fallbackPhone),
    joinDate: findCol(headers, rules.joinDate),
    membershipPlan: findCol(headers, rules.membershipPlan),
    membershipStatus: findCol(headers, rules.membershipStatus),
    medicalAlerts: findCol(headers, rules.medicalAlerts),
    notes: findCol(headers, rules.notes),
  };

  const cell = (r: string[], idx: number | undefined) => (idx === undefined ? "" : (r[idx] ?? "").trim());
  const planCounts = new Map<string, { display: string; count: number }>();
  const rows: PlatformImportRow[] = [];

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i]!;
    let firstName = cell(raw, col.firstName);
    let lastName = cell(raw, col.lastName);
    if (!firstName && !lastName && col.fullName !== undefined) {
      ({ firstName, lastName } = splitFullName(cell(raw, col.fullName)));
    } else if (firstName && !lastName && firstName.includes(" ") && col.lastName === undefined) {
      ({ firstName, lastName } = splitFullName(firstName));
    }

    const email = cell(raw, col.email);
    const phone = cell(raw, col.mobilePhone) || cell(raw, col.fallbackPhone);
    const rawJoin = cell(raw, col.joinDate);
    const joinDateIso = rawJoin ? normalizeDate(rawJoin) : null;

    const rawPlan = cell(raw, col.membershipPlan);
    const rawStatus = cell(raw, col.membershipStatus);
    const membershipPlan = rawPlan && rawPlan.toLowerCase() !== "none" && rawPlan !== "-" ? rawPlan : null;
    const membershipActive = Boolean(membershipPlan) && !INACTIVE_STATUS_RE.test(rawStatus);

    const alertText = cell(raw, col.medicalAlerts);
    const noteText = cell(raw, col.notes);
    const noteParts: string[] = [];
    if (alertText) noteParts.push(`Alert: ${alertText}`);
    if (noteText && noteText !== alertText) noteParts.push(noteText);
    const medicalNotes = noteParts.length > 0 ? noteParts.join("\n") : null;

    const errors: string[] = [];
    const warnings: string[] = [];
    if (!firstName && !lastName) errors.push("Missing name");
    if (email && !EMAIL_RE.test(email)) errors.push("Invalid email address");
    if (!email && !phone) warnings.push("No email or phone");
    if (rawJoin && !joinDateIso) warnings.push("Unrecognised join date");

    const valid = errors.length === 0;
    if (valid && membershipActive && membershipPlan) {
      const key = membershipPlan.toLowerCase();
      const prev = planCounts.get(key);
      if (prev) prev.count++;
      else planCounts.set(key, { display: membershipPlan, count: 1 });
    }

    rows.push({
      rowNumber: i + 2,
      firstName: firstName || lastName,
      lastName: firstName ? lastName : "",
      email,
      phone,
      joinDateIso,
      membershipPlan,
      membershipActive,
      medicalNotes,
      valid,
      errors,
      warnings,
    });
  }

  const distinctPlans = [...planCounts.values()]
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display))
    .map((p) => ({ name: p.display, activeCount: p.count }));

  return {
    platform,
    detectedPlatform,
    headers,
    rows,
    totals: {
      total: rows.length,
      valid: rows.filter((r) => r.valid).length,
      invalid: rows.filter((r) => !r.valid).length,
      withActiveMembership: rows.filter((r) => r.valid && r.membershipActive).length,
      withMedicalNotes: rows.filter((r) => r.valid && Boolean(r.medicalNotes)).length,
    },
    distinctPlans,
  };
}
