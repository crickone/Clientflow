import "server-only";

import { eq } from "drizzle-orm";

import { controlSqlite } from "@/lib/db/control";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { sites } from "@/lib/db/schema";
import { notify } from "@/lib/notifications/notify";
import { decryptToken, encryptToken } from "@/lib/google/tokenCrypto";
import { clientIp } from "@/lib/rateLimit";
import { isValidPixelId } from "@/lib/cms/trackingIds";
import { SITE_HOST_HEADER } from "@/lib/cms/proxyHost";
import { getGrantToken } from "./grants";
import { cleanEventUrl } from "./eventUrl";
import { graph, isConnectionRefused } from "./graph";
import {
  ADS_CONSENT_COOKIE,
  CAPI_GIVE_UP_MS,
  CRM_MAX_AGE_MS,
  capiRetryDelayMs,
  cookieValue,
  crmEvent,
  crmStageEventName,
  crmStageSlug,
  externalIdFor,
  fbcFromUrl,
  isMetaCookie,
  isMetaLeadId,
  carryMissing,
  missingEventsMessage,
  statsCountsByEvent,
  websiteEvent,
  type AdContext,
  type CapiEvent,
  type Person,
} from "./capiModel";

/**
 * Meta Conversions API: conversions sent from our server, not only the
 * visitor's browser, so ad blockers, iPhone tracking limits and a closed tab
 * stop losing them.
 *
 *  - Lead: a new website enquiry or campaign sign-up.
 *  - Purchase: a paid offer (same event id as the browser's Purchase event,
 *    so Meta counts it once).
 *  - "Conversion leads": a Facebook lead-ads lead moving to booked / attended
 *    / sale / repeat in the pipeline, identified only by Meta's own lead id,
 *    so lead ads learn which leads become customers.
 *
 * CONSENT: website events go only for visitors who accepted advertising
 * cookies on that site (the ADS_CONSENT_COOKIE SiteTracking sets), the same
 * rule the browser Pixel follows. Personal data is hashed before it is even
 * queued (capiModel.userData).
 *
 * Events are queued (control capi_events, once per event_key) and sent by
 * the minute ticker in batches, so a form submit never waits on Meta and an
 * outage is retried rather than lost. The token is the site's own
 * Conversions API token (Settings on the website's Domains screen), falling
 * back to the business's Facebook connection.
 */

/** The visitor's ad context from an incoming request (a form post or checkout start). */
export function adContextFromRequest(req: Request): AdContext {
  return adContextFromHeaders(req.headers, clientIp(req));
}

/**
 * The same from request headers, for a page render (a server component has
 * headers(), not a Request). `pageUrl` overrides the event's page address,
 * which for a form post is the referring page; null means no address at all
 * (not even the referer). The address is cut to origin, path and fbclid
 * (./eventUrl.ts).
 */
export function adContextFromHeaders(headers: Headers, ipFallback?: string | null, pageUrl?: string | null): AdContext {
  const req = { headers };
  const cookies = req.headers.get("cookie");
  const fbp = cookieValue(cookies, "_fbp");
  const fbc = cookieValue(cookies, "_fbc");
  // Behind the Cloudflare Worker (a client's own domain, verified by the
  // middleware before it sets SITE_HOST_HEADER) the visitor's address is
  // Cloudflare's CF-Connecting-IP; otherwise the proxy chain's.
  const proxied = Boolean(req.headers.get(SITE_HOST_HEADER));
  const xff = req.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean);
  const ip = (proxied && req.headers.get("cf-connecting-ip")?.trim()) || ipFallback || xff?.[xff.length - 1] || null;
  const consent = cookieValue(cookies, ADS_CONSENT_COOKIE) === "1";
  const fullUrl = cleanEventUrl(pageUrl !== undefined ? pageUrl : req.headers.get("referer"));
  return {
    consent,
    fbp: isMetaCookie(fbp) ? fbp : null,
    // No _fbc cookie yet (the Pixel writes it, and it loads only after
    // consent): the ad click's fbclid from the page address, for a
    // consented visitor only.
    fbc: isMetaCookie(fbc) ? fbc : consent ? fbcFromUrl(fullUrl) : null,
    ip: ip && ip !== "unknown" ? ip.slice(0, 64) : null,
    userAgent: req.headers.get("user-agent")?.slice(0, 400) ?? null,
    url: fullUrl,
  };
}

