/**
 * Pure: the words for a payment row that spent something bought earlier (a
 * prepaid session or a gift voucher), so staff see what was used and how it
 * was paid for instead of "PACKAGE EUR 0.00". No DB, no server-only.
 */

/** How the package or voucher was paid for: "online", a desk method, or unknown (null). */
export type PaidHow = "online" | "cash" | "card" | "bank_transfer" | null;

export interface RedemptionLine {
  /** The method column: "Prepaid session" or "Gift voucher". */
  method: string;
  /** What was used and how it was paid for: "Black Friday: Lymphatic drainage, EUR 64 paid online 29 Nov". */
  detail: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-29" -> "29 Nov". "" when the date cannot be read. */
export function shortDay(ymd: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? "");
  if (!m) return "";
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month}` : "";
}

/** "€64" for whole euros, "€64.50" otherwise. */
export function euroShort(amount: number): string {
  const n = Math.round((amount ?? 0) * 100) / 100;
  return Number.isInteger(n) ? `€${n}` : `€${n.toFixed(2)}`;
}

function howPaid(how: PaidHow): string {
  switch (how) {
    case "online":
      return "paid online";
    case "cash":
      return "paid in cash";
    case "card":
      return "paid by card";
    case "bank_transfer":
      return "paid by bank transfer";
    default:
      return "paid";
  }
}

/** "€64 paid online 29 Nov": the price, how it was paid for and the day. */
export function paidClause(amount: number, how: PaidHow, purchaseDate: string | null | undefined): string {
  const day = shortDay(purchaseDate);
  return `${euroShort(amount)} ${howPaid(how)}${day ? ` ${day}` : ""}`;
}

/** A prepaid session spent from a package. A payment with no package row still reads as a prepaid session. */
export function packageRedemption(pkg: { name: string; pricePaidEur: number; purchaseDate: string; how: PaidHow } | null): RedemptionLine {
  return {
    method: "Prepaid session",
    detail: pkg ? `${pkg.name}, ${paidClause(pkg.pricePaidEur, pkg.how, pkg.purchaseDate)}` : "",
  };
}

/** The last four characters of a voucher code, for "Gift voucher ending 1234". */
export function codeEnding(code: string | null | undefined): string {
  const c = (code ?? "").trim();
  return c.length > 4 ? c.slice(-4) : c;
}

/** A gift voucher spent on a booking or package. */
export function voucherRedemption(v: { code: string; valueEur: number; purchaseDate: string; how: PaidHow } | null): RedemptionLine {
  return {
    method: "Gift voucher",
    detail: v ? `Gift voucher ending ${codeEnding(v.code)}, ${paidClause(v.valueEur, v.how, v.purchaseDate)}` : "",
  };
}

/** The one-line form: "Prepaid session · Black Friday: ..." (just the method when there is no detail). */
export function redemptionText(l: RedemptionLine): string {
  return l.detail ? `${l.method} · ${l.detail}` : l.method;
}
