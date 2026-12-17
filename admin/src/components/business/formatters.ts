import { fmtCents } from "@/lib/format";

/** Human-readable venue label — never raw `gaa_club` or lowercase defaults. */
export function venueLabel(venueType: string | null | undefined): string {
  if (venueType === "gaa_club") return "GAA Club";
  if (venueType === "gym") return "Gym";
  if (venueType === "clinic") return "Clinic";
  if (!venueType) return "Venue not set";
  return venueType.charAt(0).toUpperCase() + venueType.slice(1).replace(/_/g, " ");
}

/** Singular/plural member noun matching the main app's venue vocabulary. */
export function venueMemberNoun(venueType: string | null | undefined, count: number): string {
  const plural = count !== 1;
  if (venueType === "gaa_club") return plural ? "players" : "player";
  if (venueType === "clinic") return plural ? "clients" : "client";
  return plural ? "members" : "member";
}

/** Capitalized plural noun for stat cards (Members / Clients / Players). */
export function venueMembersHeading(venueType: string | null | undefined): string {
  if (venueType === "gaa_club") return "Players";
  if (venueType === "clinic") return "Clients";
  return "Members";
}

/** Short human description of what a venue type changes in the tenant app. */
export function venueVocabSummary(venueType: string | null | undefined): string {
  if (venueType === "gaa_club") return "Players, squads, sessions & fixtures";
  if (venueType === "gym") return "Members, classes & memberships";
  if (venueType === "clinic") return "Clients, therapies & appointments";
  return "Members & classes, clients & therapies, or players & fixtures";
}

/** Readable scheduling mode label (matches app/src/lib/settings.ts). */
export function schedulingModeLabel(mode: string | null | undefined): string {
  if (mode === "appointments") return "1-to-1 appointments";
  if (mode === "timetable") return "Group timetable";
  if (!mode) return "Not set";
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

/** Timezone-safe date + time formatter (avoids SSR/client hydration drift). */
export function fmtDateTime(ms: number): string {
  return new Intl.DateTimeFormat("en-IE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Dublin",
  }).format(new Date(ms));
}

/** Short day + month label for chart axes in Europe/Dublin. */
export function fmtDayMonth(ms: number): string {
  return new Intl.DateTimeFormat("en-IE", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Dublin",
  }).format(new Date(ms));
}

/**
 * Turn raw JSON detail strings from `billing_events` (e.g. `{"cents":500}`)
 * into concise, readable operator copy. Plain text passes through unchanged.
 */
export function formatEventDetail(detail: string | null | undefined): string | null {
  if (!detail) return null;
  const trimmed = detail.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("{")) return trimmed;

  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return trimmed;

    const parts: string[] = [];
    if (typeof obj.reason === "string" && obj.reason.trim()) parts.push(obj.reason.trim());
    if (typeof obj.invoiceId === "number") parts.push(`Invoice #${obj.invoiceId}`);
    if (typeof obj.grossCents === "number") parts.push(fmtCents(obj.grossCents));
    else if (typeof obj.cents === "number") parts.push(fmtCents(obj.cents));
    else if (typeof obj.capCents === "number") parts.push(`Cap ${fmtCents(obj.capCents)}`);
    else if (typeof obj.priceCents === "number") parts.push(`${fmtCents(obj.priceCents)}/mo`);
    if (typeof obj.planKey === "string") parts.push(`Plan: ${obj.planKey === "gaa_club" ? "GAA Club" : obj.planKey}`);
    if (typeof obj.key === "string" && typeof obj.status === "string") parts.push(`${obj.key}: ${obj.status}`);
    if (typeof obj.months === "number") parts.push(`${obj.months} month${obj.months === 1 ? "" : "s"}`);
    if (typeof obj.newRenewal === "string") parts.push(`Renewal ${obj.newRenewal}`);
    if (typeof obj.last4 === "string") parts.push(`Card •••• ${obj.last4}`);
    if (typeof obj.includedSends === "number") parts.push(`${obj.includedSends.toLocaleString("en-IE")} emails/mo`);
    else if (obj.includedSends === null) parts.push("Reset to platform default");
    if (typeof obj.error === "string" && obj.error.trim()) parts.push(obj.error.trim());

    if (parts.length > 0) return parts.join(" · ");
    return trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * Format structured `AuditEntry.detail` objects (when no explicit reason/error
 * was provided) into concise operator-readable text.
 */
export function formatAuditDetail(detail: unknown): string | null {
  if (detail == null) return null;
  if (typeof detail === "string") return formatEventDetail(detail);
  if (typeof detail !== "object" || Array.isArray(detail)) return null;
  const obj = detail as Record<string, unknown>;
  const parts: string[] = [];

  if (typeof obj.email === "string") parts.push(obj.email);
  if (typeof obj.role === "string") parts.push(obj.role);
  if (typeof obj.key === "string" && typeof obj.on === "boolean") parts.push(`${obj.key}: ${obj.on ? "on" : "off"}`);
  else if (typeof obj.key === "string" && typeof obj.status === "string") parts.push(`${obj.key}: ${obj.status}`);
  else if (typeof obj.key === "string") parts.push(obj.key);
  if (typeof obj.queue === "string") parts.push(`Queue: ${obj.queue}`);
  if (typeof obj.stage === "string") parts.push(`Stage: ${obj.stage}`);
  if (Array.isArray(obj.tags)) parts.push(`Tags: ${obj.tags.join(", ") || "none"}`);
  if (typeof obj.venueType === "string") parts.push(`Venue: ${venueLabel(obj.venueType)}`);
  if (typeof obj.planKey === "string") parts.push(`Plan: ${obj.planKey === "gaa_club" ? "GAA Club" : obj.planKey}`);
  if (typeof obj.cents === "number") parts.push(fmtCents(obj.cents));
  if (typeof obj.capCents === "number") parts.push(`Cap ${fmtCents(obj.capCents)}`);
  if (typeof obj.invoiceId === "number") parts.push(`Invoice #${obj.invoiceId}`);
  if (typeof obj.kind === "string" && typeof obj.personId === "number") parts.push(`${obj.kind} #${obj.personId}`);

  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Shared sentence-case field label style (replaces noisy uppercase eyebrows). */
export const FIELD_LABEL_STYLE = {
  display: "block",
  marginBottom: 6,
  fontSize: 12.5,
  fontWeight: 500,
  color: "var(--text-secondary)",
} as const;

/** Shared subtle stat tile surface for cards across business tabs. */
export const STAT_TILE_STYLE = {
  padding: "13px 15px",
  borderRadius: "var(--radius)",
  background: "var(--surface-2)",
  border: "1px solid var(--hairline)",
  display: "flex",
  flexDirection: "column",
  gap: 5,
  minWidth: 0,
} as const;

export const STAT_LABEL_STYLE = {
  fontSize: 12,
  fontWeight: 500,
  color: "var(--text-tertiary)",
} as const;