interface PixelTarget {
  siteId: number;
  pixelId: string;
}

/** The Pixel events for this business go to: the named site's, else its live site with one. */
export function pixelFor(tenantId: number, siteId?: number | null): PixelTarget | null {
  try {
    const rows = getTenantDbById(tenantId)
      .select({ id: sites.id, pixel: sites.metaPixelId, status: sites.status })
      .from(sites)
      .all()
      .filter((r) => r.pixel && isValidPixelId(r.pixel.trim()));
    const pick = (siteId ? rows.find((r) => r.id === siteId) : undefined) ?? rows.find((r) => r.status === "live") ?? rows[0];
    return pick ? { siteId: pick.id, pixelId: pick.pixel!.trim() } : null;
  } catch {
    return null;
  }
}

/**
 * Send what is queued in a few seconds rather than on the next minute's
 * ticker pass: a lead's event reaches Meta while the visitor is still on the
 * thank-you message. Fire and forget; the ticker remains the backstop.
 */
let soon: ReturnType<typeof setTimeout> | null = null;
function sendSoon(): void {
  if (soon) return;
  soon = setTimeout(() => {
    soon = null;
    processDueCapiEvents().catch((err) => console.error("[capi] immediate send failed; the ticker retries:", err));
  }, 2000);
  soon.unref?.();
}

function enqueue(tenantId: number, target: PixelTarget, key: string, event: CapiEvent): boolean {
  const now = Date.now();
  const added = (
    controlSqlite
      .prepare(
        `INSERT INTO capi_events (tenant_id, site_id, pixel_id, event_key, event_name, payload, next_attempt_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_key) DO NOTHING`,
      )
      .run(tenantId, target.siteId, target.pixelId, key, event.event_name, JSON.stringify(event), now, now).changes > 0
  );
  if (added) {
    console.log(`[capi] tenant ${tenantId} Pixel ${target.pixelId}: ${event.event_name} queued`);
    sendSoon();
  }
  return added;
}

/** Never throws: a conversion that cannot be queued must not break the form that caused it. */
function safely(label: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error(`[capi] ${label} not queued:`, err);
  }
}

/**
 * The Lead event's id: `lead-<tenant>-<lead>` for a new lead, and for the same
 * person enquiring again `lead-<tenant>-<lead>-<day>` (YYYYMMDD), so Meta does
 * not drop it as a copy of the lead's first event, while a double submit the
 * same day is still one event. No browser Pixel Lead event shares these ids:
 * the Lead event is sent from the server only.
 */
export function websiteLeadEventId(tenantId: number, leadId: number, reenquiryAt?: number | null): string {
  const base = `lead-${tenantId}-${leadId}`;
  return reenquiryAt == null ? base : `${base}-${new Date(reenquiryAt).toISOString().slice(0, 10).replace(/-/g, "")}`;
}

/**
 * A new lead from the website or a campaign page, or the same person
 * enquiring again there (`reenquiryAt`: when, see websiteLeadEventId).
 */
export function queueWebsiteLead(opts: { tenantId: number; siteId?: number | null; leadId: number; person: Person; ctx: AdContext; contentName: string; reenquiryAt?: number | null }): void {
  safely(`lead ${opts.leadId}`, () => {
    // Every skip says why, so "nothing reached Meta" is answerable from the logs.
    if (!opts.ctx.consent) return void console.log(`[capi] tenant ${opts.tenantId} lead ${opts.leadId}: not sent, the visitor had not accepted advertising cookies`);
    const target = pixelFor(opts.tenantId, opts.siteId);
    if (!target) return void console.log(`[capi] tenant ${opts.tenantId} lead ${opts.leadId}: not sent, no Meta Pixel on the website`);
    const eventId = websiteLeadEventId(opts.tenantId, opts.leadId, opts.reenquiryAt);
    enqueue(
      opts.tenantId,
      target,
      eventId,
      websiteEvent({ name: "Lead", eventId, person: { ...opts.person, externalId: externalIdFor(opts.tenantId, "lead", opts.leadId) }, ctx: opts.ctx, custom: { content_name: opts.contentName.slice(0, 100) } }),
    );
  });
}

