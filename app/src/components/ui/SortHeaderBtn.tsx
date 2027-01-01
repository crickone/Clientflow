"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { SortDir } from "@/lib/ui/tableSort";

/**
 * Clickable table column header button with consistent asc/desc/idle arrow icons.
 * Used by React-managed tables (paginated, expandable, or div role="table").
 */
export function SortHeaderBtn({
  label,
  active,
  dir,
  onToggle,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`dt-sort-btn${active ? " is-active" : ""}`}
      onClick={onToggle}
      title={`Sort by ${label}`}
    >
      <span>{label}</span>
      {active ? (
        dir === "asc" ? (
          <ArrowUp size={12} strokeWidth={2} aria-hidden />
        ) : (
          <ArrowDown size={12} strokeWidth={2} aria-hidden />
        )
      ) : (
        <ArrowUpDown size={12} strokeWidth={1.6} className="dt-sort-idle" aria-hidden />
      )}
    </button>
  );
}
