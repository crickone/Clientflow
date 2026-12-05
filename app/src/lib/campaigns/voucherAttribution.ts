import { dublinDay } from "@/lib/cashModel";
import { inDublinDays } from "@/lib/money/receivedModel";

export interface VoucherCampaignWindow {
  startIso: string;
  endIso: string;
}

export interface VoucherOrderLike {
  id: number;
  status: string;
  valueCents: number;
  buyerEmail: string;
  buyerPhone: string | null;
  createdAt: number;
  paidAt: number | null;
}

function isVoucherStoreUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let pathname = trimmed;
  try {
    pathname = new URL(trimmed, "https://placeholder.invalid").pathname;
  } catch {
    pathname = trimmed.split(/[?#]/)[0] ?? "";
  }
  const clean = pathname.replace(/\/+$/, "").toLowerCase();
  return clean === "/vouchers" || /^\/site\/[^/]+\/vouchers$/.test(clean);
}

/**
 * Inspect linked `ad_campaigns.spec` JSON strings and return true when any
 * ad in those linked ad campaigns sends traffic directly to the online
 * gift voucher store (`/vouchers`). Pure, never throws on malformed JSON.
 */
export function adSpecsTargetVouchers(specs: Array<string | null | undefined>): boolean {
  for (const raw of specs) {
    if (!raw || typeof raw !== "string") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const obj = parsed as Record<string, unknown>;
    if (isVoucherStoreUrl(obj.linkUrl)) return true;

    const adSets = Array.isArray(obj.adSets) ? obj.adSets : [];
    for (const adSet of adSets) {
      if (!adSet || typeof adSet !== "object") continue;
      const ads = Array.isArray((adSet as Record<string, unknown>).ads)
        ? ((adSet as Record<string, unknown>).ads as unknown[])
        : [];
      for (const ad of ads) {
        if (!ad || typeof ad !== "object") continue;
        const adObj = ad as Record<string, unknown>;
        if (isVoucherStoreUrl(adObj.linkUrl)) return true;
        const creative = adObj.creative;
        if (creative && typeof creative === "object" && isVoucherStoreUrl((creative as Record<string, unknown>).linkUrl)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Irish-day window for attributing shared `/vouchers` store traffic & paid
 * voucher orders to a voucher-store campaign.
 *
 * Starts on the earlier of `createdAt` or `startsOn` (so ads launched the
 * evening before `startsOn` still capture that launch day's clicks & sales),
 * and ends strictly on `endsOn` (or today if open-ended) so back-to-back
 * seasonal voucher pushes never double-count each other.
 */
export function voucherAttributionWindow(
  c: { startsOn: string | null; endsOn: string | null; createdAt: Date | number },
  nowMs: number,
): VoucherCampaignWindow {
  const createdMs = typeof c.createdAt === "number" ? c.createdAt : c.createdAt.getTime();
  const createdIso = dublinDay(createdMs);
  const startsIso = c.startsOn ? c.startsOn.slice(0, 10) : null;
  const startIso = startsIso && startsIso < createdIso ? startsIso : createdIso;
  const endIso = c.endsOn ? c.endsOn.slice(0, 10) : dublinDay(nowMs);
  return { startIso, endIso: endIso < startIso ? startIso : endIso };
}

/** Keep paid voucher orders whose payment (or creation) landed in the Irish-day window. */
export function filterVoucherOrdersInWindow<T extends VoucherOrderLike>(
  orders: T[],
  window: VoucherCampaignWindow,
): T[] {
  return orders.filter((o) => {
    if (o.status !== "paid" || o.valueCents <= 0) return false;
    const atMs = o.paidAt ?? o.createdAt;
    return inDublinDays(atMs, window.startIso, window.endIso);
  });
}

/**
 * Count distinct buyers among paid voucher orders that didn't match an
 * existing clinic client row and don't already have a card on the campaign's
 * Leads board (deduped by lowercased email).
 */
export function countAnonymousVoucherBuyers(
  orders: Array<{ id: number; buyerEmail: string; clientId: number | null }>,
  existingBoardEmails?: Iterable<string>,
): number {
  const onBoard = new Set<string>();
  if (existingBoardEmails) {
    for (const raw of existingBoardEmails) {
      const e = raw.trim().toLowerCase();
      if (e) onBoard.add(e);
    }
  }
  const keys = new Set<string>();
  for (const o of orders) {
    if (o.clientId != null) continue;
    const email = o.buyerEmail.trim().toLowerCase();
    if (email && onBoard.has(email)) continue;
    keys.add(email ? `e:${email}` : `o:${o.id}`);
  }
  return keys.size;
}
