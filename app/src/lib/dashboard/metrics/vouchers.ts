/**
 * Pure Gift Vouchers dashboard metrics: bought vs redeemed, live liability,
 * redemption rate, channel split, status breakdown, and chronological activity.
 *
 * Zero DB / server imports so every calculation is unit-tested in Node.
 */
import { bucketIndex, pct, type Bucket } from "./stats";

export type VoucherChannel = "desk" | "online";

export interface VoucherSaleEvent {
  id: string;
  voucherId: number | null;
  code: string | null;
  atMs: number;
  amountCents: number;
  channel: VoucherChannel;
  buyerName: string;
  recipientName: string | null;
  itemLabel: string;
}

export interface VoucherRedemptionEvent {
  id: string;
  voucherId: number;
  code: string | null;
  atMs: number;
  amountCents: number;
  personName: string;
  clientId: number | null;
  detail: string;
}

export interface VoucherStandingRow {
  id: number;
  code: string;
  valueCents: number;
  balanceCents: number;
  isRedeemed: boolean;
  expiryDate: string;
  source: "staff" | "online";
}

export interface VoucherPeriodSummary {
  boughtCents: number;
  boughtCount: number;
  deskBoughtCents: number;
  deskBoughtCount: number;
  onlineBoughtCents: number;
  onlineBoughtCount: number;
  redeemedCents: number;
  redeemedCount: number;
  netChangeCents: number;
}

export function summarizeVoucherPeriod(
  sales: readonly VoucherSaleEvent[],
  redemptions: readonly VoucherRedemptionEvent[],
): VoucherPeriodSummary {
  let boughtCents = 0;
  let deskBoughtCents = 0;
  let deskBoughtCount = 0;
  let onlineBoughtCents = 0;
  let onlineBoughtCount = 0;
  for (const s of sales) {
    if (s.amountCents <= 0) continue;
    boughtCents += s.amountCents;
    if (s.channel === "online") {
      onlineBoughtCents += s.amountCents;
      onlineBoughtCount++;
    } else {
      deskBoughtCents += s.amountCents;
      deskBoughtCount++;
    }
  }

  let redeemedCents = 0;
  let redeemedCount = 0;
  for (const r of redemptions) {
    if (r.amountCents <= 0) continue;
    redeemedCents += r.amountCents;
    redeemedCount++;
  }

  return {
    boughtCents,
    boughtCount: deskBoughtCount + onlineBoughtCount,
    deskBoughtCents,
    deskBoughtCount,
    onlineBoughtCents,
    onlineBoughtCount,
    redeemedCents,
    redeemedCount,
    netChangeCents: boughtCents - redeemedCents,
  };
}

export interface VoucherStatusBucket {
  key: "open" | "partial" | "redeemed" | "expired";
  label: string;
  count: number;
  valueCents: number;
}

export interface VoucherStandingSummary {
  issuedCents: number;
  issuedCount: number;
  redeemedAllTimeCents: number;
  redemptionRatePct: number | null;
  outstandingCents: number;
  openCount: number;
  expiredUnusedCents: number;
  expiredCount: number;
  statusBuckets: VoucherStatusBucket[];
}

