import "server-only";

import { and, eq, gte, isNotNull, lte, ne, or, sql, type AnyColumn, type SQL, type SQLWrapper } from "drizzle-orm";

import { db as ambientDb } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { leads, offerOrders, voucherOrders } from "@/lib/db/schema";
import { arrivalToInherit, INHERIT_WINDOW_MS, isUntraced, parseArrival, pickBetterArrival, type Arrival } from "@/lib/arrival";
import { resolveMetaCampaignForArrival, type MetaCampaignIndex } from "@/lib/ads/attributionModel";
import { leadFormArrival } from "@/lib/ads/campaignLinkModel";
import { splitFullName } from "@/lib/humanName";
import { emailKey, firstNamesCompatible, personPhoneKey, phoneTail } from "@/lib/people/samePersonModel";

/**
 * Ad attribution (CONTEXT.md): the single server-side module for matching
 * arrivals, merging/upgrading lead attribution, inheriting 30-day multi-channel
 * arrivals, and attributing real-money sales to Meta campaigns under strict
 * Same person rules.
 */

export interface EarlierArrivalCandidate {
  arrival: string | null;
  at: number;
}

export interface EarlierArrivalQuery {
  firstName?: string | null;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  clientId?: number | null;
  excludeLeadId?: number;
  excludeOfferOrderId?: number;
  excludeVoucherOrderId?: number;
  now?: number;
  conn?: TenantDb;
}

/**
 * SQL expression stripping common phone separators from a text column so a
 * cheap `LIKE '%<tail>'` pre-filter can locate candidate rows before exact
 * `personPhoneKey` comparison in JS.
 */
export function phoneDigitsSqlExpr(column: AnyColumn | SQLWrapper): SQL {
  return sql`replace(replace(replace(replace(replace(replace(replace(coalesce(${column}, ''), '+', ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')`;
}

/**
 * Cheap SQL pre-filter matching the last 7 significant digits of `rawPhone`
 * against `column`, or null when `rawPhone` is not a valid phone key.
 * Always follow up with exact `personPhoneKey` comparison in JS.
 */
export function phoneSuffixLikeSql(column: AnyColumn | SQLWrapper, rawPhone: string | null | undefined): SQL | null {
  const tail = phoneTail(rawPhone);
  if (!tail) return null;
  return sql`${phoneDigitsSqlExpr(column)} like ${`%${tail}`}`;
}

/**
 * Merge an incoming arrival with an existing raw JSON arrival column using
 * `pickBetterArrival`. Returns the serialized JSON string only when the stored
 * value should be updated, or null when no update is needed.
 */
export function mergeArrivalJson(
  currentRaw: string | null | undefined,
  incoming: Arrival | null | undefined,
): string | null {
  if (!incoming) return null;
  const current = parseArrival(currentRaw);
  const better = pickBetterArrival(current, incoming);
  if (!better || better === current) return null;
  const nextJson = JSON.stringify(better);
  return nextJson === (currentRaw ?? null) ? null : nextJson;
}

/**
 * Upgrade a lead's `arrival` JSON column in place if `incoming` outranks the
 * currently stored arrival. Returns true if the row was updated.
 */
export function upgradeLeadArrival(
  leadId: number,
  incoming: Arrival | null | undefined,
  opts: { currentArrival?: string | null; conn?: TenantDb } = {},
): boolean {
  if (!incoming) return false;
  const conn = opts.conn ?? ambientDb;
  const currentRaw =
    opts.currentArrival !== undefined
      ? opts.currentArrival
      : conn.select({ arrival: leads.arrival }).from(leads).where(eq(leads.id, leadId)).get()?.arrival ?? null;
  const nextJson = mergeArrivalJson(currentRaw, incoming);
  if (!nextJson) return false;
  conn.update(leads).set({ arrival: nextJson, updatedAt: new Date() }).where(eq(leads.id, leadId)).run();
  return true;
}

