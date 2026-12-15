/**
 * Pure domain helpers for tenant-scoped dynamic custom fields.
 *
 * Deliberately framework-free and DB-free (NO `server-only`, no drizzle) so it
 * can be imported in browser components (import wizard preview, field editor)
 * and tested under plain tsx.
 */

export type CustomFieldSource = "facebook" | "import" | "manual";
export type CustomFieldValueSource = "facebook" | "import" | "manual" | "lead_copy";
export type CustomFieldEntityType = "lead" | "client";

const PLACEHOLDER_VALUES = new Set([
  "type here",
  "if yes, please let us know.",
  "if yes, please let us know",
  "if yes please let us know",
  "if yes please let us know.",
  "enter your answer",
  "enter your answer here",
  "write here",
  "n/a",
  "na",
  "-",
  "—",
  "–",
]);

const SENSITIVE_PATTERNS: RegExp[] = [
  /\bmedical\b/i,
  /\bhealth\b/i,
  /\bcondition(s)?\b/i,
  /\binjur(y|ies)\b/i,
  /\bmedication(s)?\b/i,
  /\bmedicine(s)?\b/i,
  /\ballerg(y|ies)\b/i,
  /\bsurger(y|ies)\b/i,
  /\bpregnan(t|cy)\b/i,
  /\bdoctor\b/i,
  /\bgp\b/i,
  /\billness(es)?\b/i,
  /\bdiagnos(is|es|ed)\b/i,
  /\bcontraindication(s)?\b/i,
  /\bchronic\b/i,
  /\bprescription(s)?\b/i,
  /\bdisability\b/i,
  /\bheart\b/i,
  /\bblood\s*pressure\b/i,
  /\bdiabetes\b/i,
  /\bepilepsy\b/i,
  /\bpacemaker\b/i,
];

/**
 * Normalize any raw header or Facebook field_data slug into a stable snake_case key.
 * E.g. "Any medical issues we should know about? " -> "any_medical_issues_we_should_know_about"
 */
export function normalizeFieldKey(raw: string): string {
  const cleaned = String(raw ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 64).replace(/_+$/, "");
}

/**
 * Turn a raw spreadsheet header or Facebook snake_case slug into a tidy display label.
 * Preserves intentional human casing when spaces are already present.
 */
export function humanizeFieldLabel(raw: string): string {
  const trimmed = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) return "";

  // Already a human label with spaces (e.g. "Pain Scale", "Any medical issues we should know about?")
  if (/\s/.test(trimmed) && !/_/.test(trimmed)) {
    return trimmed;
  }

  // Slug-style (e.g. "pain_scale", "how_did_you_hear_about_us?", "reason-for-treatment")
  const words = trimmed
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Clean a raw answer value and reject known blank/placeholder strings.
 * Returns null if the value should be skipped rather than stored.
 */
export function cleanCustomFieldValue(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  if (!text) return null;

  const lower = text.toLowerCase();
  if (PLACEHOLDER_VALUES.has(lower)) return null;
  return text;
}

/**
 * Heuristic for auto-flagging medical / health fields as `sensitive = true` ("Staff only").
 * Sensitive fields are excluded from Adonis AI tools, Adonis Map, and outbound messages.
 */
export function isLikelySensitiveField(keyOrLabel: string): boolean {
  const s = String(keyOrLabel ?? "").replace(/[_-]+/g, " ");
  return SENSITIVE_PATTERNS.some((re) => re.test(s));
}

/**
 * Precedence rule for updating an existing custom field value:
 * - "manual" always wins (staff explicitly edited it).
 * - "facebook" updates empty or earlier form/import/copied answers, never overwrites "manual".
 * - "import" and "lead_copy" only fill blanks (never overwrite any existing value).
 */
export function shouldOverwriteValue(
  existingSource: CustomFieldValueSource | null,
  incomingSource: CustomFieldValueSource,
): boolean {
  if (!existingSource) return true;
  if (incomingSource === "manual") return true;
  if (incomingSource === "facebook") return existingSource !== "manual";
  return false;
}

/**
 * Extract dynamic form answers from a lead's `raw` / `rawPayload` object
 * (e.g. Meta Lead Ads `fetchLeadAsInput` puts custom `field_data` questions in `raw.answers`).
 */
export function extractRawPayloadAnswers(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object") return {};
  const rec = obj as Record<string, unknown>;
  const answers = rec.answers ?? rec.customFields ?? rec.custom_fields;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return {};
  return answers as Record<string, unknown>;
}
