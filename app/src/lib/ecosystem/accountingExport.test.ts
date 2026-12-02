// Run: npm test -- src/lib/ecosystem/accountingExport.test.ts
import assert from "node:assert/strict";

import {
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

console.log("accountingExport.test.ts: all checks passed.");
