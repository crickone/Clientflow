"use client";

import { useMemo, useState } from "react";

import { Card } from "@/components/ui/Card";
import { fmtDateTime } from "@/components/business/formatters";

export interface TimelineEntry {
  key: string;
  at: number;
  source: "console" | "billing";
  label: string;
  who: string;
  detail: string | null;
  ok: boolean;
}

type Filter = "all" | "console" | "billing" | "refused";

export function TimelineFeed({ entries }: { entries: TimelineEntry[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  const counts = useMemo(
    () => ({
      all: entries.length,
      console: entries.filter((e) => e.source === "console").length,
      billing: entries.filter((e) => e.source === "billing").length,
      refused: entries.filter((e) => !e.ok).length,
    }),
    [entries],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (filter === "console" && e.source !== "console") return false;
      if (filter === "billing" && e.source !== "billing") return false;
      if (filter === "refused" && e.ok) return false;
      if (!q) return true;
      return (
        e.label.toLowerCase().includes(q) ||
        e.who.toLowerCase().includes(q) ||
        (e.detail?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [entries, filter, search]);

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: "all", label: "All", count: counts.all },
    { id: "console", label: "Console", count: counts.console },
    { id: "billing", label: "Billing", count: counts.billing },
    ...(counts.refused > 0 ? [{ id: "refused" as const, label: "Refused", count: counts.refused }] : []),
  ];

  return (
    <Card style={{ padding: 24 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 4 }}>
        <h2 className="card-title" style={{ margin: 0 }}>
          Timeline
        </h2>
        <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
          {filtered.length} of {entries.length} event{entries.length === 1 ? "" : "s"}
        </span>
      </div>
      <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
        Merged stream of console audit actions and billing engine events, newest first.
      </p>

      {entries.length > 0 && (
        <div className="toolbar" style={{ marginBottom: 16 }}>
          <div className="seg" role="tablist" aria-label="Filter timeline source">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                className={filter === f.id ? "on" : undefined}
                onClick={() => setFilter(f.id)}
                style={{ minWidth: "auto", minHeight: 32, padding: "0 12px" }}
              >
                {f.label} ({f.count})
              </button>
            ))}
          </div>
          <input
            className="input toolbar-search"
            type="search"
            placeholder="Filter by action, actor or detail…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minHeight: 36, padding: "0 12px" }}
          />
        </div>
      )}

      {entries.length === 0 ? (
        <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
          No console actions or billing events recorded for this business yet.
        </p>
      ) : filtered.length === 0 ? (
        <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
          No events match the current filter.
        </p>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>When</th>
              <th>Source</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Reason or detail</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((e) => (
              <tr key={e.key}>
                <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{fmtDateTime(e.at)}</td>
                <td>
                  <span
                    className="chip"
                    style={
                      e.source === "console"
                        ? {
                            backgroundColor: "var(--accent-soft)",
                            color: "var(--accent-ink)",
                            borderColor: "var(--accent-ring)",
                          }
                        : undefined
                    }
                  >
                    {e.source === "console" ? "Console" : "Billing"}
                  </span>
                </td>
                <td>
                  <span
                    style={{
                      fontFamily: "var(--font-mono), ui-monospace, monospace",
                      fontSize: 12.5,
                      color: e.ok ? "var(--text-primary)" : "var(--red)",
                    }}
                  >
                    {e.label}
                  </span>
                  {!e.ok && (
                    <span className="chip suspended" style={{ marginLeft: 8 }}>
                      Refused
                    </span>
                  )}
                </td>
                <td style={{ color: "var(--text-secondary)" }}>{e.who}</td>
                <td style={{ color: !e.ok ? "var(--red)" : "var(--text-secondary)" }}>{e.detail ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
