"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  compareParsedValues,
  defaultDirForType,
  inferColumnSortType,
  isSkippableHeaderLabel,
  parseSortableValue,
  type SortDir,
} from "@/lib/ui/tableSort";

function shouldSkipTable(table: HTMLTableElement): boolean {
  if (table.getAttribute("role") === "presentation") return true;
  if (table.hasAttribute("data-no-sort") || table.hasAttribute("data-sort-managed")) return true;
  if (table.closest("[data-no-table-sort], .inbox-reader-body, .email-frame")) return true;
  const thead = table.tHead;
  if (!thead || thead.rows.length === 0) return true;
  if (table.tBodies.length === 0) return true;
  return false;
}

function getHeaderRow(table: HTMLTableElement): HTMLTableRowElement | null {
  const thead = table.tHead;
  if (!thead || thead.rows.length === 0) return null;
  return thead.rows[thead.rows.length - 1];
}

function enhanceTable(table: HTMLTableElement) {
  if (shouldSkipTable(table)) return;
  const headerRow = getHeaderRow(table);
  if (!headerRow) return;

  for (const cell of Array.from(headerRow.cells)) {
    if (cell.tagName !== "TH") continue;
    if (cell.hasAttribute("data-sortable")) continue;
    if (cell.hasAttribute("data-no-sort")) continue;
    // Skip columns already owning their own React sort or interactive controls.
    if (cell.hasAttribute("aria-sort")) continue;
    if (cell.querySelector("button, a, input, select")) continue;
    const label = (cell.textContent ?? "").replace(/\s+/g, " ").trim();
    if (isSkippableHeaderLabel(label)) continue;

    cell.setAttribute("data-sortable", "true");
    cell.setAttribute("aria-sort", "none");
    if (!cell.hasAttribute("tabindex")) cell.setAttribute("tabindex", "0");
    if (!cell.hasAttribute("title")) cell.setAttribute("title", `Sort by ${label}`);
  }
}

function enhanceAllTables(root: ParentNode) {
  const tables = root.querySelectorAll<HTMLTableElement>("table");
  for (const table of tables) {
    enhanceTable(table);
  }
}

function isEmptyPlaceholderRow(row: HTMLTableRowElement): boolean {
  if (row.cells.length === 1 && row.cells[0].colSpan > 1) return true;
  if (row.querySelector(".dt-empty")) return true;
  return false;
}

function extractCellText(cell: HTMLTableCellElement | undefined): string {
  if (!cell) return "";
  const explicit = cell.getAttribute("data-sort-value");
  if (explicit !== null) return explicit;
  // Join adjacent child text nodes / elements with spaces so side-by-side spans
  // styled with margin/gap (e.g. "2 of 10" + "20%") never glue into "2 of 1020%".
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent?.trim();
      if (t) parts.push(t);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.getAttribute("aria-hidden") === "true" && !el.textContent?.trim()) return;
      for (const child of Array.from(el.childNodes)) walk(child);
    }
  };
  walk(cell);
  return parts.join(" ");
}

function sortTableByHeader(th: HTMLTableCellElement) {
  const table = th.closest("table");
  if (!table || shouldSkipTable(table)) return;
  const headerRow = getHeaderRow(table);
  if (!headerRow || th.parentElement !== headerRow) return;
  const tbody = table.tBodies[0];
  if (!tbody) return;

  const colIndex = th.cellIndex;
  if (colIndex < 0) return;

  const allRows = Array.from(tbody.rows);
  const sortableRows = allRows.filter((r) => !isEmptyPlaceholderRow(r));
  if (sortableRows.length <= 1) return;

  const entries = sortableRows.map((row, idx) => {
    const raw = extractCellText(row.cells[colIndex]);
    return {
      row,
      idx,
      parsed: parseSortableValue(raw),
    };
  });

  const colType = inferColumnSortType(entries.map((e) => e.parsed));
  const prevSort = th.getAttribute("aria-sort");
  const nextDir: SortDir =
    prevSort === "ascending"
      ? "desc"
      : prevSort === "descending"
        ? "asc"
        : defaultDirForType(colType);

  entries.sort((a, b) => {
    const cmp = compareParsedValues(a.parsed, b.parsed, colType, nextDir);
    return cmp !== 0 ? cmp : a.idx - b.idx;
  });

  const frag = document.createDocumentFragment();
  for (const entry of entries) {
    frag.appendChild(entry.row);
  }
  // Keep any trailing non-sortable rows untouched at the end.
  for (const row of allRows) {
    if (isEmptyPlaceholderRow(row)) frag.appendChild(row);
  }
  tbody.appendChild(frag);

  for (const cell of Array.from(headerRow.cells)) {
    if (cell.getAttribute("data-sortable") !== "true") continue;
    cell.setAttribute(
      "aria-sort",
      cell === th ? (nextDir === "asc" ? "ascending" : "descending") : "none",
    );
  }
}

/**
 * Mounted once inside AppShell. Progressively makes every data `<table>` header
 * across the app clickable to toggle ascending/descending sort, without mutating
 * React child nodes inside `<th>` (uses attributes + CSS pseudo-element arrows).
 */
export function UniversalTableSort() {
  const pathname = usePathname();

  useEffect(() => {
    const root = document.querySelector(".app-main") ?? document.body;
    enhanceAllTables(root);

    let raf = 0;
    const scheduleEnhance = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        enhanceAllTables(root);
      });
    };

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList" && m.addedNodes.length > 0) {
          scheduleEnhance();
          break;
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true });

    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const th = target?.closest<HTMLTableCellElement>('th[data-sortable="true"]');
      if (!th) return;
      // Don't hijack clicks on nested interactive elements if any ever appear.
      if (target?.closest("a, button, input, select")) return;
      sortTableByHeader(th);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.tagName !== "TH") return;
      if (target.getAttribute("data-sortable") !== "true") return;
      e.preventDefault();
      sortTableByHeader(target as HTMLTableCellElement);
    };

    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pathname]);

  return null;
}
