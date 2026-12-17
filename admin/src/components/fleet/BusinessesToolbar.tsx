"use client";

import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";

import { SaveViewButton } from "@/components/SaveViewButton";

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "past_due", label: "Past due" },
  { value: "pending_payment", label: "Awaiting payment" },
  { value: "suspended", label: "Suspended" },
  { value: "exempt", label: "Exempt" },
  { value: "archived", label: "Archived" },
] as const;

export function BusinessesToolbar({
  q,
  status,
  venueType,
}: {
  q: string;
  status: string;
  venueType: string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState(q);
  const filtered = Boolean(q || status || venueType);

  function push(patch: { q?: string; status?: string; venueType?: string }) {
    const next = new URLSearchParams(params.toString());
    // Reset pagination when filters change.
    next.delete("page");
    if (patch.q !== undefined) {
      if (patch.q.trim()) next.set("q", patch.q.trim());
      else next.delete("q");
    }
    if (patch.status !== undefined) {
      if (patch.status) next.set("status", patch.status);
      else next.delete("status");
    }
    if (patch.venueType !== undefined) {
      if (patch.venueType) next.set("venueType", patch.venueType);
      else next.delete("venueType");
    }
    const qs = next.toString();
    router.replace(qs ? `/gyms?${qs}` : "/gyms", { scroll: false });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    push({ q: query });
  }

  function clearAll() {
    setQuery("");
    router.replace("/gyms", { scroll: false });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="filter-pills" role="group" aria-label="Filter by billing status" style={{ alignSelf: "flex-start" }}>
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value || "all"}
            type="button"
            className={status === f.value ? "filter-pill is-active" : "filter-pill"}
            onClick={() => push({ status: f.value })}
          >
            {f.label}
          </button>
        ))}
      </div>

      <form onSubmit={onSubmit} className="toolbar">
        <div style={{ position: "relative", flex: "1 1 260px", maxWidth: 360 }}>
          <Search
            size={14}
            strokeWidth={1.8}
            aria-hidden
            style={{
              position: "absolute",
              left: 12,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-tertiary)",
              pointerEvents: "none",
            }}
          />
          <input
            className="input"
            type="search"
            name="q"
            placeholder="Search name, slug or staff email…"
            aria-label="Search businesses"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ paddingLeft: 34, width: "100%" }}
          />
        </div>
        <select
          className="input"
          name="venueType"
          aria-label="Filter by venue type"
          value={venueType}
          onChange={(e) => push({ venueType: e.target.value })}
        >
          <option value="">All venues</option>
          <option value="gym">Gym</option>
          <option value="clinic">Clinic</option>
          <option value="gaa_club">GAA Club</option>
        </select>
        <button className="btn btn--secondary btn--md" type="submit">
          Search
        </button>
        {filtered && (
          <button type="button" className="btn btn--ghost btn--md" onClick={clearAll}>
            <X size={14} aria-hidden /> Clear
          </button>
        )}
        <div style={{ marginLeft: "auto" }}>
          <SaveViewButton />
        </div>
      </form>
    </div>
  );
}