/**
 * A step before a purchase: an offer seen (ViewContent) or a checkout
 * started (InitiateCheckout). The browser fires the same event with the same
 * id, so Meta counts it once. A small clinic sells too few offers a week for
 * Meta to learn from purchases alone; these give it the earlier signal.
 */
export function queueFunnelEvent(opts: {
  tenantId: number;
  /** The site the event happened on, when known; else the business's live site. */
  siteId?: number | null;
  name: "ViewContent" | "InitiateCheckout";
  eventId: string;
  ctx: AdContext;
  custom: Record<string, unknown>;
  person?: Person;
}): void {
  safely(`${opts.name} ${opts.eventId}`, () => {
    if (!opts.ctx.consent) return;
    const target = pixelFor(opts.tenantId, opts.siteId);
    if (!target) return;
    enqueue(opts.tenantId, target, `${opts.name}-${opts.tenantId}-${opts.eventId}`, websiteEvent({ name: opts.name, eventId: opts.eventId, person: opts.person ?? {}, ctx: opts.ctx, custom: opts.custom }));
  });
}

/** Keep the buyer's ad context from checkout until Stripe says it was paid (consented visitors only). */
export function rememberCheckoutContext(tenantId: number, orderId: number, ctx: AdContext): void {
  safely(`checkout ${orderId} context`, () => {
    if (!ctx.consent) return;
    controlSqlite
      .prepare("INSERT OR REPLACE INTO capi_context (key, tenant_id, data, created_at) VALUES (?, ?, ?, ?)")
      .run(`order-${tenantId}-${orderId}`, tenantId, JSON.stringify(ctx), Date.now());
  });
}

/** A paid offer. Only for a buyer whose checkout carried consent (rememberCheckoutContext). */
export function queuePurchase(opts: { tenantId: number; siteId?: number | null; orderId: number; valueCents: number; currency: string; person: Person; contentName: string }): void {
  safely(`purchase ${opts.orderId}`, () => {
    const key = `order-${opts.tenantId}-${opts.orderId}`;
    const row = controlSqlite.prepare("SELECT data FROM capi_context WHERE key = ?").get(key) as { data: string } | undefined;
    if (!row) return void console.log(`[capi] tenant ${opts.tenantId} order ${opts.orderId}: Purchase not sent, the buyer had not accepted advertising cookies`);
    controlSqlite.prepare("DELETE FROM capi_context WHERE key = ?").run(key);
    const ctx = JSON.parse(row.data) as AdContext;
    const target = pixelFor(opts.tenantId, opts.siteId);
    if (!target || !ctx.consent) return;
    // The browser's PurchaseEvent uses this exact id, so Meta keeps one of the two.
    const eventId = `offer-order-${opts.orderId}`;
    enqueue(
      opts.tenantId,
      target,
      `purchase-${opts.tenantId}-${opts.orderId}`,
      websiteEvent({
        name: "Purchase",
        eventId,
        person: opts.person,
        ctx,
        custom: { value: Math.round(opts.valueCents) / 100, currency: opts.currency.toUpperCase(), content_name: opts.contentName.slice(0, 100) },
      }),
    );
  });
}

/** Keep the voucher buyer's ad context until Stripe confirms payment (consented visitors only). */
export function rememberVoucherCheckoutContext(tenantId: number, orderId: number, ctx: AdContext): void {
  safely(`voucher checkout ${orderId} context`, () => {
    if (!ctx.consent) return;
    controlSqlite
      .prepare("INSERT OR REPLACE INTO capi_context (key, tenant_id, data, created_at) VALUES (?, ?, ?, ?)")
      .run(`voucher-order-${tenantId}-${orderId}`, tenantId, JSON.stringify(ctx), Date.now());
  });
}

/**
 * A paid online gift voucher. Server-side CAPI only: the /vouchers thank-you
 * page deliberately omits third-party scripts so the spendable gift link is
 * never exposed, while the checkout context carries the clean /vouchers URL.
 */
