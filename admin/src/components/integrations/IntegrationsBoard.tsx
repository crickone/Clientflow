"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { integrationAction, type IntegrationOp } from "@/app/(console)/gyms/[id]/integrations/actions";
import { notify } from "@/lib/toast";
import { fmtDate } from "@/lib/format";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card } from "@/components/ui/Card";
import { fmtDateTime } from "@/components/business/formatters";
import type { ConnectionRow, TenantIntegrations } from "@/lib/types";

const STATE_CHIP: Record<ConnectionRow["state"], { cls: string; label: string }> = {
  connected: { cls: "active", label: "Connected" },
  needs_attention: { cls: "past_due", label: "Needs attention" },
  not_connected: { cls: "", label: "Not connected" },
};

function day(ms: number | null): string {
  return ms ? fmtDate(ms) : "—";
}

/**
 * The Integrations board: what a business is connected to, and the support
 * actions the console can take (disconnect, re-check DNS, revoke API key).
 */
export function IntegrationsBoard({ tenantId, data }: { tenantId: number; data: TenantIntegrations }) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  async function run(
    key: string,
    body: IntegrationOp,
    confirm?: { title: string; body?: string; confirmLabel: string; danger?: boolean },
  ) {
    if (confirm) {
      const r = await ask({
        title: confirm.title,
        body: confirm.body,
        confirmLabel: confirm.confirmLabel,
        danger: confirm.danger,
      });
      if (!r.ok) return;
    }
    setBusyKey(key);
    start(async () => {
      const r = await integrationAction(tenantId, body);
      setBusyKey(null);
      if (r.ok) {
        notify.ok(r.note || "Done");
        router.refresh();
      } else {
        notify.fail(r.error);
      }
    });
  }

  const liveKeys = data.apiKeys.filter((k) => !k.revokedAt);
  const revokedKeys = data.apiKeys.filter((k) => k.revokedAt);
  const connectedCount = data.connections.filter((c) => c.state === "connected").length;
  const attentionCount = data.connections.filter((c) => c.state === "needs_attention").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Connections
          </h2>
          <span style={{ fontSize: 12.5, color: attentionCount > 0 ? "var(--amber)" : "var(--text-tertiary)" }}>
            {connectedCount} connected{attentionCount > 0 ? ` · ${attentionCount} needs attention` : ""}
          </span>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Credentials are never exposed here. New connections must be authorised by the business from their own settings.
        </p>

        {data.connections.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No integrations available.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Service</th>
                <th>State</th>
                <th>Account</th>
                <th>Connected</th>
                <th>Last activity</th>
                <th style={{ width: 1 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.connections.map((c) => {
                const chip = STATE_CHIP[c.state];
                return (
                  <tr key={c.key}>
                    <td style={{ fontWeight: 500 }}>{c.label}</td>
                    <td>
                      <span className={`chip ${chip.cls}`}>{chip.label}</span>
                    </td>
                    <td>
                      <div>{c.identity ?? <span style={{ color: "var(--text-tertiary)" }}>—</span>}</div>
                      {c.detail && <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>{c.detail}</div>}
                    </td>
                    <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{day(c.connectedAt)}</td>
                    <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>{day(c.lastUsedAt)}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                        {c.actions.includes("reverify") && (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            disabled={pending}
                            onClick={() => run(`reverify-${c.key}`, { op: "reverify-domain" })}
                          >
                            {busyKey === `reverify-${c.key}` ? "Checking…" : "Re-check DNS"}
                          </button>
                        )}
                        {c.actions.includes("disconnect") && (
                          <button
                            type="button"
                            className="btn btn--destructive btn--sm"
                            disabled={pending}
                            onClick={() =>
                              run(
                                `disconnect-${c.key}`,
                                { op: "disconnect", key: c.key },
                                {
                                  title: `Disconnect ${c.label}?`,
                                  body: `${c.identity ? `Account: ${c.identity}. ` : ""}They will need to reconnect it from their own settings.`,
                                  confirmLabel: "Disconnect",
                                  danger: true,
                                },
                              )
                            }
                          >
                            {busyKey === `disconnect-${c.key}` ? "Disconnecting…" : "Disconnect"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            API keys
          </h2>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {liveKeys.length} live
          </span>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Used by lead-intake webhooks and external integrations. Revoking a key stops requests using it immediately.
        </p>
        {liveKeys.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No live API keys.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Key</th>
                <th>Label</th>
                <th>Scopes</th>
                <th>Last used</th>
                <th style={{ width: 1 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {liveKeys.map((k) => (
                <tr key={k.id}>
                  <td style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12.5 }}>{k.prefix}…</td>
                  <td>{k.label ?? <span style={{ color: "var(--text-tertiary)" }}>—</span>}</td>
                  <td style={{ color: "var(--text-secondary)" }}>{k.scopes}</td>
                  <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>
                    {k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : "Never"}
                  </td>
                  <td>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn btn--destructive btn--sm"
                        disabled={pending}
                        onClick={() =>
                          run(
                            `key-${k.id}`,
                            { op: "revoke-api-key", keyId: k.id },
                            {
                              title: `Revoke API key ${k.prefix}…?`,
                              body: "Any external integration using this key will stop working immediately.",
                              confirmLabel: "Revoke key",
                              danger: true,
                            },
                          )
                        }
                      >
                        {busyKey === `key-${k.id}` ? "Revoking…" : "Revoke"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {revokedKeys.length > 0 && (
          <p style={{ margin: "12px 0 0", fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {revokedKeys.length} previously revoked key{revokedKeys.length === 1 ? "" : "s"} hidden.
          </p>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Website domains
          </h2>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {data.siteDomains.length} configured
          </span>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Custom hostnames pointed at this business&rsquo;s CMS websites.
        </p>
        {data.siteDomains.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No custom domains connected.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Host</th>
                <th>Site</th>
                <th>Primary</th>
                <th>Verification</th>
              </tr>
            </thead>
            <tbody>
              {data.siteDomains.map((d) => (
                <tr key={d.id}>
                  <td style={{ fontFamily: "var(--font-mono), ui-monospace, monospace", fontSize: 12.5 }}>{d.host}</td>
                  <td style={{ color: "var(--text-secondary)" }}>
                    {d.siteName ? `${d.siteName} (#${d.siteId})` : `Site #${d.siteId}`}
                  </td>
                  <td>{d.isPrimary ? <span className="chip active">Primary</span> : "—"}</td>
                  <td>
                    {d.verifiedAt ? (
                      <span style={{ color: "var(--text-secondary)" }}>Verified {day(d.verifiedAt)}</span>
                    ) : (
                      <span className="chip past_due">Not verified</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
