import { createHash } from "node:crypto";

/**
 * Meta Conversions API: the pure parts (normalising, hashing, building an
 * event, retry timing). The queue and the sending are lib/facebook/capi.ts.
 *
 * Meta requires personal data (email, phone, name, town, country, our own
 * ids) to be normalised then SHA-256 hashed before it leaves us; IP address,
 * browser, and Meta's own _fbp/_fbc cookie values are sent as they are.
 * https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
 */

/** Set in the visitor's browser by SiteTracking when they accept advertising cookies. */
export { ADS_CONSENT_COOKIE } from "./consentCookie";

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

export function normEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/**
 * Digits with the country code and no leading zeros or plus. A number written
 * the Irish way (083 000 0000) is given +353, since every business on the
 * platform is in Ireland; one already international (+44..., 0044...) keeps
 * its own code.
 */
export function normPhone(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/[^\d+]/g, "");
  if (!d) return null;
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = `353${d.slice(1)}`;
  d = d.replace(/\D/g, "");
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export function normName(raw: string | null | undefined): string | null {
  const n = (raw ?? "").trim().toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}' -]/gu, "").trim();
  return n || null;
}

export interface AdContext {
  /** The visitor accepted advertising cookies on this site. */
  consent: boolean;
  fbp: string | null;
  fbc: string | null;
  ip: string | null;
  userAgent: string | null;
  /** The page the event happened on. */
  url: string | null;
}

export interface Person {
  email?: string | null;
  phone?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  /** Our own id for them (e.g. "lead-12"), hashed. */
  externalId?: string | null;
}

/** Meta's user_data: personal fields hashed, browser fields as they are. Empty fields left out. */
export function userData(person: Person, ctx: Partial<AdContext> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const em = normEmail(person.email);
  const ph = normPhone(person.phone);
  const fn = normName(person.firstName);
  const ln = normName(person.lastName);
  if (em) out.em = [sha256(em)];
  if (ph) out.ph = [sha256(ph)];
  if (fn) out.fn = [sha256(fn)];
  if (ln) out.ln = [sha256(ln)];
  if (person.externalId) out.external_id = [sha256(person.externalId)];
  out.country = [sha256("ie")];
  if (ctx?.ip) out.client_ip_address = ctx.ip;
  if (ctx?.userAgent) out.client_user_agent = ctx.userAgent;
  if (ctx?.fbp) out.fbp = ctx.fbp;
  if (ctx?.fbc) out.fbc = ctx.fbc;
  return out;
}

export interface CapiEvent {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: "website" | "system_generated";
  event_source_url?: string;
  user_data: Record<string, unknown>;
  custom_data?: Record<string, unknown>;
}

/** A website event (Lead, Purchase) from a visitor who accepted advertising cookies. */
export function websiteEvent(opts: {
  name: "Lead" | "Purchase" | "ViewContent" | "InitiateCheckout";
  eventId: string;
  person: Person;
  ctx: AdContext;
  custom?: Record<string, unknown>;
  at?: number;
}): CapiEvent {
  return {
    event_name: opts.name,
    event_time: Math.floor((opts.at ?? Date.now()) / 1000),
    event_id: opts.eventId,
    action_source: "website",
    ...(opts.ctx.url ? { event_source_url: opts.ctx.url } : {}),
    user_data: userData(opts.person, opts.ctx),
    ...(opts.custom ? { custom_data: opts.custom } : {}),
  };
}

/**
 * A lead-ads lead moving on in the pipeline ("conversion leads"): Meta learns
 * which of its leads booked or bought, so lead ads find more people like
 * them. Identified by Meta's own lead id, plus our own lead id hashed
 * (external_id) when known.
 */
export function crmEvent(opts: { stageName: string; leadgenId: string; at?: number; externalId?: string | null }): CapiEvent | null {
  if (!isMetaLeadId(opts.leadgenId)) return null;
  const asNum = Number(opts.leadgenId);
  const leadIdVal = Number.isSafeInteger(asNum) ? asNum : opts.leadgenId;
  return {
    event_name: opts.stageName.slice(0, 50),
    event_time: Math.floor((opts.at ?? Date.now()) / 1000),
    event_id: `crm-${opts.leadgenId}-${crmStageSlug(opts.stageName)}`,
    action_source: "system_generated",
    user_data: { lead_id: leadIdVal, ...(opts.externalId ? { external_id: [sha256(opts.externalId)] } : {}) },
    custom_data: { event_source: "crm", lead_event_source: "AdonisAgent" },
  };
}

/** Meta's own lead id (a lead-ads leadgen id): digits only. */
export const isMetaLeadId = (v: string | null | undefined): v is string => Boolean(v && /^\d{5,20}$/.test(v));

