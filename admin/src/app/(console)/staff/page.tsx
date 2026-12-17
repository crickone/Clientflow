import { InviteStaffCard } from "@/components/StaffRoleForm";
import { StaffTable } from "@/components/StaffTable";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { api } from "@/lib/api";
import { requireAdminSession } from "@/lib/session";
import type { StaffResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Who has console access, and what each of them may do.
 * Visible to both roles; only an owner can invite, change roles, or revoke.
 */
export default async function StaffPage() {
  const [me, { staff }] = await Promise.all([
    requireAdminSession(),
    api<StaffResponse>("/staff"),
  ]);

  const ownerCount = staff.filter((s) => s.role === "owner").length;
  const managerCount = staff.filter((s) => s.role === "manager").length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 920 }}>
      <PageHeader
        title="Platform staff"
        sub={
          <>
            An <strong>owner</strong> can manage staff, kill switches, plan pricing, waivers, refunds, and offboarding. A{" "}
            <strong>manager</strong> handles day-to-day support: credits, caps, notes, and opening businesses.
          </>
        }
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span className="chip pending_payment">{ownerCount} {ownerCount === 1 ? "owner" : "owners"}</span>
            <span className="chip">{managerCount} {managerCount === 1 ? "manager" : "managers"}</span>
          </div>
        }
      />

      {me.role === "owner" && <InviteStaffCard />}

      <Card style={{ padding: "20px 26px 18px" }}>
        <StaffTable staff={staff} me={me} />
      </Card>

      {me.role !== "owner" && (
        <p style={{ margin: 0, fontSize: 13, color: "var(--text-tertiary)" }}>
          Only an owner can add staff, change roles, or revoke console access.
        </p>
      )}
    </div>
  );
}