export function queueVoucherPurchase(opts: {
  tenantId: number;
  siteId?: number | null;
  orderId: number;
  valueCents: number;
  currency: string;
  person: Person;
  contentName: string;
}): void {
  safely(`voucher purchase ${opts.orderId}`, () => {
    const key = `voucher-order-${opts.tenantId}-${opts.orderId}`;
    const row = controlSqlite.prepare("SELECT data FROM capi_context WHERE key = ?").get(key) as { data: string } | undefined;
    if (!row) return void console.log(`[capi] tenant ${opts.tenantId} voucher order ${opts.orderId}: Purchase not sent, the buyer had not accepted advertising cookies`);
    controlSqlite.prepare("DELETE FROM capi_context WHERE key = ?").run(key);
    const ctx = JSON.parse(row.data) as AdContext;
    const target = pixelFor(opts.tenantId, opts.siteId);
    if (!target || !ctx.consent) return;
    const eventId = `voucher-order-${opts.orderId}`;
    enqueue(
      opts.tenantId,
      target,
      `voucher-purchase-${opts.tenantId}-${opts.orderId}`,
      websiteEvent({
        name: "Purchase",
        eventId,
        person: opts.person,
        ctx,
        custom: {
          value: Math.round(opts.valueCents) / 100,
          currency: opts.currency.toUpperCase(),
          content_name: opts.contentName.slice(0, 100),
          content_ids: ["gift-voucher"],
          content_type: "product",
          num_items: 1,
        },
      }),
    );
  });
}

/** A pipeline column as a conversion-lead stage: its role (booked, won, ...) when it has one, and its name. */
export interface CrmStage {
  role?: string | null;
  name?: string | null;
}

/**
 * A Facebook lead-ads lead reached a pipeline column ("conversion leads"):
 * the first column it lands in, every column it moves to, and Booked /
 * Converted from a booking or payment linked to it. Sent by Meta's own lead
 * id, once per lead and stage while the queue row is kept (30 days; a stage
 * reached again after that is sent again). `at` is when it was reached;
 * older than 7 days (an import's backdated move) is not sent, since Meta
 * refuses it. Called from one place, lib/pipeline/crmStage.ts.
 */
export function queueCrmStage(tenantId: number, lead: { id?: number | null; source: string | null; sourceLeadId: string | null }, stage: CrmStage, at = Date.now()): void {
  safely(`crm ${stage.role ?? stage.name ?? "stage"}`, () => {
    if (lead.source !== "facebook" || !isMetaLeadId(lead.sourceLeadId)) return;
    const name = crmStageEventName(stage);
    if (!name) return;
    if (Date.now() - at > CRM_MAX_AGE_MS) return void console.log(`[capi] tenant ${tenantId} lead ${lead.id ?? "?"}: ${name} not sent, reached more than 7 days ago`);
    const event = crmEvent({ stageName: name, leadgenId: lead.sourceLeadId, at: Math.min(at, Date.now()), externalId: lead.id ? externalIdFor(tenantId, "lead", lead.id) : null });
    const target = event ? pixelFor(tenantId) : null;
    if (!event || !target) return;
    enqueue(tenantId, target, `crm-${tenantId}-${lead.sourceLeadId}-${crmStageSlug(name)}`, event);
  });
}

// ── Sending ────────────────────────────────────────────────────────────────

/** Seal a token for storage; empty stays empty. */
export function sealCapiToken(token: string): string | null {
  const t = token.trim();
  return t ? encryptToken(t) : null;
}

function tokenFor(tenantId: number, siteId: number | null): { token: string | null; testCode: string | null } {
  let token: string | null = null;
  let testCode: string | null = null;
  if (siteId) {
    try {
      const row = getTenantDbById(tenantId)
        .select({ token: sites.metaCapiToken, test: sites.metaCapiTestCode })
        .from(sites)
        .where(eq(sites.id, siteId))
        .get();
      testCode = row?.test?.trim() || null;
      if (row?.token) token = decryptToken(row.token);
    } catch (err) {
      console.error(`[capi] tenant ${tenantId} site ${siteId} token unreadable:`, err instanceof Error ? err.message : err);
    }
  }
  // No site token: the business's Facebook connection, which reaches a Pixel
  // its business portfolio owns.
  return { token: token ?? getGrantToken(tenantId), testCode };
}