function samePersonMatchesRow(
  want: { clientId: number | null; email: string; phone: string; firstName: string | null },
  row: { clientId?: number | null; email?: string | null; phone?: string | null; firstName?: string | null },
): boolean {
  if (want.clientId != null && row.clientId != null) {
    return want.clientId === row.clientId;
  }
  const emailMatch = Boolean(want.email && emailKey(row.email) === want.email);
  const phoneMatch = Boolean(want.phone && personPhoneKey(row.phone) === want.phone);
  if (!emailMatch && !phoneMatch) return false;
  return firstNamesCompatible(want.firstName, row.firstName);
}

/**
 * Every earlier traced arrival for the same person within the 30-day
 * inheritance window across ALL channels (Meta Lead Ads, website enquiries,
 * campaign signups, DMs/WhatsApp, abandoned checkouts, online bookings,
 * earlier offer orders, and earlier gift voucher orders).
 *
 * Enforces strict Same person rules: matching by email or phone requires
 * compatible first names (household members sharing an email/phone never
 * cross-inherit each other's ad clicks, and voucher orders match on buyer
 * identity rather than recipient).
 */
export function findEarlierArrivals(opts: EarlierArrivalQuery): EarlierArrivalCandidate[] {
  const conn = opts.conn ?? ambientDb;
  const now = opts.now ?? Date.now();
  const since = now - INHERIT_WINDOW_MS;
  const email = emailKey(opts.email);
  const phone = personPhoneKey(opts.phone);
  const clientId = opts.clientId ?? null;
  const firstName = (opts.firstName ?? "").trim() || splitFullName(opts.fullName).firstName || null;

  if (!email && !phone && clientId == null) return [];
  const want = { clientId, email, phone, firstName };
  const out: EarlierArrivalCandidate[] = [];

  // 1. All leads (website, landing, facebook lead ads, checkout, booking, DMs, etc.)
  const leadMatchers: SQL[] = [];
  if (clientId != null) leadMatchers.push(eq(leads.clientId, clientId));
  if (email) leadMatchers.push(sql`lower(trim(${leads.email})) = ${email}`);
  const leadPhoneSql = phoneSuffixLikeSql(leads.phone, opts.phone);
  if (leadPhoneSql) leadMatchers.push(leadPhoneSql);
  if (leadMatchers.length > 0) {
    const conds = [isNotNull(leads.arrival), gte(leads.createdAt, new Date(since)), or(...leadMatchers)];
    if (opts.excludeLeadId != null) conds.push(ne(leads.id, opts.excludeLeadId));
    const leadRows = conn
      .select({
        arrival: leads.arrival,
        at: leads.createdAt,
        firstName: leads.firstName,
        phone: leads.phone,
        email: leads.email,
        clientId: leads.clientId,
      })
      .from(leads)
      .where(and(...conds))
      .all();
    for (const r of leadRows) {
      if (samePersonMatchesRow(want, r)) {
        out.push({ arrival: r.arrival, at: r.at.getTime() });
      }
    }
  }

  // 2. Earlier online offer orders
  const offerMatchers: SQL[] = [];
  if (clientId != null) offerMatchers.push(eq(offerOrders.clientId, clientId));
  if (email) offerMatchers.push(sql`lower(trim(${offerOrders.email})) = ${email}`);
  const offerPhoneSql = phoneSuffixLikeSql(offerOrders.phone, opts.phone);
  if (offerPhoneSql) offerMatchers.push(offerPhoneSql);
  if (offerMatchers.length > 0) {
    const conds = [isNotNull(offerOrders.arrival), gte(offerOrders.createdAt, since), or(...offerMatchers)];
    if (opts.excludeOfferOrderId != null) conds.push(ne(offerOrders.id, opts.excludeOfferOrderId));
    const offerRows = conn
      .select({
        arrival: offerOrders.arrival,
        at: offerOrders.createdAt,
        name: offerOrders.name,
        phone: offerOrders.phone,
        email: offerOrders.email,
        clientId: offerOrders.clientId,
      })
      .from(offerOrders)
      .where(and(...conds))
      .all();
    for (const r of offerRows) {
      const candidateFirst = splitFullName(r.name).firstName || null;
      if (samePersonMatchesRow(want, { clientId: r.clientId, email: r.email, phone: r.phone, firstName: candidateFirst })) {
        out.push({ arrival: r.arrival, at: r.at });
      }
    }
  }

  // 3. Earlier online gift voucher orders (always matched on BUYER identity, never recipient)
  const voucherMatchers: SQL[] = [];
  if (email) voucherMatchers.push(sql`lower(trim(${voucherOrders.buyerEmail})) = ${email}`);
  const voucherPhoneSql = phoneSuffixLikeSql(voucherOrders.buyerPhone, opts.phone);
  if (voucherPhoneSql) voucherMatchers.push(voucherPhoneSql);
  if (voucherMatchers.length > 0) {
    const conds = [isNotNull(voucherOrders.arrival), gte(voucherOrders.createdAt, since), or(...voucherMatchers)];
    if (opts.excludeVoucherOrderId != null) conds.push(ne(voucherOrders.id, opts.excludeVoucherOrderId));
    const voucherRows = conn
      .select({
        arrival: voucherOrders.arrival,
        at: voucherOrders.createdAt,
        buyerName: voucherOrders.buyerName,
        phone: voucherOrders.buyerPhone,
        email: voucherOrders.buyerEmail,
      })
      .from(voucherOrders)
      .where(and(...conds))
      .all();
    for (const r of voucherRows) {
      const buyerFirst = splitFullName(r.buyerName).firstName || null;
      if (samePersonMatchesRow(want, { email: r.email, phone: r.phone, firstName: buyerFirst })) {
        out.push({ arrival: r.arrival, at: r.at });
      }
    }
  }

  return out;
}

