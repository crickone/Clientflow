"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { DataTable, type Column } from "@/components/ui/DataTable";
import { bytes } from "@/lib/format";
import type { FleetHealthRow } from "@/lib/types";

export function FleetHealthTable({ tenants }: { tenants: FleetHealthRow[] }) {
  const columns: Column<FleetHealthRow>[] = [
    {
      key: "name", label: "Business", sortable: true, hideable: false,
      render: (t) => (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
          <span className="biz-mark" aria-hidden style={{ width: 28, height: 28, borderRadius: 8, fontSize: 11.5 }}>
            {t.name.trim().slice(0, 2).toUpperCase() || "?"}
          </span>
          <span>
            <Link href={`/gyms/${t.tenantId}/health`} style={{ fontWeight: 600 }}>{t.name}</Link>
            <div style={{ marginTop: 2, fontSize: 11.5, color: "var(--text-tertiary)", fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
              {t.slug}
            </div>
          </span>
        </span>
      ),
    },
    {
      key: "dbBytes", label: "Database", sortable: true, align: "right",
      render: (t) => (
        <span style={{ fontVariantNumeric: "tabular-nums" }}>
          <span>{bytes(t.dbBytes)}</span>
          {t.walBytes !== undefined && t.walBytes > 0 && (
            <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
              +{bytes(t.walBytes)} WAL
            </div>
          )}
        </span>
      ),
    },
    {
      key: "queues", label: "Queues", sortable: true, align: "right",
      value: (t) => (t.queueFailed ?? 0) * 1000 + (t.queueDue ?? 0),
      csv: (t) => `${t.queueDue ?? 0} due / ${t.queueFailed ?? 0} failed`,
      render: (t) => {
        const failed = t.queueFailed ?? 0;
        const due = t.queueDue ?? 0;
        if (failed === 0 && due === 0) return <span style={{ color: "var(--text-tertiary)" }}>—</span>;
        return (
          <span style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12.5, whiteSpace: "nowrap" }}>
            {failed > 0 && <span style={{ color: "var(--danger)", fontWeight: 600 }}>{failed} failed</span>}
            {failed > 0 && due > 0 && <span style={{ color: "var(--text-tertiary)" }}> · </span>}
            {due > 0 && <span style={{ color: "var(--text-secondary)" }}>{due} due</span>}
          </span>
        );
      },
    },
    {
      key: "state", label: "State", sortable: true,
      value: (t) => (t.alerts.some((a) => a.level === "bad") ? 2 : t.alerts.length > 0 ? 1 : 0),
      csv: (t) => (t.alerts.length === 0 ? "healthy" : t.alerts.map((a) => a.message).join("; ")),
      render: (t) =>
        t.alerts.length === 0 ? (
          <span className="chip active">healthy</span>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 5, fontSize: 13 }}>
            {t.alerts.map((a, i) => (
              <li key={a.key || i} style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
                <span
                  aria-hidden
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    marginTop: 6,
                    flexShrink: 0,
                    background: a.level === "bad" ? "var(--danger)" : "var(--warning)",
                  }}
                />
                <span>
                  <span style={{ color: a.level === "bad" ? "var(--danger)" : "var(--warning)", fontWeight: 500 }}>
                    {a.message}
                  </span>
                  {a.detail && (
                    <span style={{ display: "block", fontSize: 12, color: "var(--text-tertiary)", marginTop: 1 }}>
                      {a.detail}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ),
    },
    {
      key: "inspect", label: "", hideable: false, width: 1, align: "right",
      value: () => "",
      render: (t) => (
        <Link href={`/gyms/${t.tenantId}/health`} className="btn btn--ghost btn--sm">
          Inspect <ArrowRight size={13} aria-hidden />
        </Link>
      ),
    },
  ];
  return (
    <DataTable
      rows={tenants}
      columns={columns}
      rowKey={(t) => t.tenantId}
      defaultSort={{ key: "state", dir: "desc" }}
      csvName="fleet-health"
      empty="No businesses."
    />
  );
}