/** Every call to Meta from here gives up after this long. */
const META_FETCH_TIMEOUT_MS = 15_000;

type QueueRow = { id: number; tenant_id: number; site_id: number | null; pixel_id: string; payload: string | null; attempts: number; created_at: number };

function setStatus(tenantId: number, pixelId: string, ok: boolean, error?: string): void {
  const now = Date.now();
  controlSqlite
    .prepare(
      ok
        ? `INSERT INTO capi_status (tenant_id, pixel_id, last_ok_at) VALUES (?, ?, ?)
           ON CONFLICT(tenant_id, pixel_id) DO UPDATE SET last_ok_at = excluded.last_ok_at`
        : `INSERT INTO capi_status (tenant_id, pixel_id, last_error, last_error_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(tenant_id, pixel_id) DO UPDATE SET last_error = excluded.last_error, last_error_at = excluded.last_error_at`,
    )
    .run(...(ok ? [tenantId, pixelId, now] : [tenantId, pixelId, (error ?? "").slice(0, 300), now]));
}

/**
 * Send what is due, in one batch per business and Pixel. Called from the
 * minute ticker. Returns how many events Meta accepted.
 */
export async function processDueCapiEvents(now = Date.now()): Promise<number> {
  controlSqlite.prepare("DELETE FROM capi_events WHERE created_at < ?").run(now - 30 * 24 * 60 * 60 * 1000);
  controlSqlite.prepare("DELETE FROM capi_context WHERE created_at < ?").run(now - 2 * 24 * 60 * 60 * 1000);

  const due = controlSqlite
    .prepare(
      `SELECT id, tenant_id, site_id, pixel_id, payload, attempts, created_at FROM capi_events
        WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT 500`,
    )
    .all(now) as QueueRow[];
  const groups = new Map<string, QueueRow[]>();
  for (const r of due) {
    const k = `${r.tenant_id}:${r.site_id ?? 0}:${r.pixel_id}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  let sent = 0;
  for (const rows of groups.values()) {
    const { tenant_id: tenantId, site_id: siteId, pixel_id: pixelId } = rows[0];
    const events = rows.map((r) => (r.payload ? (JSON.parse(r.payload) as CapiEvent) : null));
    const ok = rows.filter((_, i) => events[i]);
    try {
      const { token, testCode } = tokenFor(tenantId, siteId);
      if (!token) throw new Error("No Conversions API token for this Pixel, and Facebook is not connected.");
      const json = await graph.postJson<{ events_received?: number; messages?: unknown; fbtrace_id?: unknown }>(
        `${encodeURIComponent(pixelId)}/events`,
        token,
        { data: events.filter(Boolean), ...(testCode ? { test_event_code: testCode } : {}) },
        // A hung Meta must not hold the minute ticker: the batch is retried.
        { timeoutMs: META_FETCH_TIMEOUT_MS, fallback: (status) => `Meta refused the events (${status}).` },
      );
      // Meta's answer for the batch, kept on each row: how many it says it
      // received (beside how many we sent), its messages and the trace id
      // Meta support asks for. A success that received fewer is visible.
      const received = typeof json.events_received === "number" ? json.events_received : null;
      const messages = Array.isArray(json.messages) && json.messages.length ? JSON.stringify(json.messages).slice(0, 1000) : null;
      const trace = typeof json.fbtrace_id === "string" ? json.fbtrace_id.slice(0, 100) : null;
      const mark = controlSqlite.prepare(
        "UPDATE capi_events SET status = 'sent', sent_at = ?, payload = NULL, attempts = attempts + 1, last_error = NULL, batch_size = ?, meta_received = ?, meta_messages = ?, meta_trace_id = ? WHERE id = ?",
      );
      for (const r of ok) mark.run(Date.now(), ok.length, received, messages, trace, r.id);
      sent += ok.length;
      setStatus(tenantId, pixelId, true);
      // One line per batch so a send can be confirmed from the logs (names only, never personal data).
      console.log(
        `[capi] tenant ${tenantId} Pixel ${pixelId}: ${ok.length} event(s) sent, Meta received ${received ?? "?"} (${[...new Set(ok.map((r) => (JSON.parse(r.payload ?? "{}") as { event_name?: string }).event_name))].join(", ")})${testCode ? " as test events" : ""}${trace ? ` trace ${trace}` : ""}${messages ? ` messages ${messages}` : ""}`,
      );
    } catch (err) {
      const reason = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      const hint = isConnectionRefused(err) ? `${reason} Add a Conversions API token for this Pixel on the website's Domains screen.` : reason;
      const fail = controlSqlite.prepare("UPDATE capi_events SET attempts = ?, last_error = ?, next_attempt_at = ?, status = ? WHERE id = ?");
      for (const r of rows) {
        const attempts = r.attempts + 1;
        const expired = now - r.created_at >= CAPI_GIVE_UP_MS;
        fail.run(attempts, hint, now + capiRetryDelayMs(attempts), expired ? "failed" : "pending", r.id);
      }
      setStatus(tenantId, pixelId, false, hint);
      console.error(`[capi] tenant ${tenantId} Pixel ${pixelId}: ${rows.length} event(s) not sent: ${reason}`);
    }
  }
  return sent;
}

