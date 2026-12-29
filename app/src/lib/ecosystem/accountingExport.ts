/**
 * Xero & QuickBooks Online Accounting CSV Exporter.
 * Pure, RFC-4180 compliant formatting with exact Net / Tax / Gross math.
 */

export interface LedgerReceiptRow {
  receiptNumber: string;
  dateIso: string; // YYYY-MM-DD
  customerName: string;
  customerEmail?: string | null;
  description: string;
  grossCents: number;
  taxRateBp: number; // e.g. 2300 for 23% VAT, 0 for VAT-exempt clinical care
  currency: string;
  accountCode?: string;
}

function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function splitGrossToNetAndTax(
  grossCents: number,
  taxRateBp: number,
): { netCents: number; taxCents: number } {
  if (!Number.isFinite(taxRateBp) || taxRateBp <= 0) {
    return { netCents: grossCents, taxCents: 0 };
  }
  const netCents = Math.round((grossCents * 10_000) / (10_000 + taxRateBp));
  return { netCents, taxCents: grossCents - netCents };
}

function fmt2(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Generate Xero Sales Invoice import CSV. */
export function exportXeroInvoicesCsv(
  rows: readonly LedgerReceiptRow[],
  defaultAccountCode = "200",
): string {
  const header = [
    "*ContactName",
    "EmailAddress",
    "*InvoiceNumber",
    "*InvoiceDate",
    "*DueDate",
    "*Description",
    "*Quantity",
    "*UnitAmount",
    "*AccountCode",
    "*TaxType",
    "TaxAmount",
    "Currency",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    const { netCents, taxCents } = splitGrossToNetAndTax(r.grossCents, r.taxRateBp);
    const taxType = r.taxRateBp > 0 ? `Standard (${(r.taxRateBp / 100).toFixed(1)}%)` : "Tax Exempt";
    lines.push(
      [
        r.customerName,
        r.customerEmail ?? "",
        r.receiptNumber,
        r.dateIso,
        r.dateIso,
        r.description,
        1,
        fmt2(netCents),
        r.accountCode ?? defaultAccountCode,
        taxType,
        fmt2(taxCents),
        r.currency.toUpperCase(),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

/** Generate QuickBooks Online Invoice import CSV. */
export function exportQuickBooksCsv(rows: readonly LedgerReceiptRow[]): string {
  const header = [
    "*InvoiceNo",
    "*Customer",
    "*InvoiceDate",
    "*DueDate",
    "Item(Product/Service)",
    "ItemDescription",
    "ItemQuantity",
    "ItemRate",
    "*ItemAmount",
    "TaxAmount",
    "Currency",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    const { netCents, taxCents } = splitGrossToNetAndTax(r.grossCents, r.taxRateBp);
    lines.push(
      [
        r.receiptNumber,
        r.customerName,
        r.dateIso,
        r.dateIso,
        "Studio Services",
        r.description,
        1,
        fmt2(netCents),
        fmt2(netCents),
        fmt2(taxCents),
        r.currency.toUpperCase(),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

export interface PayrollExportRow {
  name: string;
  payType: "per_session" | "per_hour" | "fixed";
  payRateCents: number;
  sessions: number;
  hours: number;
  hoursFrom: "rota" | "classes";
  grossCents: number;
}

/** Generate BrightPay / Xero Payroll hours & gross-pay summary CSV for a pay period. */
export function exportPayrollCsv(
  rows: readonly PayrollExportRow[],
  periodStart: string,
  periodEnd: string,
  currency = "EUR",
): string {
  const header = [
    "StaffMember",
    "PayType",
    "Rate",
    "ClassesTaught",
    "Hours",
    "HoursSource",
    "GrossPay",
    "Currency",
    "PeriodStart",
    "PeriodEnd",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.name,
        r.payType,
        fmt2(r.payRateCents),
        r.sessions,
        r.hours.toFixed(1),
        r.hoursFrom,
        fmt2(r.grossCents),
        currency.toUpperCase(),
        periodStart,
        periodEnd,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}
