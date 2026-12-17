"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { revokeStaffAction } from "@/app/(console)/staff/actions";
import { StaffRoleForm } from "@/components/StaffRoleForm";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { fmtDate } from "@/lib/format";
import { notify } from "@/lib/toast";
import type { PlatformRole, PlatformStaffRow } from "@/lib/types";

export function StaffTable({ staff, me }: { staff: PlatformStaffRow[]; me: { userId: number; role: PlatformRole } }) {
  const router = useRouter();
  const ask = useConfirm();
  const [revokingId, setRevokingId] = useState<number | null>(null);
  const [, start] = useTransition();

  async function onRevoke(person: PlatformStaffRow) {
    const label = person.name ? `${person.name} (${person.email})` : person.email;
    const r = await ask({
      title: `Revoke console access for ${person.name ?? person.email}?`,
      body: `${label} will be signed out of the platform console immediately and will no longer be able to access it.`,
      confirmLabel: "Revoke access",
      danger: true,
    });
    if (!r.ok) return;

    setRevokingId(person.userId);
    start(async () => {
      const res = await revokeStaffAction(person.userId);
      setRevokingId(null);
      if (!res.ok) {
        notify.fail(res.error);
        return;
      }
      notify.ok(`Revoked console access for ${person.email}`);
      router.refresh();
    });
  }

  const columns: Column<PlatformStaffRow>[] = [
    {
      key: "email",
      label: "Person",
      sortable: true,
      hideable: false,
      render: (s) => (
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 500, color: "var(--text-primary)" }}>{s.name ?? s.email}</span>
            {s.userId === me.userId && <span className="chip pending_payment">You</span>}
          </div>
          {s.name && <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{s.email}</div>}
        </div>
      ),
    },
    {
      key: "role",
      label: "Role",
      sortable: true,
      render: (s) =>
        me.role === "owner" ? (
          <StaffRoleForm
            userId={s.userId}
            role={s.role}
            isSelf={s.userId === me.userId}
            personLabel={s.name ?? s.email}
          />
        ) : (
          <span className="chip">{s.role}</span>
        ),
    },
    {
      key: "lastLoginAt",
      label: "Last login",
      sortable: true,
      render: (s) => (
        <span style={{ color: s.lastLoginAt ? "var(--text-secondary)" : "var(--text-tertiary)" }}>
          {s.lastLoginAt ? fmtDate(s.lastLoginAt) : "Never"}
        </span>
      ),
    },
    {
      key: "isActive",
      label: "Status",
      sortable: true,
      value: (s) => (s.isActive ? 1 : 0),
      render: (s) => (s.isActive ? <span className="chip active">Active</span> : <span className="chip suspended">Disabled</span>),
    },
    ...(me.role === "owner"
      ? [
          {
            key: "actions",
            label: "Actions",
            sortable: false,
            hideable: false,
            render: (s: PlatformStaffRow) =>
              s.userId === me.userId ? (
                <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>—</span>
              ) : (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  loading={revokingId === s.userId}
                  disabled={revokingId !== null}
                  onClick={() => onRevoke(s)}
                >
                  Revoke
                </Button>
              ),
          },
        ]
      : []),
  ];

  return (
    <DataTable
      rows={staff}
      columns={columns}
      rowKey={(s) => s.userId}
      defaultSort={{ key: "email", dir: "asc" }}
      csvName="platform-staff"
      empty="No platform staff accounts found."
    />
  );
}
