import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, lt, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { adCampaigns, campaigns, clientMemberships, clients, leads, offerOrders, payments, pipelineStages, voucherOrders, type Campaign } from "@/lib/db/schema";
import { rangeBoundsMs } from "@/lib/cashModel";
import { findClientByPhone } from "@/lib/clientMessages";
import { inDublinDays } from "@/lib/money/receivedModel";
import { listCampaignOrders } from "@/lib/offers/store";
import { WON_ROLES, type StageRole } from "@/lib/pipeline/roles";
import { pipelineForCampaign } from "@/lib/pipeline/pipelineRepo";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { campaignLeadCount, campaignMoney, campaignWindow, convertMrrCents, offlineConvertIds, type ConvertPayment } from "./campaignMoney";
import { computeCampaignScoreboard, type Scoreboard } from "./scoreboard";
import { campaignAdSpend, type CampaignAdSpend } from "./metaSpend";
import {
  adSpecsTargetVouchers,
  countAnonymousVoucherBuyers,
  filterVoucherOrdersInWindow,
  voucherAttributionWindow,
} from "./voucherAttribution";

// ── DB gatherer ──────────────────────────────────────────────────────────
//
// Traces one campaign's results: its board's leads, its offers' orders, and
// its offline converts' payments. The rules are pure, in ./campaignMoney.
// Everything below reads through the ambient, request-scoped `db` proxy (the
// current tenant's own SQLite file), so every query is tenant-scoped.

export type CampaignRevenue = {
  leads: number;
  /** Paid orders (not refunded in full) plus offline converts. */
  sales: number;
  /** Distinct buyers plus offline converts. */
  converts: number;
  /** Cash collected: orders net of refunds plus offline converts' money received in the window. */
  upfrontCashCents: number;
  /** Converts' active memberships started in the window. Shown beside cash, never added. */
  mrrCents: number;
};

export type CampaignRef = Pick<Campaign, "id" | "name" | "startsOn" | "endsOn" | "createdAt">;

/**
 * Resolve one won lead row to a client id: the lead's own `clientId` when
 * set, else a `clients` row in this tenant's db matched by case-insensitive
 * email, else by normalized phone (`findClientByPhone`, the same match used
 * for inbound WhatsApp routing). Null when nothing matches: a won lead that
 * can't be tied to a client record is not a convert.
 */
/**
 * Precomputed email + normalized-phone -> clientId lookup built once per
 * gatherCampaignRevenue() call so resolving many won leads or voucher orders
 * never loads the full clients table per row.
 */
function buildClientResolver(): (row: { clientId: number | null; email: string | null; phone: string | null }) => number | null {
  let byEmail: Map<string, number> | null = null;
  let byPhone: Map<string, number> | null = null;
  const ensureLoaded = () => {
    if (byEmail && byPhone) return;
    byEmail = new Map<string, number>();
    byPhone = new Map<string, number>();
    const all = db
      .select({ id: clients.id, email: clients.email, phone: clients.phone })
      .from(clients)
      .all();
    for (const c of all) {
      const em = c.email?.trim().toLowerCase();
      if (em && !byEmail.has(em)) byEmail.set(em, c.id);
      const norm = c.phone ? normalizePhone(c.phone) : "";
      if (norm && !byPhone.has(norm)) byPhone.set(norm, c.id);
    }
  };
  return (row) => {
    if (row.clientId != null) return row.clientId;
    const email = row.email?.trim().toLowerCase() || null;
    const phone = row.phone?.trim() || null;
    if (!email && !phone) return null;
    ensureLoaded();
    if (email) {
      const id = byEmail!.get(email);
      if (id != null) return id;
    }
    if (phone) {
      const norm = normalizePhone(phone);
      const id = norm ? byPhone!.get(norm) : undefined;
      if (id != null) return id;
    }
    return null;
  };
}

/** True when any Meta ad campaign linked to `campaignId` sends traffic to `/vouchers`. */
export function campaignUsesVoucherStore(campaignId: number): boolean {
  const linked = db
    .select({ spec: adCampaigns.spec })
    .from(adCampaigns)
    .where(eq(adCampaigns.campaignId, campaignId))
    .all();
  return adSpecsTargetVouchers(linked.map((r) => r.spec));
}

