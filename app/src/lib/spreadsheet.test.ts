// Run: npm test -- src/lib/spreadsheet.test.ts
import assert from "node:assert/strict";
import * as XLSX from "xlsx";

import { mapRow, suggestCustomFieldColumns, suggestMapping } from "./memberImport";
import { parseUploadedSpreadsheet, tabularToCsv } from "./spreadsheet";

// Build an in-memory .xls-style workbook with a banner title row, blank row,
// real header row (single Name column + extra FB form columns), and Excel-escaped phone.
const wb = XLSX.utils.book_new();
const ws = XLSX.utils.aoa_to_sheet([
  ["Clients\nOptimal Health At Inspire Ltd\nReport date: 2026-12-07 14:44:31", "", "", "", "", "", "", ""],
  ["", "", "", "", "", "", "", ""],
  [
    "Name",
    "E-mail",
    "Phone",
    "Pain Scale",
    "Any medical issues we should know about? ",
    "Reason for treatment",
    "How did you hear about us?",
    "Source",
    "",
  ],
  [
    "Abbie Moloney",
    "abbiemoloney13@gmail.com",
    "'+353873362655",
    " 3",
    " If YES, please let us know.",
    " massage and infra",
    " Facebook",
    "Web",
    "",
  ],
  [
    "Abigail Briselden",
    "abigail@bremhillwickfarm.com",
    "'+353857687220",
    "0",
    "parkinsons disease",
    "stiffness right side",
    "Walk in",
    "Web",
    "",
  ],
]);
XLSX.utils.book_append_sheet(wb, ws, "Worksheet");
const buf = XLSX.write(wb, { type: "buffer", bookType: "xls" }) as Buffer;

const parsed = parseUploadedSpreadsheet(buf, "optimal-health.xls");
assert.equal(parsed.headers.length, 8, "trailing empty column trimmed");
assert.deepEqual(parsed.headers, [
  "Name",
  "E-mail",
  "Phone",
  "Pain Scale",
  "Any medical issues we should know about?",
  "Reason for treatment",
  "How did you hear about us?",
  "Source",
]);
assert.equal(parsed.rows.length, 2);

const mapping = suggestMapping(parsed.headers);
assert.equal(mapping.fullName, 0);
assert.equal(mapping.email, 1);
assert.equal(mapping.phone, 2);

const row0 = mapRow(parsed.rows[0], mapping);
assert.equal(row0.firstName, "Abbie");
assert.equal(row0.lastName, "Moloney");
assert.equal(row0.phone, "+353873362655", "leading apostrophe stripped");

const customCols = suggestCustomFieldColumns(parsed.headers, mapping, parsed.rows);
assert.equal(customCols.length, 5);
const medCol = customCols.find((c) => c.label.toLowerCase().includes("medical"));
assert.ok(medCol);
assert.equal(medCol.sensitive, true, "medical column auto-flagged Staff only");
assert.equal(medCol.include, true);

// Round-trip via tabularToCsv preserves all cells
const csv = tabularToCsv(parsed);
const reparsed = parseUploadedSpreadsheet(Buffer.from(csv, "utf8"), "roundtrip.csv");
assert.equal(reparsed.headers.length, 8);
assert.equal(reparsed.rows.length, 2);

console.log("spreadsheet.test.ts: all assertions passed");
