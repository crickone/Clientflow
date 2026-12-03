/**
 * Pure table utilities for Adonis chat's InteractiveTable:
 * smart numeric/currency/percent sorting, markdown-stripped filtering,
 * and RFC 4180 CSV / TSV serialization.
 */

export type SortDirection = "asc" | "desc";

/** Strip inline markdown tokens so sorting, filtering, and CSV export see plain text. */
export function stripInlineMarkdown(cell: string): string {
  return cell
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, "$1")
    .replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const EMPTY_CELL_RE = /^(?:|-|—|–|n\/a|none)$/i;

/**
 * Parse currency (€1,250.50, EUR 65, -€20), percentage (42.5%), multiplier (3.4x),
 * rating (4.9/5), or plain numbers for numeric column sorting.
 */
export function parseSortableNumber(raw: string): number | null {
  const s = stripInlineMarkdown(raw);
  if (!s || EMPTY_CELL_RE.test(s)) return null;

  // Rating like "4.9/5"
  const rating = /^(\d+(?:\.\d+)?)\s*\/\s*\d+(?:\.\d+)?$/.exec(s);
  if (rating) return Number(rating[1]);

  // Signed currency / percentage / multiplier / plain number
  const cleaned = s
    .replace(/^(?:EUR|USD|GBP)\s*/i, "")
    .replace(/([+-]?)\s*[€$£]\s*/g, "$1")
    .replace(/,/g, "")
    .replace(/\s*(?:%|x|eur|km|min|mins|h|hrs)$/i, "")
    .trim();

  if (!/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function sortTableRows(rows: readonly string[][], colIdx: number, dir: SortDirection): string[][] {
  const mult = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const rawA = stripInlineMarkdown(a[colIdx] ?? "");
    const rawB = stripInlineMarkdown(b[colIdx] ?? "");
    const emptyA = !rawA || EMPTY_CELL_RE.test(rawA);
    const emptyB = !rawB || EMPTY_CELL_RE.test(rawB);
    if (emptyA && emptyB) return 0;
    if (emptyA) return 1;
    if (emptyB) return -1;

    const numA = parseSortableNumber(rawA);
    const numB = parseSortableNumber(rawB);
    if (numA !== null && numB !== null) {
      return (numA - numB) * mult;
    }
    return rawA.localeCompare(rawB, "en", { numeric: true, sensitivity: "base" }) * mult;
  });
}

export function filterTableRows(rows: readonly string[][], query: string): string[][] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((row) =>
    row.some((cell) => stripInlineMarkdown(cell).toLowerCase().includes(q)),
  );
}

function escapeCsvCell(raw: string): string {
  let clean = stripInlineMarkdown(raw);
  // Neutralize spreadsheet formula triggers on non-numeric strings.
  if (/^[=@\t\r]/.test(clean) || (/^[+-]/.test(clean) && parseSortableNumber(clean) === null)) {
    clean = `'${clean}`;
  }
  if (/[",\n\r]/.test(clean)) {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return clean;
}

export function tableToCsv(header: readonly string[], rows: readonly string[][]): string {
  const lines = [
    header.map(escapeCsvCell).join(","),
    ...rows.map((r) => header.map((_, i) => escapeCsvCell(r[i] ?? "")).join(",")),
  ];
  return lines.join("\r\n");
}

export function tableToTsv(header: readonly string[], rows: readonly string[][]): string {
  const clean = (s: string) => stripInlineMarkdown(s).replace(/\t/g, " ");
  const lines = [
    header.map(clean).join("\t"),
    ...rows.map((r) => header.map((_, i) => clean(r[i] ?? "")).join("\t")),
  ];
  return lines.join("\n");
}
