/**
 * A campaign's sales, cash collected, converts, leads and MRR, pure (no DB,
 * no server imports; tested in campaignMoney.test.ts). The loader is
 * gatherCampaignRevenue in scoreboardData.ts.
 *
 * Sales = paid orders for the campaign's offers (a fully refunded order is
 * no sale) plus offline converts: won leads on the campaign's board whose
 * client has no paid order. Cash collected = what those orders kept after
 * refunds, plus the offline converts' money received (cash, card or bank
 * transfer payments) on the Irish days of the campaign window. A payment
 * row written for an offer order is never counted as offline cash, so an
 * online sale is counted once (by payment_id, or by its "Online:" note for
 * orders paid before payment_id was kept). A client whose order for this
 * campaign was refunded in full is a refunded buyer, not an offline convert.
 * MRR is its own figure and is never added to cash.
 */
import { dublinDay } from "@/lib/cashModel";
import { isRevenueMethod } from "@/lib/dashboard/metrics/finance";
import { addDaysIso } from "@/lib/dashboard/metrics/stats";
import { inDublinDays } from "@/lib/money/receivedModel";

/** Days after the campaign ends that a convert's payments still count. */
export const AFTER_END_DAYS = 30;

export type CampaignWindow = { startIso: string; endIso: string };

export type CampaignOrder = {
  clientId: number | null;
  amountCents: number;
  refundedCents: number;
  status: string;
  paymentId: number | null;
};

export type ConvertPayment = {
  id: number;
  clientId: number;
  amountEur: number;
  method: string;
  atMs: number;
  /** The payment's note; "Online: ..." marks a payment written for an online offer order. */
  notes?: string | null;
};

export type CampaignLeadRow = { id: number; clientId: number | null; source: string; inboxOnly: boolean };

export type MembershipRow = { priceCents: number; status: string; startDate: string | null };

export type CampaignMoney = {
  sales: number;
  converts: number;
  cashCents: number;
  /** Clients counted as offline converts (won lead, no paid order). */
  offlineConverts: number[];
  /** Clients with a paid order. */
  buyerClientIds: number[];
};

/**
 * Irish days the campaign's offline payments count on: from starts_on (else
 * the day it was made) to ends_on + 30 days (else today).
 */
export function campaignWindow(
  c: { startsOn: string | null; endsOn: string | null; createdAt: Date | number },
  nowMs: number,
): CampaignWindow {
  const created = typeof c.createdAt === "number" ? c.createdAt : c.createdAt.getTime();
  const startIso = c.startsOn ? c.startsOn.slice(0, 10) : dublinDay(created);
  const endIso = c.endsOn ? addDaysIso(c.endsOn.slice(0, 10), AFTER_END_DAYS) : dublinDay(nowMs);
  return { startIso, endIso };
}

/** A paid order not refunded in full. */
export function isSale(o: CampaignOrder): boolean {
  if (o.status !== "paid") return false;
  return !(o.refundedCents > 0 && o.refundedCents >= o.amountCents);
}

/** What an order kept: its amount less any refund; 0 unless it is a sale. */
export function orderKeptCents(o: CampaignOrder): number {
  return isSale(o) ? Math.max(0, o.amountCents - o.refundedCents) : 0;
}

/** A payment row written for an online offer order (note starts "Online:"). */
export function isOnlineOfferPayment(p: Pick<ConvertPayment, "notes">): boolean {
  return (p.notes ?? "").trimStart().toLowerCase().startsWith("online:");
}

/** An order that was refunded in full: status refunded, or a paid order refunded up to its amount. */
export function isFullyRefunded(o: CampaignOrder): boolean {
  if (o.status === "refunded") return true;
  return o.status === "paid" && o.refundedCents > 0 && o.refundedCents >= o.amountCents;
}

/** Clients with an order for the campaign that was refunded in full. */
export function refundedClientIds(orders: CampaignOrder[]): number[] {
  return [...new Set(orders.filter((o) => o.clientId != null && isFullyRefunded(o)).map((o) => o.clientId as number))];
}

/**
 * Offline converts: won-lead clients with no paid order for the campaign and
 * no order refunded in full for it. Used by campaignMoney and by the loader
 * (to know whose payments to read).
 */
export function offlineConvertIds(orders: CampaignOrder[], wonClientIds: Iterable<number>): number[] {
  const buyers = new Set<number>();
  for (const o of orders) if (isSale(o) && o.clientId != null) buyers.add(o.clientId);
  const refunded = new Set(refundedClientIds(orders));
  return [...new Set(wonClientIds)].filter((id) => !buyers.has(id) && !refunded.has(id));
}

export function campaignMoney(input: {
  orders: CampaignOrder[];
  /** Clients of won leads on the campaign's board. Any with a paid or fully refunded order are dropped. */
  offlineConverts: number[];
  /** Those clients' payments (any method, any date); filtered here. */
  offlinePayments: ConvertPayment[];
  window: CampaignWindow;
  /** Payment rows written for any offer order (any campaign). */
  orderPaymentIds?: Iterable<number>;
}): CampaignMoney {
  const saleOrders = input.orders.filter(isSale);
  const buyers = new Set<number>();
  let anonymousBuyers = 0;
  for (const o of saleOrders) {
    if (o.clientId == null) anonymousBuyers++;
    else buyers.add(o.clientId);
  }
  const offline = offlineConvertIds(input.orders, input.offlineConverts);
  const offlineSet = new Set(offline);

  const owned = new Set<number>(input.orderPaymentIds ?? []);
  for (const o of input.orders) if (o.paymentId != null) owned.add(o.paymentId);

  const orderCash = saleOrders.reduce((s, o) => s + orderKeptCents(o), 0);
  const offlineCash = input.offlinePayments
    .filter(
      (p) =>
        offlineSet.has(p.clientId) &&
        !owned.has(p.id) &&
        !isOnlineOfferPayment(p) &&
        isRevenueMethod(p.method) &&
        inDublinDays(p.atMs, input.window.startIso, input.window.endIso),
    )
    .reduce((s, p) => s + Math.round(p.amountEur * 100), 0);

  return {
    sales: saleOrders.length + offline.length,
    converts: buyers.size + anonymousBuyers + offline.length,
    cashCents: orderCash + offlineCash,
    offlineConverts: offline,
    buyerClientIds: [...buyers],
  };
}

/**
 * People who came in through the campaign: its leads, less Inbox-only rows
 * and unfinished checkouts (a checkout card whose client went on to buy does
 * count). One person with several cards, or a buyer with an earlier lead,
 * counts once. A buyer with no card on the board still counts.
 */
export function campaignLeadCount(rows: CampaignLeadRow[], buyerClientIds: Iterable<number>): number {
  const buyers = new Set(buyerClientIds);
  const people = new Set<string>();
  for (const r of rows) {
    if (r.inboxOnly) continue;
    if (r.source === "checkout" && !(r.clientId != null && buyers.has(r.clientId))) continue;
    people.add(r.clientId != null ? `c:${r.clientId}` : `l:${r.id}`);
  }
  for (const id of buyers) people.add(`c:${id}`);
  return people.size;
}

/** Monthly price of converts' active memberships that started in the window. */
export function convertMrrCents(memberships: MembershipRow[], window: CampaignWindow): number {
  return memberships
    .filter((m) => {
      if (m.status !== "active" || !m.startDate) return false;
      const d = m.startDate.slice(0, 10);
      return d >= window.startIso && d <= window.endIso;
    })
    .reduce((s, m) => s + m.priceCents, 0);
}