export interface CapiStatus {
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  sentLast7Days: number;
  waiting: number;
  /** Events given up on (refused past the retry window) in the last 7 days. */
  failed: number;
  /** The last daily comparison with Meta's own counts (checkMetaCounts), if one ran. */
  metaCheck: { at: number; missing: string[]; message: string | null; error: string | null } | null;
}

/** What Settings shows next to the token: is Meta taking our events? */
export function capiStatus(tenantId: number, pixelId: string | null): CapiStatus | null {
  if (!pixelId) return null;
  const s = controlSqlite
    .prepare("SELECT last_ok_at, last_error, last_error_at, meta_check_at, meta_missing, meta_check_error FROM capi_status WHERE tenant_id = ? AND pixel_id = ?")
    .get(tenantId, pixelId) as
    | { last_ok_at: number | null; last_error: string | null; last_error_at: number | null; meta_check_at: number | null; meta_missing: string | null; meta_check_error: string | null }
    | undefined;
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const counts = controlSqlite
    .prepare(
      `SELECT SUM(CASE WHEN status = 'sent' AND sent_at > ? THEN 1 ELSE 0 END) AS sent, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS waiting,
              SUM(CASE WHEN status = 'failed' AND created_at > ? THEN 1 ELSE 0 END) AS failed
         FROM capi_events WHERE tenant_id = ? AND pixel_id = ?`,
    )
    .get(weekAgo, weekAgo, tenantId, pixelId) as { sent: number | null; waiting: number | null; failed: number | null };
  return {
    lastOkAt: s?.last_ok_at ?? null,
    lastError: s?.last_error ?? null,
    lastErrorAt: s?.last_error_at ?? null,
    sentLast7Days: counts.sent ?? 0,
    waiting: counts.waiting ?? 0,
    failed: counts.failed ?? 0,
    metaCheck: s?.meta_check_at
      ? (() => {
          const missing = (s.meta_missing ?? "").split(",").filter(Boolean);
          return { at: s.meta_check_at, missing, message: missing.length ? missingEventsMessage(missing) : null, error: s.meta_check_error ?? null };
        })()
      : null,
  };
}

// ── The daily check against Meta's own counts ──────────────────────────────

/** How often each Pixel is compared with Meta's counts, and the window compared. */
export const META_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** Meta's stats lag a little: the window ends an hour ago. */
const META_CHECK_LAG_MS = 60 * 60 * 1000;

