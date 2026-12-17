"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";

import { dataAction, type DataOp } from "@/app/(console)/gyms/[id]/data/actions";
import { notify } from "@/lib/toast";
import { bytes, fmtDate } from "@/lib/format";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card } from "@/components/ui/Card";
import { STAT_LABEL_STYLE, STAT_TILE_STYLE, fmtDateTime } from "@/components/business/formatters";
import type { PersonHit, TenantData } from "@/lib/types";

/**
 * The Data tab: record inventory, storage footprint, GDPR person lookup
 * (export & owner-only permanent erasure), and on-demand SQLite backups.
 */
export function DataPanel({
  tenantId,
  data,
  query,
  isOwner,
}: {
  tenantId: number;
  data: TenantData;
  query: string;
  isOwner: boolean;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  function run(key: string, body: DataOp) {
    setBusyKey(key);
    start(async () => {
      const r = await dataAction(tenantId, body);
      setBusyKey(null);
      if (!r.ok) {
        notify.fail(r.error);
        return;
      }
      notify.ok(r.note ?? "Done");
      router.refresh();
    });
  }

  function exportPerson(p: PersonHit) {
    setBusyKey(`export-${p.kind}-${p.id}`);
    start(async () => {
      const r = await dataAction(tenantId, { op: "export-person", kind: p.kind, personId: p.id });
      setBusyKey(null);
      if (!r.ok) {
        notify.fail(r.error);
        return;
      }
      const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${p.kind}-${p.id}-${p.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify.ok(`Exported ${p.name}`, "JSON download started.");
    });
  }

  async function deletePerson(p: PersonHit) {
    const r = await ask({
      title: `Permanently delete ${p.name}?`,
      body: `${p.email ?? p.phone ?? "No contact details"}. Every record of this ${p.kind} in this business is removed permanently. Export their data first if this is a subject access request.`,
      confirmLabel: "Delete permanently",
      danger: true,
      prompt: { label: "Why? (kept on the audit trail)", placeholder: "GDPR erasure request from…", minLength: 3 },
      typeToConfirm: "delete",
    });
    if (!r.ok) return;
    run(`delete-${p.kind}-${p.id}`, { op: "delete-person", kind: p.kind, personId: p.id, reason: r.value });
  }

  const life = data.lifecycle;
  const visibleBackups = data.backups.slice(0, 10);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {life?.archivedAt && (
        <Card
          style={{
            padding: "14px 18px",
            borderColor: "color-mix(in srgb, var(--amber) 45%, transparent)",
            background: "var(--warning-soft)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            flexWrap: "wrap",
          }}
        >
          <div style={{ fontSize: 13.5, color: "var(--text-primary)" }}>
            <strong>Archived.</strong> Logins are closed and billing is paused, while all data below remains intact.{" "}
            {life.daysLeft === 0
              ? "The automatic purge is due on the next daily run."
              : `Permanently deleted in ${life.daysLeft} day${life.daysLeft === 1 ? "" : "s"} unless restored.`}
          </div>
          <Link href={`/gyms/${tenantId}/money`} className="btn btn--secondary btn--sm">
            Restore on Money tab
          </Link>
        </Card>
      )}

      <Card style={{ padding: 24 }}>
        <h2 className="card-title" style={{ margin: "0 0 16px" }}>
          Records &amp; storage
        </h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 12 }}>
          {data.counts.map((c) => (
            <div key={c.key} style={STAT_TILE_STYLE}>
              <div style={STAT_LABEL_STYLE}>{c.label}</div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 500,
                  fontVariantNumeric: "tabular-nums",
                  color: c.count === 0 ? "var(--text-tertiary)" : "var(--text-primary)",
                }}
              >
                {c.count.toLocaleString("en-IE")}
              </div>
            </div>
          ))}
        </div>
        {data.storage.length > 0 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
              gap: 12,
              marginTop: 16,
              paddingTop: 16,
              borderTop: "1px solid var(--grid)",
            }}
          >
            {data.storage.map((s) => (
              <div key={s.key} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={STAT_LABEL_STYLE}>{s.label}</div>
                <div style={{ fontSize: 15.5, fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>
                  {bytes(s.bytes)}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Find a person (GDPR export &amp; erasure)
          </h2>
          {query && (
            <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
              {data.people.length} {data.people.length === 1 ? "match" : "matches"}
            </span>
          )}
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Search clients, members, players, and leads by name, email, or phone. For a subject access request, export first,
          then delete.
        </p>
        <form method="GET" style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="input"
            type="search"
            name="q"
            placeholder="Name, email or phone…"
            defaultValue={query}
            style={{ maxWidth: 340 }}
          />
          <button className="btn btn--primary btn--md" type="submit">
            Search
          </button>
          {query && (
            <Link href={`/gyms/${tenantId}/data`} className="btn btn--ghost btn--md">
              Clear
            </Link>
          )}
        </form>

        {!query && (
          <p style={{ margin: 0, color: "var(--text-tertiary)", fontSize: 13 }}>
            Enter a name, email address, or phone number to locate a person&rsquo;s records.
          </p>
        )}
        {query && data.people.length === 0 && (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
            No records matched &ldquo;{query}&rdquo;.
          </p>
        )}
        {data.people.length > 0 && (
          <table className="tbl">
            <thead>
              <tr>
                <th>Person</th>
                <th>Record</th>
                <th>Contact</th>
                <th>Added</th>
                <th style={{ width: 1 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={`${p.kind}-${p.id}`}>
                  <td style={{ fontWeight: 500 }}>{p.name}</td>
                  <td>
                    <span className="chip">{p.kind}</span>
                  </td>
                  <td style={{ color: "var(--text-secondary)" }}>{p.email ?? p.phone ?? "—"}</td>
                  <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>
                    {p.createdAt ? fmtDate(p.createdAt) : "—"}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={pending}
                        onClick={() => exportPerson(p)}
                      >
                        <Download size={13} aria-hidden />
                        {busyKey === `export-${p.kind}-${p.id}` ? "Exporting…" : "Export"}
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          className="btn btn--destructive btn--sm"
                          disabled={pending}
                          onClick={() => deletePerson(p)}
                        >
                          {busyKey === `delete-${p.kind}-${p.id}` ? "Deleting…" : "Delete"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!isOwner && data.people.length > 0 && (
          <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "var(--text-secondary)" }}>
            Permanent deletion requires the owner role. Managers can search and export data.
          </p>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 4, flexWrap: "wrap" }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Database backups
          </h2>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={pending}
            onClick={() => run("backup", { op: "backup" })}
          >
            {busyKey === "backup" ? "Taking backup…" : "Take backup now"}
          </button>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Consistent SQLite snapshots written to the archive volume. A backup is also taken automatically before any purge.
        </p>
        {data.backups.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No backups taken yet.</p>
        ) : (
          <>
            <table className="tbl">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Size</th>
                  <th>Taken</th>
                </tr>
              </thead>
              <tbody>
                {visibleBackups.map((b) => (
                  <tr key={b.name}>
                    <td style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12.5 }}>{b.name}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{bytes(b.bytes)}</td>
                    <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{fmtDateTime(b.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.backups.length > 10 && (
              <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "var(--text-tertiary)" }}>
                Showing the latest 10 of {data.backups.length} backups.
              </p>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
