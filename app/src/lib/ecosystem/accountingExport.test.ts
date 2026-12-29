// Run: npm test -- src/lib/ecosystem/accountingExport.test.ts
import assert from "node:assert/strict";

import {
  exportPayrollCsv,
  exportQuickBooksCsv,
  exportXeroInvoicesCsv,
  splitGrossToNetAndTax,
} from "./accountingExport";

// 1. Exact VAT split math
assert.deepEqual(splitGrossToNetAndTax(12300, 2300), { netCents: 10000, taxCents: 2300 });
assert.deepEqual(splitGrossToNetAndTax(8000, 0), { netCents: 8000, taxCents: 0 });

const sample = [
  {
    receiptNumber: "INV-2026-0041",
    dateIso: "2026-12-01",
    customerName: "Aoife Walsh",
    customerEmail: "aoife@example.ie",
    description: "6-Week Reformer, Core & Mobility Pack",
    grossCents: 12300,
    taxRateBp: 2300,
    currency: "EUR",
  },
];

// 2. Xero CSV formatting & comma quoting
const xero = exportXeroInvoicesCsv(sample);
const xeroLines = xero.split("\n");
assert.equal(xeroLines.length, 2);
assert.ok(xeroLines[0]!.startsWith("*ContactName,EmailAddress,*InvoiceNumber"));
assert.ok(xeroLines[1]!.includes('"6-Week Reformer, Core & Mobility Pack"'));
assert.ok(xeroLines[1]!.includes("100.00"));
assert.ok(xeroLines[1]!.includes("23.00"));

// 3. QuickBooks CSV formatting
const qbo = exportQuickBooksCsv(sample);
assert.equal(qbo.split("\n").length, 2);
assert.ok(qbo.includes("INV-2026-0041"));
assert.ok(qbo.includes("Studio Services"));

// 4. Payroll CSV formatting (BrightPay / Xero Payroll)
const payrollCsv = exportPayrollCsv(
  [
    {
      name: "DJ Nolan",
      payType: "per_session",
      payRateCents: 3500,
      sessions: 14,
      hours: 14,
      hoursFrom: "classes",
      grossCents: 49000,
    },
  ],
  "2026-12-01",
  "2026-12-31",
);
assert.equal(payrollCsv.split("\n").length, 2);
assert.ok(payrollCsv.includes("DJ Nolan,per_session,35.00,14,14.0,classes,490.00,EUR,2026-12-01,2026-12-31"));

console.log("accountingExport.test.ts: all checks passed.");