/**
 * Find the currently active voucher-store marketing campaign covering `atMs`
 * (its linked Meta ads point to `/vouchers`, `atMs` falls within its Irish-day
 * flight window, and it has a campaign board). Returns null off-season.
 */
export function activeVoucherCampaign(atMs = Date.now()): { id: number; name: string; pipelineId: number } | null {
  const active = db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      startsOn: campaigns.startsOn,
      endsOn: campaigns.endsOn,
      createdAt: campaigns.createdAt,
    })
    .from(campaigns)
    .where(eq(campaigns.status, "active"))
    .orderBy(desc(campaigns.startsOn), desc(campaigns.id))
    .all();

  for (const c of active) {
    if (!campaignUsesVoucherStore(c.id)) continue;
    const w = voucherAttributionWindow(c, atMs);
    if (!inDublinDays(atMs, w.startIso, w.endIso)) continue;
    const pipeline = pipelineForCampaign(c.id);
    if (!pipeline) continue;
    return { id: c.id, name: c.name, pipelineId: pipeline.id };
  }
  return null;
}

/**
 * Where a campaign's leads live (D4): its own board (`pipelineForCampaign`),
 * else, for a campaign made before boards existed, leads whose `campaign`
 * label is its name. Count the rows with `campaignLeadCount`.
 */
export function campaignLeadScope(campaign: Pick<Campaign, "id" | "name">): SQL {
  const pipeline = pipelineForCampaign(campaign.id);
  return pipeline ? eq(leads.pipelineId, pipeline.id) : eq(leads.campaign, campaign.name);
}

/**
 * A campaign's leads, sales, converts, cash collected and MRR (D3, D4).
 *
 * Leads and won leads come from the campaign's own board
 * (`pipelineForCampaign`); a campaign with no board (made before boards
 * existed) falls back to leads whose `campaign` label is its name. Orders
 * come from the campaign's offers (`offers.campaign_id`). Offline converts'
 * payments count on the Irish days of `campaignWindow`.
 *
 * Never throws: if the revenue side fails, the lead count is kept and the
 * money figures are zero.
 */
