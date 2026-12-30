/**
 * Receipts, pure (no DB, no server imports; tested in receipts.test.ts).
 *
 * A receipt is for money received: a cash, card or bank transfer payment, an
 * online offer order, an online voucher order or a gift voucher sold at the
 * desk. A voucher or package used to pay for a booking or a package is not
 * money received (it was paid for when it was sold), so it gets no receipt.
 */

import {
  DEFAULT_REGION,
  formatCurrencyCents,
  formatLocalLongDay,
  formatLocalShortDay,
  localDateIso,
  localYearOf as regionLocalYearOf,
} from "@/lib/locale/region";

export type ReceiptSource =
  | { kind: "payment"; id: number }
  | { kind: "offer_order"; id: number }
  | { kind: "voucher_order"; id: number }
  | { kind: "gift_voucher"; id: number };

/**
 * paid = all of it kept; part_refunded = some refunded; refunded = all of it;
 * cancelled = the gift voucher sold was cancelled (desk or online);
 * void = the payment was removed (a cancelled booking, a deleted client).
 */
export type ReceiptState = "paid" | "part_refunded" | "refunded" | "cancelled" | "void";

export interface ReceiptLine {
  description: string;
  /** Extra detail under the description, e.g. "10 sessions of HBOT". */
  detail: string | null;
  /** YYYY-MM-DD: the treatment date for an appointment, else the date paid. */
  date: string;
  /** The therapist or practitioner, when the booking records one. */
  practitioner: string | null;
  amountCents: number;
}

export interface ReceiptBusiness {
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
}

export interface ReceiptView {
  id: number;
  number: string;
  /** When the receipt number was issued (ms). */
  issuedAt: number;
  /** When the money was paid (ms). */
  paidAt: number;
  business: ReceiptBusiness;
  clientName: string;
  clientId: number | null;
  lines: ReceiptLine[];
  /** Refunds, shown as credit lines (positive cents, printed as minus). */
  credits: { description: string; amountCents: number }[];
  /** Plain notes under the lines, e.g. a gift voucher applied to the same booking. */
  notes: string[];
  method: string;
  /** What was paid before any refund. */
  totalCents: number;
  /** What was kept: total less refunds (0 when refunded, cancelled or void). */
  netCents: number;
  state: ReceiptState;
  source: ReceiptSource;
  /** Regional currency & formatting metadata (defaults to EUR / en-IE when omitted). */
  currency?: string;
  locale?: string;
  timeZone?: string;
}

/** R-000123 from the receipt's sequence number. */
export function formatReceiptNumber(seq: number): string {
  return `R-${String(seq).padStart(6, "0")}`;
}

