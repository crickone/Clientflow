import Link from "next/link";

import { KillSwitches } from "@/components/fleet/KillSwitches";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { api } from "@/lib/api";
import { requireAdminSession } from "@/lib/session";
import type { FleetResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SwitchesPage() {
  const [me, { killSwitches }] = await Promise.all([
    requireAdminSession(),
    api<FleetResponse>("/fleet", { revalidate: 15, tags: ["fleet"] }),
  ]);

  const switches = killSwitches ?? [];
  const stopped = switches.filter((s) => s.stopped);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Platform switches"
        sub="Emergency stops affecting every business at once. Queued work pauses safely and resumes when restarted."
        actions={
          <Link href="/audit?action=fleet.kill-switch" className="btn btn--secondary btn--sm">
            Switch history
          </Link>
        }
      />

      {stopped.length > 0 ? (
        <Card
          role="alert"
          style={{
            padding: "16px 20px",
            borderColor: "color-mix(in srgb, var(--danger) 50%, transparent)",
            background: "linear-gradient(180deg, rgba(248, 81, 73, 0.12), rgba(248, 81, 73, 0.04))",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--red)" }}>
              {stopped.length === 1
                ? `${stopped[0].label} is currently stopped across the fleet`
                : `${stopped.length} platform systems are currently stopped across the fleet`}
            </div>
            <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              {stopped.map((s) => (s.reason ? `${s.label}: ${s.reason}` : s.label)).join(" · ")}
            </div>
          </div>
          <span className="chip suspended">Emergency stop active</span>
        </Card>
      ) : (
        <Card
          style={{
            padding: "14px 20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
            All platform systems are running normally across the fleet.
          </span>
          <span className="chip active">All systems running</span>
        </Card>
      )}

      <KillSwitches switches={switches} isOwner={me.role === "owner"} />
    </div>
  );
}
