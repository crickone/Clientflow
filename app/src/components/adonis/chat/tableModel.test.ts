// Run: npm test -- src/components/adonis/chat/tableModel.test.ts
import assert from "node:assert/strict";

import {
  filterTableRows,
  parseSortableNumber,
  sortTableRows,
  stripInlineMarkdown,
  tableToCsv,
  tableToTsv,
} from "./tableModel";

// 1. Inline markdown stripping
assert.equal(stripInlineMarkdown("**€1,250** ([view](/clients/4))"), "€1,250 (view)");
assert.equal(stripInlineMarkdown("`Sports Massage`"), "Sports Massage");

// 2. Smart numeric parsing
assert.equal(parseSortableNumber("€1,250.50"), 1250.5);
assert.equal(parseSortableNumber("-€20"), -20);
assert.equal(parseSortableNumber("42.5%"), 42.5);
assert.equal(parseSortableNumber("3.4x"), 3.4);
assert.equal(parseSortableNumber("4.9/5"), 4.9);
assert.equal(parseSortableNumber("—"), null);
assert.equal(parseSortableNumber("Massage"), null);

// 3. Numeric sorting (100 > 20, empty cells always last)
{
  const rows = [
    ["Massage", "€20"],
    ["Package", "€1,200"],
    ["Unknown", "—"],
    ["HBOT", "€100"],
  ];
  const desc = sortTableRows(rows, 1, "desc");
  assert.deepEqual(desc.map((r) => r[0]), ["Package", "HBOT", "Massage", "Unknown"]);
  const asc = sortTableRows(rows, 1, "asc");
  assert.deepEqual(asc.map((r) => r[0]), ["Massage", "HBOT", "Package", "Unknown"]);
}

// 4. Case-insensitive filtering
{
  const rows = [
    ["**Aoife Murphy**", "€150"],
    ["Liam Byrne", "€65"],
  ];
  assert.equal(filterTableRows(rows, "aoife").length, 1);
  assert.equal(filterTableRows(rows, "€65")[0]?.[0], "Liam Byrne");
}

// 5. RFC 4180 CSV & formula neutralization + TSV
{
  const csv = tableToCsv(["Name", "Revenue", "Note"], [
    ["**Sarah, O'Connor**", "€150", "=SUM(A1:A2)"],
    ["Mark", "-€20", "Regular"],
  ]);
  assert.equal(
    csv,
    'Name,Revenue,Note\r\n"Sarah, O\'Connor",€150,\'=SUM(A1:A2)\r\nMark,-€20,Regular',
  );
  const tsv = tableToTsv(["Name", "Revenue"], [["**Sarah**", "€150"]]);
  assert.equal(tsv, "Name\tRevenue\nSarah\t€150");
}

console.log("tableModel.test.ts: all assertions passed");