/** Website events we sent per name in [from, to). Conversion-lead (CRM) events are left out: they are not Pixel events. */
function sentCountsByEvent(tenantId: number, pixelId: string, from: number, to: number): Record<string, number> {
  const rows = controlSqlite
    .prepare(
      `SELECT event_name AS name, COUNT(*) AS n FROM capi_events
        WHERE tenant_id = ? AND pixel_id = ? AND status = 'sent' AND sent_at >= ? AND sent_at < ? AND event_key NOT LIKE 'crm-%'
        GROUP BY event_name`,
    )
    .all(tenantId, pixelId, from, to) as Array<{ name: string; n: number }>;
  return Object.fromEntries(rows.map((r) => [r.name, Number(r.n)]));
}

/** The tokens that may read this Pixel's stats: the business's Facebook connection first, then the site's own Conversions API token. */
function statsTokens(tenantId: number, pixelId: string): string[] {
  const out: string[] = [];
  try {
    const grant = getGrantToken(tenantId);
    if (grant) out.push(grant);
  } catch {
    // no connection
  }
  try {
    const site = getTenantDbById(tenantId)
      .select({ id: sites.id, pixel: sites.metaPixelId })
      .from(sites)
      .all()
      .find((r) => r.pixel?.trim() === pixelId);
    const own = site ? tokenFor(tenantId, site.id).token : null;
    if (own && !out.includes(own)) out.push(own);
  } catch {
    // no site token
  }
  return out;
}

/** Meta's count per event name for the Pixel in [from, to). Read only. Throws with Meta's reason. */
async function metaCountsByEvent(pixelId: string, token: string, from: number, to: number): Promise<Record<string, number>> {
  const buckets = await graph.pages(
    `${encodeURIComponent(pixelId)}/stats`,
    token,
    { aggregation: "event", start_time: String(Math.floor(from / 1000)), end_time: String(Math.floor(to / 1000)) },
    { timeoutMs: META_FETCH_TIMEOUT_MS, maxPages: 10, fallback: (status) => `Meta did not return the Pixel's counts (${status}).` },
  );
  return statsCountsByEvent({ data: buckets });
}

/** Stored on capi_status.meta_check_error while the site sends test events, which Meta's live counts never show. */
export const NOT_COMPARED_TEST_EVENTS = "Not compared: test events are on.";

/** The site using this Pixel has a test event code set (events go to Test events, not the live counts). */
function pixelSendsTestEvents(tenantId: number, pixelId: string): boolean {
  try {
    return getTenantDbById(tenantId)
      .select({ pixel: sites.metaPixelId, test: sites.metaCapiTestCode })
      .from(sites)
      .all()
      .some((r) => r.pixel?.trim() === pixelId && Boolean(r.test?.trim()));
  } catch {
    return false;
  }
}

/**
 * Compare what we sent to one Pixel in the last day with what Meta counted,
 * per event name, and keep a running verdict on capi_status (meta_missing):
 * an event sent and counted leaves it, an event sent and not counted joins
 * it, and an event not sent that day, or a day Meta's counts could not be
 * read, changes nothing. Staff are told once per newly missing event (not
 * again when it flips back and forth). Meta may be dropping it, for example
 * under its health and wellness restrictions; the events are never renamed
 * to get past that. Not compared while the site sends test events.
 */
