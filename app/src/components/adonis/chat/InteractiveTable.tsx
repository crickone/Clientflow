"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy, Download, Search } from "lucide-react";

import {
  filterTableRows,
  sortTableRows,
  tableToCsv,
  tableToTsv,
  type SortDirection,
} from "./tableModel";

export interface InteractiveTableProps {
  header: string[];
  rows: string[][];
  renderCell: (text: string, key: string) => ReactNode;
  blockKey: string;
}

/**
 * Interactive studio table inside Adonis answers:
 *  - Click column headers to sort numerically/alphabetically (when >= 2 rows).
 *  - Instant search filter on longer tables (>= 6 rows).
 *  - One-click Copy (TSV for Excel/Sheets) and Download CSV.
 */
export function InteractiveTable({ header, rows, renderCell, blockKey }: InteractiveTableProps) {
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);

  const interactive = rows.length >= 2;
  const showSearch = rows.length >= 6;

  const visibleRows = useMemo(() => {
    const filtered = query.trim() ? filterTableRows(rows, query) : rows;
    if (sortCol === null) return filtered;
    return sortTableRows(filtered, sortCol, sortDir);
  }, [rows, query, sortCol, sortDir]);

  function toggleSort(colIdx: number) {
    if (!interactive) return;
    if (sortCol !== colIdx) {
      setSortCol(colIdx);
      setSortDir("desc");
    } else if (sortDir === "desc") {
      setSortDir("asc");
    } else {
      setSortCol(null);
    }
  }

  async function copyTable() {
    try {
      await navigator.clipboard.writeText(tableToTsv(header, visibleRows));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  }

  function downloadCsv() {
    const csv = tableToCsv(header, visibleRows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `adonis-table-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="ax-itbl">
      {interactive && (
        <div className="ax-itbl-bar">
          <div className="ax-itbl-left">
            {showSearch ? (
              <label className="ax-itbl-search">
                <Search size={12} aria-hidden />
                <input
                  type="search"
                  value={query}
                  placeholder="Filter rows..."
                  aria-label="Filter table rows"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            ) : null}
            <span className="ax-itbl-count tabular">
              {visibleRows.length === rows.length
                ? `${rows.length} rows`
                : `Showing ${visibleRows.length} of ${rows.length}`}
            </span>
          </div>
          <div className="ax-itbl-acts">
            <button type="button" className="ax-itbl-btn" onClick={() => void copyTable()}>
              {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button type="button" className="ax-itbl-btn" onClick={downloadCsv}>
              <Download size={12} aria-hidden />
              CSV
            </button>
          </div>
        </div>
      )}

      <div className="ax-table-wrap">
        <table>
          <thead>
            <tr>
              {header.map((h, j) => {
                const active = sortCol === j;
                const ariaSort = active ? (sortDir === "asc" ? "ascending" : "descending") : "none";
                return (
                  <th key={`${blockKey}h${j}`} aria-sort={interactive ? ariaSort : undefined}>
                    {interactive ? (
                      <button
                        type="button"
                        className="ax-th-sort"
                        data-active={active ? "true" : "false"}
                        onClick={() => toggleSort(j)}
                      >
                        <span>{renderCell(h, `${blockKey}h${j}`)}</span>
                        {active ? (
                          sortDir === "asc" ? (
                            <ArrowUp size={12} aria-hidden />
                          ) : (
                            <ArrowDown size={12} aria-hidden />
                          )
                        ) : (
                          <ArrowUpDown size={11} aria-hidden className="ax-th-sort-idle" />
                        )}
                      </button>
                    ) : (
                      renderCell(h, `${blockKey}h${j}`)
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, header.length)} className="ax-itbl-empty">
                  No matching rows.
                </td>
              </tr>
            ) : (
              visibleRows.map((row, r) => (
                <tr key={`${blockKey}r${r}`}>
                  {row.map((cell, j) => (
                    <td key={`${blockKey}r${r}c${j}`}>{renderCell(cell, `${blockKey}r${r}c${j}`)}</td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
