"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Link2 } from "lucide-react";

import { fmtDate } from "@/lib/format";
import { notify } from "@/lib/toast";
import type { AuditEntry } from "@/lib/types";

const MONO = "var(--font-mono), ui-monospace, monospace";

function hasPayload(detail: unknown): boolean {
  if (detail == null) return false;
  if (typeof detail === "object" && !Array.isArray(detail)) {
    return Object.keys(detail as Record<string, unknown>).length > 0;
  }
  return true;
}

/** Rows expand to the full detail; `?id=` opens one row expanded (deep link). */
export function AuditTable({ entries, openId }: { entries: AuditEntry[]; openId: number | null }) {
  const [open, setOpen] = useState<Set<number>>(() => new Set(openId ? [openId] : []));
  const sp = useSearchParams();

  const linkFor = (id: number) => {
    const n = new URLSearchParams(sp.toString());
    n.set("id", String(id));
    return `/audit?${n.toString()}`;
  };

  useEffect(() => {
    if (openId) document.getElementById("audit-" + openId)?.scrollIntoView({ block: "center" });
  }, [openId]);

  const toggle = (id: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function copyLink(id: number) {
    try {
      const url = `${window.location.origin}${linkFor(id)}`;
      await navigator.clipboard.writeText(url);
      notify.ok("Audit link copied");
    } catch {
      notify.fail("Could not copy link");
    }
  }

  return (
    <table className="tbl">
      <thead>
        <tr>
          <th style={{ width: 1 }} />
          <th>When</th>
          <th>Action</th>
          <th>Outcome</th>
          <th>Business</th>
          <th>Who</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => {
          const isOpen = open.has(e.id);
          return (
            <Fragment key={e.id}>
              <tr id={`audit-${e.id}`} style={isOpen ? { background: "rgba(255,255,255,0.025)" } : undefined}>
                <td>
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon"
                    style={{ width: 28, height: 28 }}
                    onClick={() => toggle(e.id)}
                    aria-expanded={isOpen}
                    aria-label={isOpen ? "Collapse detail" : "Expand detail"}
                  >
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                </td>
                <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>
                  <Link href={linkFor(e.id)} style={{ color: "inherit", fontWeight: 400 }} title="Deep link to this entry">
                    {fmtDate(e.createdAt)}
                  </Link>
                </td>
                <td>
                  <span style={{ fontFamily: MONO, fontSize: 12.5, color: e.ok ? "var(--text-primary)" : "var(--red)" }}>
                    {e.action}
                  </span>
                </td>
                <td>
                  <span className={`chip ${e.ok ? "active" : "suspended"}`}>
                    {e.ok ? "Done" : "Refused"}
                  </span>
                </td>
                <td>
                  {e.tenantId ? (
                    <Link href={`/gyms/${e.tenantId}`}>{e.tenantName ?? `#${e.tenantId}`}</Link>
                  ) : (
                    <span style={{ color: "var(--text-tertiary)" }}>Platform</span>
                  )}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <span>{e.actorEmail}</span>
                  {e.actorRole ? <span style={{ color: "var(--text-tertiary)" }}> · {e.actorRole}</span> : null}
                </td>
                <td style={{ color: "var(--text-secondary)", maxWidth: 320 }}>
                  {e.reason ?? <span style={{ color: "var(--text-tertiary)" }}>—</span>}
                </td>
              </tr>
              {isOpen && (
                <tr>
                  <td />
                  <td colSpan={6} style={{ paddingTop: 4, paddingBottom: 14 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                        <div style={{ display: "flex", gap: 16, fontSize: 12, color: "var(--text-tertiary)", fontFamily: MONO }}>
                          <span>id: #{e.id}</span>
                          {e.ip && <span>ip: {e.ip}</span>}
                        </div>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          style={{ height: 26, fontSize: 12 }}
                          onClick={() => copyLink(e.id)}
                        >
                          <Link2 size={12} aria-hidden />
                          Copy link
                        </button>
                      </div>
                      {e.error && (
                        <div
                          style={{
                            padding: "8px 12px",
                            borderRadius: "var(--radius-sm)",
                            background: "var(--danger-soft)",
                            border: "1px solid color-mix(in srgb, var(--danger) 35%, transparent)",
                            color: "var(--red)",
                            fontSize: 12.5,
                          }}
                        >
                          Error: {e.error}
                        </div>
                      )}
                      {hasPayload(e.detail) ? (
                        <pre className="audit-detail">{JSON.stringify(e.detail, null, 2)}</pre>
                      ) : !e.error ? (
                        <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>No additional payload recorded.</div>
                      ) : null}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
