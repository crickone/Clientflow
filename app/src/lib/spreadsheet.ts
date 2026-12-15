import "server-only";

import * as XLSX from "xlsx";

import { normalizeTabularRows, parseCsv, type ParsedCsv } from "./memberImport";

const EXCEL_EXT_RE = /\.(xlsx|xls|xlsm|xlsb|ods)$/i;

/** Whether a filename is an Excel/spreadsheet binary rather than plain delimited text. */
export function isSpreadsheetFile(fileName: string): boolean {
  return EXCEL_EXT_RE.test(fileName.trim());
}

/**
 * Parse an uploaded `.xls`, `.xlsx`, `.csv`, `.tsv`, or `.txt` buffer into
 * normalized `{ headers, rows, delimiter }`, automatically skipping title
 * banner rows and trailing blank columns.
 */
export function parseUploadedSpreadsheet(
  bytes: Uint8Array | Buffer,
  fileName: string,
): ParsedCsv {
  if (!isSpreadsheetFile(fileName)) {
    const text = Buffer.from(bytes).toString("utf8");
    return parseCsv(text);
  }

  const wb = XLSX.read(bytes, { type: "buffer", raw: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return { headers: [], rows: [], delimiter: "," };
  const sheet = wb.Sheets[firstSheetName];
  if (!sheet) return { headers: [], rows: [], delimiter: "," };

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
  });

  const stringRows = rawRows.map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell == null ? "" : String(cell))) : [],
  );

  const normalized = normalizeTabularRows(stringRows, ",");
  // Trim trailing all-empty columns (Excel exports often include a blank phantom column).
  let maxCol = normalized.headers.length;
  while (maxCol > 0 && !normalized.headers[maxCol - 1]?.trim()) {
    const colIdx = maxCol - 1;
    const anyVal = normalized.rows.some((r) => (r[colIdx] ?? "").trim() !== "");
    if (anyVal) break;
    maxCol--;
  }
  if (maxCol < normalized.headers.length) {
    return {
      headers: normalized.headers.slice(0, maxCol),
      rows: normalized.rows.map((r) => r.slice(0, maxCol)),
      delimiter: normalized.delimiter,
    };
  }
  return normalized;
}

/** Escape one cell as RFC-4180 CSV. */
function csvCell(v: string): string {
  const s = String(v ?? "");
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Serialize `{ headers, rows }` back to RFC-4180 CSV text. */
export function tabularToCsv(parsed: Pick<ParsedCsv, "headers" | "rows">): string {
  const lines = [
    parsed.headers.map(csvCell).join(","),
    ...parsed.rows.map((r) =>
      parsed.headers.map((_, i) => csvCell(r[i] ?? "")).join(","),
    ),
  ];
  return lines.join("\n");
}