/** The stage part of a conversion-lead event's id and queue key: one event per lead and stage. */
export const crmStageSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Pipeline roles with a fixed event name. Every other column sends its own name (crmStageEventName). */
export const CRM_STAGE_EVENTS: Record<string, string> = {
  booked: "Booked",
  attended: "Attended",
  won: "Converted",
  repeat: "Repeat customer",
};

/**
 * The conversion-lead event name for a pipeline column: the fixed name for a
 * booked, attended, won or repeat column, else the column's own name as
 * staff see it on the board (letters, digits, spaces, hyphens and
 * underscores, at most 50 characters). Null when nothing usable is left.
 * Meta matches these names to the lead stages set up in Events Manager.
 */
export function crmStageEventName(stage: { role?: string | null; name?: string | null }): string | null {
  const fixed = stage.role ? CRM_STAGE_EVENTS[stage.role] : undefined;
  if (fixed) return fixed;
  const name = (stage.name ?? "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} _-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 50)
    .trim();
  return name && crmStageSlug(name) ? name : null;
}

/** Meta takes conversion events up to 7 days old. A stage reached earlier (an import's backdated move) is not sent. */
export const CRM_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Our own stable id for a person, sent hashed as external_id: the lead's id
 * or the client's, prefixed with the business so lead 12 of one business is
 * never lead 12 of another to Meta.
 */
export function externalIdFor(tenantId: number, kind: "lead" | "client", id: number): string {
  return `${tenantId}-${kind}-${id}`;
}

/**
 * Meta's click id (fbc) built from an fbclid in the page address, for when
 * the _fbc cookie is not there yet (the Pixel sets it, and it loads only
 * after consent). Format fb.1.<ms>.<fbclid>. Callers use it only for a
 * visitor who accepted advertising cookies.
 */
export function fbcFromUrl(url: string | null | undefined, now = Date.now()): string | null {
  if (!url) return null;
  let id: string | null;
  try {
    id = new URL(url).searchParams.get("fbclid");
  } catch {
    return null;
  }
  return id && /^[\w-]{10,500}$/.test(id) ? `fb.1.${now}.${id}` : null;
}

/**
 * Meta's Pixel stats (GET /<pixel>/stats?aggregation=event) as a count per
 * event name. The answer is a list of time buckets, each holding
 * { value: <event name>, count } rows.
 */
export function statsCountsByEvent(json: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const buckets = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(buckets)) return out;
  for (const b of buckets) {
    const rows = (b as { data?: unknown } | null)?.data;
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      const name = (r as { value?: unknown } | null)?.value;
      const count = Number((r as { count?: unknown } | null)?.count);
      if (typeof name === "string" && Number.isFinite(count)) out[name] = (out[name] ?? 0) + count;
    }
  }
  return out;
}

/** Event names we sent that Meta counted none of. */
export function missingAtMeta(sent: Record<string, number>, counted: Record<string, number>): string[] {
  return Object.keys(sent)
    .filter((n) => sent[n] > 0 && !(counted[n] > 0))
    .sort();
}

/**
 * The running "Meta is not counting" verdict, carried from one daily check
 * to the next: an event sent in the window and counted by Meta leaves it, an
 * event sent and not counted joins it, and an event not sent that day keeps
 * its earlier verdict (a quiet day proves nothing).
 */
export function carryMissing(
  prev: readonly string[],
  sent: Record<string, number>,
  counted: Record<string, number>,
): { missing: string[]; added: string[]; removed: string[] } {
  const now = missingAtMeta(sent, counted);
  const removed = prev.filter((n) => sent[n] > 0 && counted[n] > 0);
  const added = now.filter((n) => !prev.includes(n));
  const missing = [...new Set([...prev.filter((n) => !removed.includes(n)), ...now])].sort();
  return { missing, added: added.sort(), removed: removed.sort() };
}

/** What staff are told about events Meta is not counting. */
export function missingEventsMessage(names: string[]): string {
  const list = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Meta is not counting ${list} events from your site. It may be restricting health-related events.`;
}

/** Retry timing for an event Meta did not take. Meta accepts events up to 7 days old; we stop at a day. */
const STEPS_MIN = [1, 5, 15, 60] as const;
export const CAPI_GIVE_UP_MS = 24 * 60 * 60 * 1000;
export function capiRetryDelayMs(failedAttempts: number): number {
  return STEPS_MIN[Math.max(0, Math.min(failedAttempts - 1, STEPS_MIN.length - 1))] * 60_000;
}

/** Read a cookie from a Cookie header. */
export function cookieValue(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) {
      try {
        return decodeURIComponent(v.join("=")) || null;
      } catch {
        return v.join("=") || null;
      }
    }
  }
  return null;
}

/** Meta's browser cookies look like fb.1.<time>.<value>; anything else is not sent. */
export const isMetaCookie = (v: string | null): v is string => Boolean(v && /^fb\.\d\.\d{10,13}\.[\w-]{1,200}$/.test(v));
