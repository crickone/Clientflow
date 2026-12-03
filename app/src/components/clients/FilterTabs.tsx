"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { parseDirectoryFilter, type DirectoryFilter } from "@/lib/clients/directoryModel";

const CHIPS: { value: DirectoryFilter; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "at-risk", label: "At risk" },
  { value: "lapsed", label: "Lapsed" },
  { value: "all", label: "All" },
];

/**
 * Active / At risk / Lapsed / All next to the search box. The filter lives in
 * the link (?filter=active|at-risk|lapsed; the older ?filter=inactive still
 * means Lapsed), and the search text is kept when switching.
 */
export function FilterTabs({ atRiskCount = 0 }: { atRiskCount?: number }) {
  const params = useSearchParams();
  const current = parseDirectoryFilter(params.get("filter"));

  return (
    <nav className="mdir-chips" aria-label="Filter">
      {CHIPS.map((c) => {
        const next = new URLSearchParams(Array.from(params.entries()));
        if (c.value === "all") next.delete("filter");
        else next.set("filter", c.value);
        const on = current === c.value;
        return (
          <Link
            key={c.value}
            href={`/clients${next.size ? "?" + next.toString() : ""}`}
            className="mdir-chip"
            aria-current={on ? "page" : undefined}
          >
            {c.label}
            {c.value === "at-risk" && atRiskCount > 0 ? (
              <span className="mdir-chip-count">{atRiskCount}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
