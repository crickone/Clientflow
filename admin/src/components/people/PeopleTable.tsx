"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, X } from "lucide-react";

import { peopleAction, type PeopleOp } from "@/app/(console)/gyms/[id]/people/actions";
import { notify } from "@/lib/toast";
import { fmtDate } from "@/lib/format";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Card } from "@/components/ui/Card";
import { FIELD_LABEL_STYLE, fmtDateTime } from "@/components/business/formatters";
import type { TenantPeople } from "@/lib/types";

/**
 * The People tab's interactive surface.
 *
 * Actions confirm via corner toasts. When an invite or password reset returns
 * a copyable link, it stays pinned at the top with a one-click Copy button
 * until dismissed.
 */
export function PeopleTable({ tenantId, data }: { tenantId: number; data: TenantPeople }) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [linkBanner, setLinkBanner] = useState<{ note: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<"staff" | "admin">("staff");

  async function run(
    key: string,
    body: PeopleOp,
    confirm?: { title: string; body?: string; confirmLabel?: string; danger?: boolean },
    undo?: { label: string; op: PeopleOp },
  ) {
    if (confirm) {
      const r = await ask({
        title: confirm.title,
        body: confirm.body,
        confirmLabel: confirm.confirmLabel ?? "Confirm",
        danger: confirm.danger,
      });
      if (!r.ok) return;
    }
    setBusyKey(key);
    start(async () => {
      const r = await peopleAction(tenantId, body);
      setBusyKey(null);
      if (!r.ok) {
        notify.fail(r.error);
        return;
      }
      if (r.link) {
        setCopied(false);
        setLinkBanner({ note: r.note ?? "Link ready to share.", link: r.link });
        notify.ok(r.note ?? "Link created");
      } else if (undo) {
        notify.undo(r.note ?? "Done", {
          label: undo.label,
          onUndo: () => void run(`${key}-undo`, undo.op),
        });
      } else {
        notify.ok(r.note ?? "Done");
      }
      router.refresh();
    });
  }

  function submitInvite(e: React.FormEvent) {
    e.preventDefault();
    const email = inviteEmail.trim();
    const name = inviteName.trim();
    if (!email || email.length < 5 || !email.includes("@")) {
      notify.fail("Enter a valid email address.");
      return;
    }
    setBusyKey("invite");
    start(async () => {
      const r = await peopleAction(tenantId, {
        op: "invite",
        email,
        role: inviteRole,
        ...(name ? { name } : {}),
      });
      setBusyKey(null);
      if (!r.ok) {
        notify.fail(r.error);
        return;
      }
      setInviteEmail("");
      setInviteName("");
      setInviteRole("staff");
      if (r.link) {
        setCopied(false);
        setLinkBanner({ note: r.note ?? "Invite link ready.", link: r.link });
        notify.ok(r.note ?? "Invite created");
      } else {
        notify.ok(r.note ?? "Invite sent");
      }
      router.refresh();
    });
  }

  async function copyLink() {
    if (!linkBanner) return;
    try {
      await navigator.clipboard.writeText(linkBanner.link);
      setCopied(true);
      notify.ok("Link copied to clipboard");
    } catch {
      notify.fail("Could not copy link. Select and copy it manually.");
    }
  }

  const admins = data.people.filter((p) => p.role === "admin" && p.membershipActive && p.accountActive);
  const activeCount = data.people.filter((p) => p.membershipActive && p.accountActive).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {linkBanner && (
        <div
          role="status"
          style={{
            padding: "14px 16px",
            borderRadius: "var(--radius-lg)",
            fontSize: 13.5,
            background: "var(--success-soft)",
            border: "1px solid color-mix(in srgb, var(--green) 38%, transparent)",
            color: "var(--text-primary)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span style={{ fontWeight: 500 }}>{linkBanner.note}</span>
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              style={{ width: 28, height: 28 }}
              aria-label="Dismiss link"
              onClick={() => setLinkBanner(null)}
            >
              <X size={14} />
            </button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <code
              style={{
                flex: "1 1 260px",
                padding: "8px 10px",
                borderRadius: "var(--radius)",
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
                userSelect: "all",
                wordBreak: "break-all",
                fontSize: 12.5,
              }}
            >
              {linkBanner.link}
            </code>
            <button type="button" className="btn btn--secondary btn--sm" onClick={copyLink}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>
      )}

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            People
          </h2>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {activeCount} active · {data.people.length} total
          </span>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Everyone who can sign into this business. Revoking access ends their live sessions immediately.
        </p>
        {data.people.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>
            Nobody has access yet. Use the invite form below to add the first admin or staff member.
          </p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Sessions</th>
                <th>Last login</th>
                <th style={{ width: 1 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => {
                const disabled = pending || !p.accountActive;
                const revoked = !p.membershipActive;
                return (
                  <tr key={p.userId} style={revoked ? { opacity: 0.58 } : undefined}>
                    <td>
                      <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{p.name ?? p.email}</div>
                      {p.name && <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{p.email}</div>}
                      {(revoked || !p.accountActive || p.mustChangePassword || p.isPlatformStaff) && (
                        <div style={{ display: "flex", gap: 6, marginTop: 5, flexWrap: "wrap" }}>
                          {revoked && <span className="chip">Access revoked</span>}
                          {!p.accountActive && <span className="chip suspended">Account disabled</span>}
                          {p.mustChangePassword && <span className="chip past_due">Must change password</span>}
                          {p.isPlatformStaff && (
                            <span
                              className="chip"
                              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)", borderColor: "var(--accent-ring)" }}
                            >
                              Platform staff
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <select
                        aria-label={`Role for ${p.email}`}
                        className="input"
                        value={p.role}
                        disabled={disabled || revoked}
                        onChange={(e) =>
                          run(`role-${p.userId}`, {
                            op: "set-role",
                            userId: p.userId,
                            role: e.target.value as "admin" | "staff",
                          })
                        }
                        style={{ height: 32, minHeight: 32, padding: "0 8px", fontSize: 13, width: 112 }}
                      >
                        <option value="admin">Admin</option>
                        <option value="staff">Staff</option>
                      </select>
                    </td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{p.activeSessions}</td>
                    <td style={{ whiteSpace: "nowrap", color: "var(--text-secondary)" }}>
                      {p.lastLoginAt ? fmtDate(p.lastLoginAt) : "Never"}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "nowrap", justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          disabled={disabled}
                          onClick={() =>
                            run(
                              `reset-${p.userId}`,
                              { op: "reset-password", userId: p.userId },
                              {
                                title: `Reset password for ${p.email}?`,
                                body: "Generates a password reset link and emails it to them if email is configured.",
                                confirmLabel: "Send reset",
                              },
                            )
                          }
                        >
                          {busyKey === `reset-${p.userId}` ? "Sending…" : "Reset password"}
                        </button>
                        {p.activeSessions > 0 && (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            disabled={pending}
                            onClick={() =>
                              run(
                                `sessions-${p.userId}`,
                                { op: "revoke-sessions", userId: p.userId },
                                {
                                  title: `Sign ${p.email} out?`,
                                  body: `Ends ${p.activeSessions} active session${p.activeSessions === 1 ? "" : "s"} in this business.`,
                                  confirmLabel: "Sign out",
                                },
                              )
                            }
                          >
                            {busyKey === `sessions-${p.userId}` ? "Signing out…" : "Sign out"}
                          </button>
                        )}
                        {p.role !== "admin" && p.membershipActive && p.accountActive && (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            disabled={pending}
                            onClick={() =>
                              run(
                                `owner-${p.userId}`,
                                { op: "transfer-ownership", userId: p.userId },
                                {
                                  title: `Make ${p.email} the owner?`,
                                  body: "They become the business admin and every other admin becomes staff.",
                                  confirmLabel: "Transfer ownership",
                                },
                              )
                            }
                          >
                            {busyKey === `owner-${p.userId}` ? "Updating…" : "Make owner"}
                          </button>
                        )}
                        <button
                          type="button"
                          className={`btn btn--sm ${revoked ? "btn--secondary" : "btn--destructive"}`}
                          disabled={pending}
                          onClick={() =>
                            run(
                              `access-${p.userId}`,
                              { op: "set-access", userId: p.userId, active: revoked },
                              revoked
                                ? undefined
                                : {
                                    title: `Revoke access for ${p.email}?`,
                                    body: "Their active sessions end immediately and they can no longer sign into this business.",
                                    confirmLabel: "Revoke access",
                                    danger: true,
                                  },
                              revoked ? undefined : { label: "Restore access", op: { op: "set-access", userId: p.userId, active: true } },
                            )
                          }
                        >
                          {busyKey === `access-${p.userId}` ? "Working…" : revoked ? "Restore access" : "Revoke access"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {admins.length === 1 && (
          <p style={{ margin: "14px 0 0", fontSize: 12.5, color: "var(--text-secondary)" }}>
            {admins[0].email} is the only active admin. They cannot be demoted or revoked until someone else is made an admin.
          </p>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>
          Invite someone
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
          Sends an invite email in this business&rsquo;s branding with a link to set their password. Anyone with an
          existing AdonisAgent account is added immediately and keeps their login.
        </p>
        <form onSubmit={submitInvite} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div style={{ flex: "1 1 220px" }}>
            <label htmlFor="invite-email" style={FIELD_LABEL_STYLE}>
              Email address
            </label>
            <input
              id="invite-email"
              className="input"
              type="email"
              required
              disabled={pending}
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="name@business.ie"
            />
          </div>
          <div style={{ flex: "1 1 180px" }}>
            <label htmlFor="invite-name" style={FIELD_LABEL_STYLE}>
              Name (optional)
            </label>
            <input
              id="invite-name"
              className="input"
              type="text"
              maxLength={120}
              disabled={pending}
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="Their name"
            />
          </div>
          <div style={{ minWidth: 120 }}>
            <label htmlFor="invite-role" style={FIELD_LABEL_STYLE}>
              Role
            </label>
            <select
              id="invite-role"
              className="input"
              disabled={pending}
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value === "admin" ? "admin" : "staff")}
              style={{ height: 40, padding: "0 10px" }}
            >
              <option value="staff">Staff</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <button className="btn btn--primary btn--md" type="submit" disabled={pending || !inviteEmail.trim()}>
            {busyKey === "invite" ? "Sending…" : "Send invite"}
          </button>
        </form>
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Pending invites
          </h2>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {data.invites.length} outstanding
          </span>
        </div>
        {data.invites.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 13.5 }}>No pending invites.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Invited by</th>
                <th>Expires</th>
                <th style={{ width: 1 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.invites.map((i) => (
                <tr key={i.id}>
                  <td style={{ fontWeight: 500 }}>{i.email}</td>
                  <td style={{ textTransform: "capitalize" }}>{i.role}</td>
                  <td style={{ color: "var(--text-secondary)" }}>{i.invitedByEmail ?? "—"}</td>
                  <td>
                    {i.expired ? (
                      <span className="chip suspended">Expired</span>
                    ) : (
                      <span style={{ color: "var(--text-secondary)" }}>{fmtDate(i.expiresAt)}</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        disabled={pending}
                        onClick={() => run(`resend-${i.id}`, { op: "resend-invite", email: i.email })}
                      >
                        {busyKey === `resend-${i.id}` ? "Sending…" : "Resend"}
                      </button>
                      <button
                        type="button"
                        className="btn btn--destructive btn--sm"
                        disabled={pending}
                        onClick={() =>
                          run(
                            `cancel-${i.id}`,
                            { op: "cancel-invite", inviteId: i.id },
                            {
                              title: `Cancel invite for ${i.email}?`,
                              body: "Their invite link will stop working immediately.",
                              confirmLabel: "Cancel invite",
                              danger: true,
                            },
                          )
                        }
                      >
                        {busyKey === `cancel-${i.id}` ? "Cancelling…" : "Cancel"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {data.resets.length > 0 && (
        <Card style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
            <h2 className="card-title" style={{ margin: 0 }}>
              Open password resets
            </h2>
            <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{data.resets.length} active</span>
          </div>
          <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--text-secondary)" }}>
            Reset links that have been issued and have not been used yet.
          </p>
          <table className="tbl">
            <thead>
              <tr>
                <th>Person</th>
                <th>Issued</th>
                <th>Expires</th>
              </tr>
            </thead>
            <tbody>
              {data.resets.map((r) => (
                <tr key={`${r.userId}-${r.createdAt}`}>
                  <td style={{ fontWeight: 500 }}>{r.email}</td>
                  <td style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{fmtDateTime(r.createdAt)}</td>
                  <td style={{ color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{fmtDateTime(r.expiresAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
