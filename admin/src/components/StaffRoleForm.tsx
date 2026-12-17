"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, UserPlus } from "lucide-react";

import { inviteStaffAction, setStaffRoleAction } from "@/app/(console)/staff/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { notify } from "@/lib/toast";
import type { PlatformRole } from "@/lib/types";

/**
 * A role picker that confirms before saving and reverts automatically on
 * cancel or API refusal. The owner's own row is disabled so a lone owner
 * cannot demote themselves out of console control.
 */
export function StaffRoleForm({
  userId,
  role,
  isSelf,
  personLabel,
}: {
  userId: number;
  role: PlatformRole;
  isSelf: boolean;
  personLabel?: string;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [selected, setSelected] = useState<PlatformRole>(role);
  const [pending, start] = useTransition();

  useEffect(() => {
    setSelected(role);
  }, [role]);

  async function onChange(nextRole: PlatformRole) {
    if (nextRole === role || isSelf || pending) return;
    setSelected(nextRole);

    const who = personLabel ?? "this staff member";
    const r = await ask({
      title: nextRole === "owner" ? `Promote ${who} to owner?` : `Change ${who} to manager?`,
      body:
        nextRole === "owner"
          ? "Owners can offboard or purge businesses, waive/refund invoices, toggle kill switches, and manage staff."
          : "Managers keep day-to-day support access but lose destructive and money-adjustment permissions.",
      confirmLabel: nextRole === "owner" ? "Promote to owner" : "Change to manager",
      danger: nextRole === "owner",
    });

    if (!r.ok) {
      setSelected(role);
      return;
    }

    start(async () => {
      const res = await setStaffRoleAction(userId, nextRole);
      if (!res.ok) {
        setSelected(role);
        notify.fail(res.error);
        return;
      }
      notify.ok(`Updated role to ${nextRole}`);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <label
        htmlFor={`role-${userId}`}
        style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}
      >
        Role
      </label>
      <select
        id={`role-${userId}`}
        name="role"
        value={selected}
        disabled={pending || isSelf}
        onChange={(e) => onChange(e.target.value as PlatformRole)}
        className="input"
        style={{
          height: 34,
          minHeight: 34,
          padding: "0 32px 0 10px",
          fontSize: 13,
          width: "auto",
          cursor: isSelf ? "not-allowed" : "pointer",
        }}
        title={isSelf ? "You cannot change your own role." : undefined}
      >
        <option value="owner">Owner</option>
        <option value="manager">Manager</option>
      </select>
      {pending && <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>Saving…</span>}
    </div>
  );
}

/** Owner-only form to invite or promote a platform console operator. */
export function InviteStaffCard() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<PlatformRole>("manager");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ email: string; tempPassword?: string; existing: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreated(null);
    const trimmed = email.trim();
    if (!trimmed) {
      setError("Enter an email address.");
      return;
    }

    start(async () => {
      const res = await inviteStaffAction({ email: trimmed, role, name: name.trim() || undefined });
      if (!res.ok) {
        setError(res.error);
        notify.fail(res.error);
        return;
      }
      setCreated({ email: trimmed, tempPassword: res.tempPassword, existing: res.existing });
      setEmail("");
      setName("");
      setRole("manager");
      notify.ok(res.existing ? `${trimmed} granted console access` : `Invited ${trimmed}`);
      router.refresh();
    });
  }

  async function copyPassword(pw: string) {
    try {
      await navigator.clipboard.writeText(pw);
      setCopied(true);
      notify.ok("Temporary password copied");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify.fail("Could not copy password");
    }
  }

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>Add platform staff</h2>
        <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
          Existing AdonisAgent accounts keep their current password; new addresses receive a temporary password.
        </p>
      </div>

      <form onSubmit={onSubmit} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 220px" }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Email address</span>
          <input
            className="input"
            type="email"
            placeholder="operator@adonisagent.ie"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            disabled={pending}
            required
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 170px" }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Name (optional)</span>
          <input
            className="input"
            type="text"
            placeholder="Full name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={pending}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, width: 140 }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>Role</span>
          <select
            className="input"
            value={role}
            onChange={(e) => setRole(e.target.value as PlatformRole)}
            disabled={pending}
          >
            <option value="manager">Manager</option>
            <option value="owner">Owner</option>
          </select>
        </label>
        <Button type="submit" variant="primary" size="md" loading={pending}>
          {!pending && <UserPlus size={14} aria-hidden />}
          Add staff
        </Button>
      </form>

      {error && (
        <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
          {error}
        </p>
      )}

      {created && (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: "var(--radius)",
            background: "var(--success-soft)",
            border: "1px solid color-mix(in srgb, var(--success) 35%, transparent)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            fontSize: 13,
          }}
        >
          <div style={{ color: "var(--green)", fontWeight: 500 }}>
            {created.existing
              ? `${created.email} now has platform console access (using their existing password).`
              : `${created.email} has been added to the console.`}
          </div>
          {created.tempPassword && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>Temporary password:</span>
              <code
                style={{
                  background: "var(--surface-1)",
                  border: "1px solid var(--hairline)",
                  borderRadius: "var(--radius-sm)",
                  padding: "4px 8px",
                  fontFamily: "var(--font-mono), ui-monospace, monospace",
                  userSelect: "all",
                }}
              >
                {created.tempPassword}
              </code>
              <Button type="button" variant="secondary" size="sm" onClick={() => copyPassword(created.tempPassword!)}>
                {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
