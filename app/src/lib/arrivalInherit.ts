import "server-only";

import { and, eq, gte, isNotNull, ne, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads, offerOrders, voucherOrders } from "@/lib/db/schema";
import { INHERIT_WINDOW_MS } from "@/lib/arrival";
import { normalizePhone } from "@/lib/whatsapp/phone";

export interface EarlierArrivalCandidate {
  arrival: string | null;
  at: number;
}

/**
 * Every earlier traced arrival for the same person within the 30-day
 * inheritance window across ALL channels (Meta Lead Ads, website enquiries,
 * campaign signups, DMs/WhatsApp, abandoned checkouts, earlier offer orders,
 * and earlier gift voucher orders).
 *
 * Used when a person comes back in a later visit (follow-up email, saved link,
 * or returning purchase) so the original ad still gets full credit.
 */
export function findEarlierArrivals(opts: {
  email?: string | null;
  phone?: string | null;
  clientId?: number | null;
  excludeOfferOrderId?: number;
  excludeVoucherOrderId?: number;
  now?: number;
}): EarlierArrivalCandidate[] {
  const now = opts.now ?? Date.now();
  const since = now - INHERIT_WINDOW_MS;
  const email = (opts.email ?? "").trim().toLowerCase() || null;
  const phoneDigits = opts.phone ? normalizePhone(opts.phone) : "";
  const phoneSuffix = phoneDigits.length >= 7 ? phoneDigits.slice(-9) : "";
  const clientId = opts.clientId ?? null;

  if (!email && !phoneSuffix && clientId == null) return [];

  const out: EarlierArrivalCandidate[] = [];

  // 1. All leads (website, landing, facebook lead ads, checkout, messenger, instagram, whatsapp, etc.)
  const leadMatchers = [];
  if (clientId != null) leadMatchers.push(eq(leads.clientId, clientId));
  if (email) leadMatchers.push(sql`lower(trim(${leads.email})) = ${email}`);
  if (phoneSuffix) {
    leadMatchers.push(
      sql`replace(replace(replace(replace(replace(coalesce(${leads.phone}, ''), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') like ${`%${phoneSuffix}`}`,
    );
  }
  if (leadMatchers.length > 0) {
    const leadRows = db
      .select({ arrival: leads.arrival, at: leads.createdAt, phone: leads.phone, email: leads.email, clientId: leads.clientId })
      .from(leads)
      .where(and(isNotNull(leads.arrival), gte(leads.createdAt, new Date(since)), or(...leadMatchers)))
      .all();
    for (const r of leadRows) {
      if (
        (clientId != null && r.clientId === clientId) ||
        (email && (r.email ?? "").trim().toLowerCase() === email) ||
        (phoneDigits && normalizePhone(r.phone ?? "") === phoneDigits)
      ) {
        out.push({ arrival: r.arrival, at: r.at.getTime() });
      }
    }
  }

  // 2. Earlier online offer orders
  const offerMatchers = [];
  if (clientId != null) offerMatchers.push(eq(offerOrders.clientId, clientId));
  if (email) offerMatchers.push(sql`lower(trim(${offerOrders.email})) = ${email}`);
  if (phoneSuffix) {
    offerMatchers.push(
      sql`replace(replace(replace(replace(replace(coalesce(${offerOrders.phone}, ''), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') like ${`%${phoneSuffix}`}`,
    );
  }
  if (offerMatchers.length > 0) {
    const conds = [isNotNull(offerOrders.arrival), gte(offerOrders.createdAt, since), or(...offerMatchers)];
    if (opts.excludeOfferOrderId != null) conds.push(ne(offerOrders.id, opts.excludeOfferOrderId));
    const offerRows = db
      .select({ arrival: offerOrders.arrival, at: offerOrders.createdAt, phone: offerOrders.phone, email: offerOrders.email, clientId: offerOrders.clientId })
      .from(offerOrders)
      .where(and(...conds))
      .all();
    for (const r of offerRows) {
      if (
        (clientId != null && r.clientId === clientId) ||
        (email && (r.email ?? "").trim().toLowerCase() === email) ||
        (phoneDigits && normalizePhone(r.phone ?? "") === phoneDigits)
      ) {
        out.push({ arrival: r.arrival, at: r.at });
      }
    }
  }

  // 3. Earlier online gift voucher orders
  const voucherMatchers = [];
  if (email) voucherMatchers.push(sql`lower(trim(${voucherOrders.buyerEmail})) = ${email}`);
  if (phoneSuffix) {
    voucherMatchers.push(
      sql`replace(replace(replace(replace(replace(coalesce(${voucherOrders.buyerPhone}, ''), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') like ${`%${phoneSuffix}`}`,
    );
  }
  if (voucherMatchers.length > 0) {
    const conds = [isNotNull(voucherOrders.arrival), gte(voucherOrders.createdAt, since), or(...voucherMatchers)];
    if (opts.excludeVoucherOrderId != null) conds.push(ne(voucherOrders.id, opts.excludeVoucherOrderId));
    const voucherRows = db
      .select({ arrival: voucherOrders.arrival, at: voucherOrders.createdAt, phone: voucherOrders.buyerPhone, email: voucherOrders.buyerEmail })
      .from(voucherOrders)
      .where(and(...conds))
      .all();
    for (const r of voucherRows) {
      if (
        (email && (r.email ?? "").trim().toLowerCase() === email) ||
        (phoneDigits && normalizePhone(r.phone ?? "") === phoneDigits)
      ) {
        out.push({ arrival: r.arrival, at: r.at });
      }
    }
  }

  return out;
}
