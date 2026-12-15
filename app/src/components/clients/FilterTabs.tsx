"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarCheck, CalendarX, Package, RotateCcw } from "lucide-react";

import {
  defaultSortDir,
  parseBookingFilter,
  parseDirectoryFilter,
  parseDirectorySort,
  parsePlanFilter,
  parseSortDir,
  type DirectoryBookingFilter,
  type DirectoryFacetCounts,
  type DirectoryFilter,
  type DirectoryPlanFilter,
  type DirectorySortKey,
} from "@/lib/clients/directoryModel";

const CHIPS: { value: DirectoryFilter; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "at-risk", label: "At risk" },
  { value: "lapsed", label: "Lapsed" },
  { value: "all", label: "All" },
];

export interface FilterTabCounts {
  active: number;
  atRisk: number;
  lapsed: number;
  all: number;
}

/**
 * Primary segment tabs: Active / At risk / Lapsed / All with crisp counts.
 * Preserves search query, facet filters, and sort order when switching tabs.
 */
export function FilterTabs({
  atRiskCount = 0,
  counts,
}: {
  atRiskCount?: number;
  counts?: FilterTabCounts;
}) {
  const params = useSearchParams();
  const current = parseDirectoryFilter(params.get("filter"));

  const countFor = (v: DirectoryFilter): number | null => {
    if (counts) {
      if (v === "active") return counts.active;
      if (v === "at-risk") return counts.atRisk;
      if (v === "lapsed") return counts.lapsed;
      return counts.all;
    }
    return v === "at-risk" ? atRiskCount : null;
  };

  return (
    <nav className="mdir-chips" aria-label="Activity filter">
      {CHIPS.map((c) => {
        const next = new URLSearchParams(Array.from(params.entries()));
        if (c.value === "all") next.delete("filter");
        else next.set("filter", c.value);
        const on = current === c.value;
        const count = countFor(c.value);
        return (
          <Link
            key={c.value}
            href={`/clients${next.size ? "?" + next.toString() : ""}`}
            className="mdir-chip"
            aria-current={on ? "page" : undefined}
          >
            {c.label}
            {count !== null && (count > 0 || c.value !== "at-risk") ? (
              <span
                className={
                  c.value === "at-risk" && count > 0
                    ? "mdir-chip-count"
                    : "mdir-chip-count mdir-chip-count--muted"
                }
              >
                {count}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Composable secondary quick filters directly below the search bar:
 * - Has package/membership | No package/membership | Expiring / low
 * - Specific package/membership selector (when >= 2 active plans exist)
 * - Booked | Not booked
 * - Showing X of Y + 1-click Reset
 */
export function DirectoryFacets({
  planSingular,
  planPlural,
  counts,
  shownCount,
  sliceTotal,
}: {
  /** e.g. "Package" (clinic) or "Membership" (gym). */
  planSingular: string;
  /** e.g. "Packages" (clinic) or "Memberships" (gym). */
  planPlural: string;
  counts: DirectoryFacetCounts;
  shownCount: number;
  sliceTotal: number;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const plan = parsePlanFilter(params.get("plan"));
  const planName = params.get("planName") ?? "";
  const booking = parseBookingFilter(params.get("booking"));
  const q = params.get("q") ?? "";
  const sort = parseDirectorySort(params.get("sort"));

  const planLow = planSingular.toLowerCase();
  const planPluralLow = planPlural.toLowerCase();

  const hrefWith = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(Array.from(params.entries()));
    for (const [k, v] of Object.entries(updates)) {
      if (!v) next.delete(k);
      else next.set(k, v);
    }
    return `/clients${next.size ? "?" + next.toString() : ""}`;
  };

  const togglePlan = (target: Exclude<DirectoryPlanFilter, "all">) =>
    plan === target
      ? hrefWith({ plan: null, planName: null })
      : hrefWith({ plan: target, ...(target === "none" ? { planName: null } : {}) });

  const toggleBooking = (target: Exclude<DirectoryBookingFilter, "all">) =>
    booking === target ? hrefWith({ booking: null }) : hrefWith({ booking: target });

  const hasAnyFacet = plan !== "all" || Boolean(planName) || booking !== "all" || Boolean(q) || sort !== null;

  const resetHref = (() => {
    const next = new URLSearchParams();
    const currentFilter = params.get("filter");
    if (currentFilter) next.set("filter", currentFilter);
    return `/clients${next.size ? "?" + next.toString() : ""}`;
  })();

  return (
    <div className="mdir-facets" role="region" aria-label="Quick filters">
      <div className="mdir-facets-group">
        <Link
          href={togglePlan("has")}
          className={`mdir-pill${plan === "has" ? " mdir-pill--on" : ""}`}
          aria-pressed={plan === "has"}
        >
          <Package size={13} strokeWidth={1.8} aria-hidden />
          With {planLow}
          <span className="mdir-pill-num">{counts.withPlan}</span>
        </Link>

        <Link
          href={togglePlan("none")}
          className={`mdir-pill${plan === "none" ? " mdir-pill--on" : ""}`}
          aria-pressed={plan === "none"}
        >
          No {planLow}
          <span className="mdir-pill-num">{counts.withoutPlan}</span>
        </Link>

        {counts.endingOrLow > 0 && (
          <Link
            href={togglePlan("ending")}
            className={`mdir-pill${plan === "ending" ? " mdir-pill--on mdir-pill--warn" : ""}`}
            aria-pressed={plan === "ending"}
            title={`Expiring within 30 days or 2 or fewer sessions left`}
          >
            Expiring / low
            <span className="mdir-pill-num">{counts.endingOrLow}</span>
          </Link>
        )}

        {counts.planNames.length >= 2 && (
          <select
            aria-label={`Filter by specific ${planLow}`}
            className={`mdir-select${planName ? " mdir-select--on" : ""}`}
            value={planName}
            onChange={(e) => {
              const val = e.target.value;
              router.push(
                hrefWith({
                  planName: val || null,
                  ...(val && plan === "none" ? { plan: null } : {}),
                }),
              );
            }}
          >
            <option value="">All {planPluralLow}</option>
            {counts.planNames.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name} ({p.count})
              </option>
            ))}
          </select>
        )}
      </div>

      <span className="mdir-divider" aria-hidden />

      <div className="mdir-facets-group">
        <Link
          href={toggleBooking("upcoming")}
          className={`mdir-pill${booking === "upcoming" ? " mdir-pill--on" : ""}`}
          aria-pressed={booking === "upcoming"}
        >
          <CalendarCheck size={13} strokeWidth={1.8} aria-hidden />
          Booked
          <span className="mdir-pill-num">{counts.booked}</span>
        </Link>

        <Link
          href={toggleBooking("none")}
          className={`mdir-pill${booking === "none" ? " mdir-pill--on" : ""}`}
          aria-pressed={booking === "none"}
        >
          <CalendarX size={13} strokeWidth={1.8} aria-hidden />
          Not booked
          <span className="mdir-pill-num">{counts.notBooked}</span>
        </Link>
      </div>

      <div className="mdir-facets-end">
        {(shownCount !== sliceTotal || hasAnyFacet) && (
          <span className="mdir-summary">
            Showing <strong>{shownCount}</strong>
            {shownCount !== sliceTotal ? ` of ${sliceTotal}` : ""}
          </span>
        )}
        {hasAnyFacet && (
          <Link href={resetHref} className="mdir-reset">
            <RotateCcw size={12} strokeWidth={2} aria-hidden />
            Clear
          </Link>
        )}
      </div>
    </div>
  );
}

/** Clickable sortable table column header synced to `?sort=&dir=` URL params. */
export function SortableColumnHead({
  sortKey,
  label,
}: {
  sortKey: DirectorySortKey;
  label: string;
}) {
  const params = useSearchParams();
  const activeKey = parseDirectorySort(params.get("sort"));
  const isActive = activeKey === sortKey;
  const activeDir = isActive ? parseSortDir(params.get("dir"), sortKey) : defaultSortDir(sortKey);
  const nextDir = isActive ? (activeDir === "asc" ? "desc" : "asc") : defaultSortDir(sortKey);

  const next = new URLSearchParams(Array.from(params.entries()));
  next.set("sort", sortKey);
  next.set("dir", nextDir);

  return (
    <Link
      href={`/clients?${next.toString()}`}
      className={`mdir-sort-btn${isActive ? " is-active" : ""}`}
      title={`Sort by ${label}`}
    >
      <span>{label}</span>
      {isActive ? (
        activeDir === "asc" ? (
          <ArrowUp size={12} strokeWidth={2} aria-hidden />
        ) : (
          <ArrowDown size={12} strokeWidth={2} aria-hidden />
        )
      ) : (
        <ArrowUpDown size={12} strokeWidth={1.6} className="mdir-sort-idle" aria-hidden />
      )}
    </Link>
  );
}
