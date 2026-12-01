/**
 * Pure: what a gift voucher typed at the desk pays towards this booking.
 * The same sum the server does in lib/vouchers/redeem (voucherUseAtBooking):
 * a money voucher up to its balance; a treatment voucher the session price up
 * to the treatment's listed price, and only for that treatment.
 */
import { firstNamesCompatible } from "@/lib/people/samePersonModel";

/** GET /api/vouchers/<code> */
export interface VoucherLookupResponse {
  ok: boolean;
  empty?: boolean;
  cancelled?: boolean;
  expired?: boolean;
  kind?: "amount" | "treatment";
  balanceEur?: number;
  therapyId?: number | null;
  therapyName?: string | null;
  recipientName?: string | null;
  expiryDate?: string;
}

export type VoucherInfo =
  | { state: "idle" | "invalid" | "empty" | "cancelled" }
  | {
      state: "valid";
      kind: "amount" | "treatment";
      balance: number;
      therapyId: number | null;
      therapyName: string | null;
      recipientName: string | null;
      expiryDate: string;
      expired: boolean;
    };

export function voucherInfoFrom(d: VoucherLookupResponse): VoucherInfo {
  if (!d.ok) return { state: "invalid" };
  if (d.cancelled) return { state: "cancelled" };
  if (d.empty) return { state: "empty" };
  return {
    state: "valid",
    kind: d.kind === "treatment" ? "treatment" : "amount",
    balance: d.balanceEur ?? 0,
    therapyId: d.therapyId ?? null,
    therapyName: d.therapyName ?? null,
    recipientName: d.recipientName ?? null,
    expiryDate: d.expiryDate ?? "",
    expired: d.expired === true,
  };
}

export interface VoucherCoverage {
  /** Euros the voucher pays towards this session. */
  covers: number;
  /** A treatment voucher for some other treatment. */
  wrongTreatment: boolean;
  /** A treatment voucher whose treatment has no listed price: the server refuses it. */
  noPrice: boolean;
  /** The voucher pays part; the rest needs a second payment method. */
  needsSplit: boolean;
}

export function voucherCoverage(info: VoucherInfo, therapyId: number | null, price: number, listPrice: number): VoucherCoverage {
  if (info.state !== "valid") return { covers: 0, wrongTreatment: false, noPrice: false, needsSplit: false };
  const wrongTreatment = info.kind === "treatment" && info.therapyId !== therapyId;
  const covers = info.kind === "treatment" ? (wrongTreatment ? 0 : Math.min(price, listPrice)) : Math.min(info.balance, price);
  const noPrice = info.kind === "treatment" && !wrongTreatment && covers <= 0;
  const needsSplit = !wrongTreatment && !noPrice && price > 0 && covers < price;
  return { covers, wrongTreatment, noPrice, needsSplit };
}

/** GET /api/vouchers?clientId=<id>: one of the client's vouchers, by their record or their phone. */
export interface ClientVoucherOption {
  code: string;
  kind: "amount" | "treatment";
  therapyName: string | null;
  recipientName: string | null;
  /** For display, or null. */
  recipientPhone: string | null;
  /** Who bought it: shown when it has no recipient. */
  purchaserName: string;
  balanceEur: number;
  expiryDate: string;
  expired: boolean;
  matchedBy: "client" | "phone";
}

/**
 * What staff see for a client's voucher: what it pays, who it is for (or who
 * bought it, when it has no recipient) and how it was found. `warn` is set
 * when it is for someone whose first name is not the client's (a household
 * sharing a phone): "For Aoife, not Mary".
 */
export function clientVoucherLines(
  v: ClientVoucherOption,
  euro: (n: number) => string,
  clientFirstName?: string | null,
): { name: string; sub: string; warn: string | null } {
  const what = v.kind === "treatment" ? `One ${v.therapyName ?? "session"}` : `${euro(v.balanceEur)} left`;
  const forWhom = v.recipientName ? `For ${v.recipientName}` : `Bought by ${v.purchaserName}`;
  const who = [forWhom, v.recipientPhone, v.matchedBy === "phone" ? "found by phone" : null].filter(Boolean).join(" · ");
  const when = v.expired ? `past its date (${v.expiryDate})` : `use by ${v.expiryDate}`;
  const first = (clientFirstName ?? "").trim();
  const recipientFirst = (v.recipientName ?? "").trim().split(/\s+/)[0] ?? "";
  const warn = v.recipientName && first && !firstNamesCompatible(recipientFirst, first) ? `For ${v.recipientName}, not ${first}` : null;
  return { name: `${v.code} · ${what}`, sub: [who, when].filter(Boolean).join(" · "), warn };
}