/** The file a receipt downloads as: R-000123.pdf. */
export function receiptFileName(number: string): string {
  return `${number.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}

export function methodLabel(method: string): string {
  switch (method) {
    case "cash":
      return "Cash";
    case "card":
      return "Card";
    case "bank_transfer":
      return "Bank transfer";
    case "voucher":
      return "Gift voucher";
    case "package":
      return "Prepaid package";
    case "online_card":
      return "Card (online)";
    case "desk":
      return "Paid at the desk";
    default:
      return method ? method.replace(/_/g, " ") : "Not recorded";
  }
}

export const STATE_LABEL: Record<ReceiptState, string> = {
  paid: "Paid",
  part_refunded: "Part refunded",
  refunded: "Refunded",
  cancelled: "Cancelled",
  void: "Void",
};

/** The receipt's state from what was paid and what was refunded. */
export function refundState(totalCents: number, refundedCents: number, fullyRefunded: boolean): ReceiptState {
  if (fullyRefunded || (totalCents > 0 && refundedCents >= totalCents)) return "refunded";
  if (refundedCents > 0) return "part_refunded";
  return "paid";
}

/** What was kept: nothing for a refunded, cancelled or void receipt. */
export function netCents(totalCents: number, refundedCents: number, state: ReceiptState): number {
  if (state === "refunded" || state === "cancelled" || state === "void") return 0;
  return Math.max(0, totalCents - refundedCents);
}

/** "€1,234.50" or "£1,234.50" using the tenant's regional currency & locale. */
export function formatCents(cents: number, currency = "EUR", locale?: string): string {
  return formatCurrencyCents(cents, currency, locale, { alwaysShowDecimals: true });
}

/** "12 March 2026" from YYYY-MM-DD (in the tenant's locale). */
export function formatLongDay(iso: string, locale = DEFAULT_REGION.locale): string {
  return formatLocalLongDay(iso, locale);
}

/** "12 Mar 2026" from YYYY-MM-DD (in the tenant's locale). */
export function formatShortDay(iso: string, locale = DEFAULT_REGION.locale): string {
  return formatLocalShortDay(iso, locale);
}

/** The local calendar day (YYYY-MM-DD) of an instant in `timeZone` (defaults to Europe/Dublin). */
export function localDayOf(ms: number, timeZone = DEFAULT_REGION.timeZone): string {
  return localDateIso(ms, timeZone);
}

/** The local calendar year of an instant in `timeZone` (defaults to Europe/Dublin). */
export function localYearOf(ms: number, timeZone = DEFAULT_REGION.timeZone): number {
  return regionLocalYearOf(ms, timeZone);
}

/** The Irish calendar day (YYYY-MM-DD) of an instant. */
export function dublinDayOf(ms: number): string {
  return localDayOf(ms, DEFAULT_REGION.timeZone);
}

/** The Irish calendar year of an instant. */
export function dublinYearOf(ms: number): number {
  return localYearOf(ms, DEFAULT_REGION.timeZone);
}

/** A year filter from a query string: a 4-digit year, or null for all years. */
export function parseYear(raw: string | null | undefined): number | null {
  if (!raw || raw === "all") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : null;
}

/** The zip of a client's receipts: "receipts-2026.zip", "receipts.zip". */
export function zipFileName(clientName: string, year: number | null): string {
  const who = clientName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `${["receipts", who, year ? String(year) : ""].filter(Boolean).join("-")}.zip`;
}

/** A voucher code on a receipt: only its last 4 characters ("Voucher ending 7QK2"), since the code spends like cash. */
export function voucherEnding(code: string): string {
  const tail = code.replace(/[^A-Za-z0-9]/g, "").slice(-4).toUpperCase();
  return tail ? `Voucher ending ${tail}` : "";
}

/** A source as one key, for maps. */
export function sourceKey(s: ReceiptSource): string {
  return `${s.kind}:${s.id}`;
}

export interface LedgerSummaryInput {
  amountCents: number;
  refundedCents: number;
  state: ReceiptState;
  isRevenue: boolean;
  receipt: { id: number; number: string } | null;
  emailedAt: number | null;
  issuable: boolean;
}

export interface LedgerSummary {
  grossCents: number;
  refundedCents: number;
  netCents: number;
  totalCount: number;
  issuedCount: number;
  emailedCount: number;
  unissuedCount: number;
}

/** Summarise a slice of ledger rows without double-counting voucher/package redemptions. */
export function ledgerSummary(rows: readonly LedgerSummaryInput[]): LedgerSummary {
  let grossCents = 0;
  let refundedCents = 0;
  let net = 0;
  let issuedCount = 0;
  let emailedCount = 0;
  let unissuedCount = 0;
  for (const r of rows) {
    if (r.isRevenue && r.state !== "void" && r.state !== "cancelled") {
      grossCents += r.amountCents;
      const kept = netCents(r.amountCents, r.refundedCents, r.state);
      net += kept;
      refundedCents += Math.max(0, r.amountCents - kept);
    }
    if (r.receipt) {
      issuedCount += 1;
      if (r.emailedAt != null) emailedCount += 1;
    } else if (r.issuable) {
      unissuedCount += 1;
    }
  }
  return {
    grossCents,
    refundedCents,
    netCents: net,
    totalCount: rows.length,
    issuedCount,
    emailedCount,
    unissuedCount,
  };
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export interface LedgerCsvRow {
  date: string;
  receiptNumber: string;
  clientName: string;
  clientEmail: string;
  what: string;
  method: string;
  amountCents: number;
  refundedCents: number;
  state: ReceiptState;
  stateLabel: string;
  emailedDate: string | null;
}

/** Serialize ledger rows into a spreadsheet-safe CSV for bookkeepers. */
export function ledgerCsv(rows: readonly LedgerCsvRow[], currency = "EUR"): string {
  const cur = currency.toUpperCase();
  const header = [
    "Date",
    "Receipt",
    "Client",
    "Email",
    "Description",
    "Method",
    `Amount (${cur})`,
    `Refunded (${cur})`,
    `Net (${cur})`,
    "Status",
    "Receipt emailed",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    const kept = netCents(r.amountCents, r.refundedCents, r.state);
    const eur = (c: number) => (c / 100).toFixed(2);
    lines.push(
      [
        csvCell(r.date),
        csvCell(r.receiptNumber),
        csvCell(r.clientName),
        csvCell(r.clientEmail),
        csvCell(r.what),
        csvCell(r.method),
        eur(r.amountCents),
        eur(Math.max(0, r.amountCents - kept)),
        eur(kept),
        csvCell(r.stateLabel),
        csvCell(r.emailedDate ?? "No"),
      ].join(","),
    );
  }
  return lines.join("\r\n");
}