export function summarizeVoucherStanding(
  vouchers: readonly VoucherStandingRow[],
  todayIso: string,
): VoucherStandingSummary {
  let issuedCents = 0;
  let redeemedAllTimeCents = 0;
  let outstandingCents = 0;
  let openCount = 0;
  let expiredUnusedCents = 0;
  let expiredCount = 0;

  let unusedOpenCount = 0;
  let unusedOpenCents = 0;
  let partialCount = 0;
  let partialRemainingCents = 0;
  let fullyRedeemedCount = 0;
  let fullyRedeemedCents = 0;

  for (const v of vouchers) {
    if (v.valueCents <= 0) continue;
    const balance = Math.max(0, Math.min(v.valueCents, v.balanceCents));
    const used = v.isRedeemed ? v.valueCents : Math.max(0, v.valueCents - balance);
    const remaining = v.isRedeemed ? 0 : balance;
    const expired = !v.isRedeemed && remaining > 0 && v.expiryDate < todayIso;

    issuedCents += v.valueCents;
    redeemedAllTimeCents += used;

    if (remaining === 0) {
      fullyRedeemedCount++;
      fullyRedeemedCents += v.valueCents;
    } else if (expired) {
      expiredCount++;
      expiredUnusedCents += remaining;
    } else if (used > 0) {
      openCount++;
      outstandingCents += remaining;
      partialCount++;
      partialRemainingCents += remaining;
    } else {
      openCount++;
      outstandingCents += remaining;
      unusedOpenCount++;
      unusedOpenCents += remaining;
    }
  }

  const rawBuckets: VoucherStatusBucket[] = [
    { key: "open", label: "Open (unused)", count: unusedOpenCount, valueCents: unusedOpenCents },
    { key: "partial", label: "Partially used (balance left)", count: partialCount, valueCents: partialRemainingCents },
    { key: "redeemed", label: "Fully redeemed", count: fullyRedeemedCount, valueCents: fullyRedeemedCents },
    { key: "expired", label: "Expired unused", count: expiredCount, valueCents: expiredUnusedCents },
  ];
  const statusBuckets = rawBuckets.filter((b) => b.count > 0 || b.valueCents > 0);

  return {
    issuedCents,
    issuedCount: vouchers.filter((v) => v.valueCents > 0).length,
    redeemedAllTimeCents,
    redemptionRatePct: pct(redeemedAllTimeCents, issuedCents),
    outstandingCents,
    openCount,
    expiredUnusedCents,
    expiredCount,
    statusBuckets,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function boughtVsRedeemedByBucket(
  sales: readonly VoucherSaleEvent[],
  redemptions: readonly VoucherRedemptionEvent[],
  buckets: readonly Bucket[],
): { label: string; Bought: number; Redeemed: number }[] {
  const out = buckets.map((b) => ({ label: b.label, Bought: 0, Redeemed: 0 }));
  for (const s of sales) {
    if (s.amountCents <= 0) continue;
    const i = bucketIndex(buckets as Bucket[], s.atMs);
    if (i >= 0) out[i].Bought += s.amountCents / 100;
  }
  for (const r of redemptions) {
    if (r.amountCents <= 0) continue;
    const i = bucketIndex(buckets as Bucket[], r.atMs);
    if (i >= 0) out[i].Redeemed += r.amountCents / 100;
  }
  return out.map((r) => ({ label: r.label, Bought: round2(r.Bought), Redeemed: round2(r.Redeemed) }));
}

export function voucherSalesByChannel(
  sales: readonly VoucherSaleEvent[],
): { key: VoucherChannel; label: string; cents: number; count: number }[] {
  let deskCents = 0;
  let deskCount = 0;
  let onlineCents = 0;
  let onlineCount = 0;
  for (const s of sales) {
    if (s.amountCents <= 0) continue;
    if (s.channel === "online") {
      onlineCents += s.amountCents;
      onlineCount++;
    } else {
      deskCents += s.amountCents;
      deskCount++;
    }
  }
  return [
    { key: "desk" as const, label: "Sold at desk", cents: deskCents, count: deskCount },
    { key: "online" as const, label: "Online store", cents: onlineCents, count: onlineCount },
  ]
    .filter((r) => r.cents > 0)
    .sort((a, b) => b.cents - a.cents);
}

export interface VoucherActivityRow {
  id: string;
  kind: "bought" | "redeemed";
  atMs: number;
  code: string | null;
  personName: string;
  clientId: number | null;
  detail: string;
  amountCents: number;
}

export function mergeVoucherActivity(
  sales: readonly VoucherSaleEvent[],
  redemptions: readonly VoucherRedemptionEvent[],
  limit = 15,
): VoucherActivityRow[] {
  const rows: VoucherActivityRow[] = [
    ...sales
      .filter((s) => s.amountCents > 0)
      .map((s): VoucherActivityRow => ({
        id: s.id,
        kind: "bought",
        atMs: s.atMs,
        code: s.code,
        personName: s.buyerName,
        clientId: null,
        detail: [
          s.itemLabel,
          s.recipientName ? `for ${s.recipientName}` : null,
          s.channel === "online" ? "Online store" : "Desk",
        ]
          .filter(Boolean)
          .join(" · "),
        amountCents: s.amountCents,
      })),
    ...redemptions
      .filter((r) => r.amountCents > 0)
      .map((r): VoucherActivityRow => ({
        id: r.id,
        kind: "redeemed",
        atMs: r.atMs,
        code: r.code,
        personName: r.personName,
        clientId: r.clientId,
        detail: r.detail,
        amountCents: r.amountCents,
      })),
  ];
  return rows.sort((a, b) => b.atMs - a.atMs || b.id.localeCompare(a.id)).slice(0, limit);
}