/**
 * Resolve the effective arrival for an order or booking: keeps `own` when it
 * is already traced, otherwise inherits the latest traced arrival for the same
 * person within the 30-day window.
 */
export function resolveInheritedArrival(
  opts: EarlierArrivalQuery & { own: Arrival | null },
): { arrival: Arrival | null; inherited: Arrival | null } {
  const now = opts.now ?? Date.now();
  if (!isUntraced(opts.own)) {
    return { arrival: opts.own, inherited: null };
  }
  const earlier = findEarlierArrivals({ ...opts, now });
  const inherited = arrivalToInherit(opts.own, earlier, now);
  return { arrival: inherited ?? opts.own, inherited };
}

interface PersonAttrEntry {
  campaignId: string | null;
  isUnassignedMeta: boolean;
  at: number;
  firstName: string | null;
  clientId: number | null;
}

export interface MetaPersonAttribution {
  campaignId: string | null;
  isUnassignedMeta: boolean;
}

export interface MetaAttributionIndex {
  leadsByCampaign: Map<string, number>;
  resolvePerson(opts: {
    clientId?: number | null;
    email?: string | null;
    phone?: string | null;
    firstName?: string | null;
    saleAtMs: number;
  }): MetaPersonAttribution;
}

function arrivalForLeadRow(row: {
  arrival: string | null;
  source: string;
  rawPayload: string | null;
  createdAt: Date;
}): Arrival | null {
  const direct = parseArrival(row.arrival);
  if (direct) return direct;
  if (row.source === "facebook" && row.rawPayload) {
    try {
      const parsed = JSON.parse(row.rawPayload) as { campaign_id?: unknown; adset_id?: unknown; ad_id?: unknown };
      return leadFormArrival(parsed, row.createdAt.getTime());
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Build a person-level Meta ad attribution index for a tenant over all leads
 * created up to `bounds.to + 5 min`, counting period leads in `[bounds.from, bounds.to)`
 * and resolving downstream sales back to the originating Meta campaign under
 * strict Same person matching.
 */
export function buildMetaAttributionIndex(
  tdb: TenantDb,
  bounds: { from: number; to: number },
  index?: MetaCampaignIndex | null,
): MetaAttributionIndex {
  const leadsByCampaign = new Map<string, number>();
  const byClientId = new Map<number, PersonAttrEntry[]>();
  const byEmail = new Map<string, PersonAttrEntry[]>();
  const byPhone = new Map<string, PersonAttrEntry[]>();

  const pushEntry = <K>(map: Map<K, PersonAttrEntry[]>, key: K, entry: PersonAttrEntry) => {
    const arr = map.get(key) ?? [];
    arr.push(entry);
    map.set(key, arr);
  };

  const allLeads = tdb
    .select({
      clientId: leads.clientId,
      firstName: leads.firstName,
      email: leads.email,
      phone: leads.phone,
      source: leads.source,
      arrival: leads.arrival,
      rawPayload: leads.rawPayload,
      inboxOnly: leads.inboxOnly,
      createdAt: leads.createdAt,
    })
    .from(leads)
    .where(lte(leads.createdAt, new Date(bounds.to + 5 * 60_000)))
    .all();

  for (const l of allLeads) {
    const arr = arrivalForLeadRow(l);
    const match = resolveMetaCampaignForArrival(arr, index);
    const createdAtMs = l.createdAt.getTime();
    if (!l.inboxOnly && createdAtMs >= bounds.from && createdAtMs < bounds.to && match.campaignId) {
      leadsByCampaign.set(match.campaignId, (leadsByCampaign.get(match.campaignId) ?? 0) + 1);
    }
    if (!match.campaignId && !match.isUnassignedMeta) continue;
    const entry: PersonAttrEntry = {
      campaignId: match.campaignId,
      isUnassignedMeta: match.isUnassignedMeta,
      at: createdAtMs,
      firstName: l.firstName,
      clientId: l.clientId,
    };
    if (l.clientId != null) pushEntry(byClientId, l.clientId, entry);
    const em = emailKey(l.email);
    if (em) pushEntry(byEmail, em, entry);
    const ph = personPhoneKey(l.phone);
    if (ph) pushEntry(byPhone, ph, entry);
  }

  const pickLatest = (
    list: PersonAttrEntry[] | undefined,
    saleAtMs: number,
    guard?: { firstName: string | null | undefined; clientId: number | null | undefined },
  ): PersonAttrEntry | null => {
    if (!list || list.length === 0) return null;
    const limit = saleAtMs + 5 * 60_000;
    let best: PersonAttrEntry | null = null;
    for (const e of list) {
      if (e.at > limit) continue;
      if (guard) {
        if (guard.clientId != null && e.clientId != null && e.clientId !== guard.clientId) continue;
        if (!firstNamesCompatible(guard.firstName, e.firstName)) continue;
      }
      if (
        !best ||
        (Boolean(e.campaignId) && !best.campaignId) ||
        (Boolean(e.campaignId) === Boolean(best.campaignId) && e.at > best.at)
      ) {
        best = e;
      }
    }
    return best;
  };

  return {
    leadsByCampaign,
    resolvePerson({ clientId, email, phone, firstName, saleAtMs }) {
      const fromClient = clientId != null ? pickLatest(byClientId.get(clientId), saleAtMs) : null;
      if (fromClient?.campaignId) return { campaignId: fromClient.campaignId, isUnassignedMeta: fromClient.isUnassignedMeta };

      const guard = { firstName, clientId };
      const em = emailKey(email);
      const fromEmail = em ? pickLatest(byEmail.get(em), saleAtMs, guard) : null;
      if (fromEmail?.campaignId) return { campaignId: fromEmail.campaignId, isUnassignedMeta: fromEmail.isUnassignedMeta };

      const ph = personPhoneKey(phone);
      const fromPhone = ph ? pickLatest(byPhone.get(ph), saleAtMs, guard) : null;
      if (fromPhone?.campaignId) return { campaignId: fromPhone.campaignId, isUnassignedMeta: fromPhone.isUnassignedMeta };

      const fallback = fromClient ?? fromEmail ?? fromPhone;
      return fallback
        ? { campaignId: fallback.campaignId, isUnassignedMeta: fallback.isUnassignedMeta }
        : { campaignId: null, isUnassignedMeta: false };
    },
  };
}