export async function checkMetaCounts(
  tenantId: number,
  pixelId: string,
  now = Date.now(),
): Promise<{ missing: string[]; added: string[]; removed: string[]; error: string | null }> {
  const to = now - META_CHECK_LAG_MS;
  const from = to - META_CHECK_EVERY_MS;
  const sentCounts = sentCountsByEvent(tenantId, pixelId, from, to);
  const prevRow = controlSqlite.prepare("SELECT meta_missing FROM capi_status WHERE tenant_id = ? AND pixel_id = ?").get(tenantId, pixelId) as { meta_missing: string | null } | undefined;
  const prev = (prevRow?.meta_missing ?? "").split(",").filter(Boolean);
  let verdict: ReturnType<typeof carryMissing> = { missing: prev, added: [], removed: [] };
  let error: string | null = null;
  if (pixelSendsTestEvents(tenantId, pixelId)) {
    error = NOT_COMPARED_TEST_EVENTS;
  } else if (Object.keys(sentCounts).length) {
    const tokens = statsTokens(tenantId, pixelId);
    if (!tokens.length) error = "No token can read this Pixel's counts. Connect Facebook or add a Conversions API token.";
    for (const token of tokens) {
      try {
        verdict = carryMissing(prev, sentCounts, await metaCountsByEvent(pixelId, token, from, to));
        error = null;
        break;
      } catch (err) {
        error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      }
    }
  }
  controlSqlite
    .prepare(
      `INSERT INTO capi_status (tenant_id, pixel_id, meta_check_at, meta_missing, meta_check_error, meta_sent_counts) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, pixel_id) DO UPDATE SET meta_check_at = excluded.meta_check_at, meta_missing = excluded.meta_missing,
         meta_check_error = excluded.meta_check_error, meta_sent_counts = excluded.meta_sent_counts`,
    )
    .run(tenantId, pixelId, now, verdict.missing.join(","), error, JSON.stringify(sentCounts));
  if (verdict.removed.length) console.log(`[capi] tenant ${tenantId} Pixel ${pixelId}: Meta counts ${verdict.removed.join(", ")} again`);
  for (const name of verdict.added) {
    console.warn(`[capi] tenant ${tenantId} Pixel ${pixelId}: Meta counted none of ${name} in the last day`);
    runWithTenant(tenantId, () =>
      notify({
        kind: "sale",
        title: "Meta is not counting some website events",
        body: missingEventsMessage([name]),
        href: trackingHref(tenantId, pixelId),
        key: `meta-missing:${pixelId}:${name}`,
      }),
    );
  }
  return { ...verdict, error };
}

/**
 * The events this business sends that Meta is not counting, by the running
 * verdict of the daily check across its Pixels (e.g. ["InitiateCheckout",
 * "Purchase"]). An event stays here until a day it is sent and Meta counts
 * it. The ads builder and Adonis default new Sales ad sets to View content
 * while checkouts or purchases are in here (lib/ads/spec.ts
 * defaultConversionEvent). Never throws.
 */
export function metaUncountedEvents(tenantId: number): string[] {
  try {
    const rows = controlSqlite
      .prepare("SELECT meta_missing FROM capi_status WHERE tenant_id = ? AND meta_missing IS NOT NULL AND meta_missing != ''")
      .all(tenantId) as Array<{ meta_missing: string }>;
    return [...new Set(rows.flatMap((r) => r.meta_missing.split(",").filter(Boolean)))].sort();
  } catch {
    return [];
  }
}

/** The Domains screen of the site that uses this Pixel, where the tracking card is. */
function trackingHref(tenantId: number, pixelId: string): string {
  try {
    const site = getTenantDbById(tenantId)
      .select({ slug: sites.slug, pixel: sites.metaPixelId })
      .from(sites)
      .all()
      .find((r) => r.pixel?.trim() === pixelId);
    if (site) return `/cms/${encodeURIComponent(site.slug)}/domains`;
  } catch {
    // fall through
  }
  return "/cms";
}

/**
 * Run checkMetaCounts for every Pixel we have sent to that has not been
 * checked in the last day. Called from the minute ticker; a Pixel is
 * checked at most once a day, and a failure waits for the next day too.
 */
export async function checkMetaCountsIfDue(now = Date.now()): Promise<number> {
  const due = controlSqlite
    .prepare(
      `SELECT s.tenant_id, s.pixel_id FROM capi_status s
        WHERE (s.meta_check_at IS NULL OR s.meta_check_at <= ?)
          AND EXISTS (SELECT 1 FROM capi_events e WHERE e.tenant_id = s.tenant_id AND e.pixel_id = s.pixel_id AND e.status = 'sent' AND e.sent_at >= ?)`,
    )
    .all(now - META_CHECK_EVERY_MS, now - META_CHECK_EVERY_MS - META_CHECK_LAG_MS) as Array<{ tenant_id: number; pixel_id: string }>;
  let checked = 0;
  for (const r of due) {
    try {
      await checkMetaCounts(r.tenant_id, r.pixel_id, now);
      checked++;
    } catch (err) {
      console.error(`[capi] tenant ${r.tenant_id} Pixel ${r.pixel_id}: Meta count check failed:`, err);
    }
  }
  return checked;
}