export async function gatherCampaignRevenue(
  campaign: CampaignRef,
  nowMs = Date.now(),
  usesVoucherStore?: boolean,
): Promise<CampaignRevenue> {
  // Kept outside the try so a failure on the revenue side still reports the lead count.
  let leadCount = 0;
  try {
    const scope = campaignLeadScope(campaign);

    const leadRows = db
      .select({
        id: leads.id,
        clientId: leads.clientId,
        email: leads.email,
        phone: leads.phone,
        source: leads.source,
        inboxOnly: leads.inboxOnly,
        role: pipelineStages.role,
      })
      .from(leads)
      .leftJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(scope)
      .all();

    const resolveClientId = buildClientResolver();
    const orders = listCampaignOrders(campaign.id).map((o) => ({
      clientId: o.clientId,
      amountCents: o.amountCents,
      refundedCents: o.refundedCents,
      status: o.status,
      paymentId: o.paymentId,
    }));

    // Campaigns whose linked Meta ads drive straight to the online voucher
    // store (`/vouchers`) sell through `voucher_orders`, not `offer_orders`.
    let anonymousVoucherBuyerCount = 0;
    if (usesVoucherStore ?? campaignUsesVoucherStore(campaign.id)) {
      const vWindow = voucherAttributionWindow(campaign, nowMs);
      const paidVoucherRows = filterVoucherOrdersInWindow(
        db
          .select({
            id: voucherOrders.id,
            status: voucherOrders.status,
            valueCents: voucherOrders.valueCents,
            buyerEmail: voucherOrders.buyerEmail,
            buyerPhone: voucherOrders.buyerPhone,
            createdAt: voucherOrders.createdAt,
            paidAt: voucherOrders.paidAt,
          })
          .from(voucherOrders)
          .where(eq(voucherOrders.status, "paid"))
          .all(),
        vWindow,
      );
      const resolvedVoucherRows = paidVoucherRows.map((vo) => ({
        ...vo,
        clientId: resolveClientId({ clientId: null, email: vo.buyerEmail, phone: vo.buyerPhone }),
      }));
      for (const vo of resolvedVoucherRows) {
        orders.push({
          clientId: vo.clientId,
          amountCents: vo.valueCents,
          refundedCents: 0,
          status: "paid",
          paymentId: null,
        });
      }
      const boardEmails = leadRows
        .filter((r) => !r.inboxOnly && r.source !== "checkout" && r.email)
        .map((r) => r.email as string);
      anonymousVoucherBuyerCount = countAnonymousVoucherBuyers(resolvedVoucherRows, boardEmails);
    }

    const window = campaignWindow(campaign, nowMs);
    // Buyers come from the orders alone, so leads are known before any payment is read.
    leadCount =
      campaignLeadCount(
        leadRows,
        campaignMoney({ orders, offlineConverts: [], offlinePayments: [], window }).buyerClientIds,
      ) + anonymousVoucherBuyerCount;

    const wonClientIds = new Set<number>();
    for (const row of leadRows) {
      if (row.inboxOnly || row.role == null || !WON_ROLES.has(row.role as StageRole)) continue;
      const id = resolveClientId(row);
      if (id != null) wonClientIds.add(id);
    }

    // Payments only for the won clients who have no paid or fully refunded
    // order: buyers' own payments never count as offline cash.
    const offlineIds = offlineConvertIds(orders, wonClientIds);

    let offlinePayments: ConvertPayment[] = [];
    let orderPaymentIds: number[] = [];
    if (offlineIds.length > 0) {
      const { from, to } = rangeBoundsMs(window.startIso, window.endIso);
      offlinePayments = db
        .select({ id: payments.id, clientId: payments.clientId, amountEur: payments.amountEur, method: payments.paymentMethod, notes: payments.notes, at: payments.createdAt })
        .from(payments)
        .where(and(inArray(payments.clientId, offlineIds), gte(payments.createdAt, new Date(from)), lt(payments.createdAt, new Date(to + 1))))
        .all()
        .map((p) => ({ id: p.id, clientId: p.clientId, amountEur: p.amountEur, method: p.method, notes: p.notes, atMs: p.at.getTime() }));
      if (offlinePayments.length > 0) {
        orderPaymentIds = db
          .select({ id: offerOrders.paymentId })
          .from(offerOrders)
          .where(and(isNotNull(offerOrders.paymentId), inArray(offerOrders.paymentId, offlinePayments.map((p) => p.id))))
          .all()
          .map((r) => r.id as number);
      }
    }

    const money = campaignMoney({ orders, offlineConverts: offlineIds, offlinePayments, window, orderPaymentIds });

    const convertIds = [...new Set([...money.buyerClientIds, ...money.offlineConverts])];
    const memberships =
      convertIds.length === 0
        ? []
        : db
            .select({ priceCents: clientMemberships.priceCents, status: clientMemberships.status, startDate: clientMemberships.startDate })
            .from(clientMemberships)
            .where(inArray(clientMemberships.clientId, convertIds))
            .all();

    return {
      leads: leadCount,
      sales: money.sales,
      converts: money.converts,
      upfrontCashCents: money.cashCents,
      mrrCents: convertMrrCents(memberships, window),
    };
  } catch (err) {
    console.error("[scoreboardData] gatherCampaignRevenue failed:", err);
    return { leads: leadCount, sales: 0, converts: 0, upfrontCashCents: 0, mrrCents: 0 };
  }
}

/**
 * `gatherCampaignRevenue` + `computeCampaignScoreboard` in one call, used by
 * the campaign page and the dashboard. `aiBuildCents` is a parameter so the
 * campaign page can pass the same estimate its build-cost line shows.
 */
export async function getCampaignScoreboard(
  campaign: CampaignRef & Pick<Campaign, "slug" | "adSpendCents">,
  aiBuildCents: number,
  opts?: {
    nowMs?: number;
    adSpendFetcher?: (c: Pick<Campaign, "slug" | "adSpendCents">) => Promise<CampaignAdSpend>;
  },
): Promise<Scoreboard> {
  // Ad spend = what Meta says the campaign's ads spent + any other spend typed in by hand.
  const fetchSpend = opts?.adSpendFetcher ?? campaignAdSpend;
  const [rev, spend] = await Promise.all([gatherCampaignRevenue(campaign, opts?.nowMs), fetchSpend(campaign)]);
  return computeCampaignScoreboard({
    leads: rev.leads,
    sales: rev.sales,
    converts: rev.converts,
    adSpendCents: spend.totalCents,
    aiBuildCents,
    upfrontCashCents: rev.upfrontCashCents,
    mrrCents: rev.mrrCents,
  });
}
