import { and, eq } from "drizzle-orm";

import { requireClientPage } from "@/lib/clientAuth";
import { clientMembership } from "@/lib/clientApp";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import { listClientGymPackages } from "@/lib/sessionPackages";
import { Badge } from "@/components/ui/Badge";
import { Card, dayLabel, euros, PageTitle, SectionTitle } from "@/components/clientapp/ui";
import { CancelMembership } from "@/components/clientapp/CancelMembership";
import { businessContact } from "@/lib/agreements";
import { pendingRequest } from "@/lib/cancellations";

export const dynamic = "force-dynamic";

export default async function ClientMembershipPage() {
  const { clientId } = requireClientPage();
  const m = clientMembership(clientId);
  const notice = pendingRequest(clientId);
  const therapyBundles = db
    .select()
    .from(packages)
    .where(and(eq(packages.clientId, clientId), eq(packages.isActive, true)))
    .all();
  const creditPackages = listClientGymPackages(clientId).filter((p) => p.status === "active");
  const hasPackages = therapyBundles.length > 0 || creditPackages.length > 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <PageTitle>{hasPackages ? "Plan & credits" : "Membership"}</PageTitle>

      {m ? (
        <>
          <Card style={{ padding: 20 }}>
            <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 22, color: "var(--text-primary)" }}>{m.name}</div>
            {m.category && <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>{m.category}</div>}
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 12 }}>
              <span style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 26, color: "var(--text-primary)" }}>{euros(m.priceCents)}</span>
              <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>/ month</span>
            </div>
            <div style={{ marginTop: 12 }}>
              <Badge tone="green">{m.status}</Badge>
            </div>
          </Card>

          <Card>
            <Row label="Started" value={dayLabel(m.startDate, { day: "numeric", month: "long", year: "numeric" })} />
            <div style={{ height: 1, background: "var(--hairline)", margin: "10px 0" }} />
            <Row label="Next billing" value={m.nextBillingDate ? dayLabel(m.nextBillingDate, { day: "numeric", month: "long", year: "numeric" }) : "—"} />
          </Card>

          <CancelMembership
            businessName={businessContact().name}
            membershipName={m.name}
            pendingSince={notice ? new Date(notice.requestedAt).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" }) : null}
          />
        </>
      ) : !hasPackages ? (
        <Card>
          <div style={{ fontSize: 14, color: "var(--text-primary)", fontWeight: 600 }}>No active plan</div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>
            Speak with {businessContact().name} to set up a membership or session bundle.
          </div>
        </Card>
      ) : null}

      {hasPackages && (
        <div style={{ display: "grid", gap: 10 }}>
          <SectionTitle>Session bundles & credits</SectionTitle>
          {therapyBundles.map((p) => {
            const left = Math.max(0, p.totalSessions - p.sessionsUsed);
            return (
              <Card key={`bundle-${p.id}`} style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.packageName}</span>
                  <Badge tone={left > 0 ? "green" : "neutral"}>{left} left</Badge>
                </div>
                <Row label="Used" value={`${p.sessionsUsed} of ${p.totalSessions} sessions`} />
                <Row label="Valid until" value={dayLabel(p.expiryDate, { day: "numeric", month: "short", year: "numeric" })} />
              </Card>
            );
          })}
          {creditPackages.map((p) => (
            <Card key={`pack-${p.id}`} style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.packageName}</span>
                <Badge tone="green">
                  {p.unlimitedSessions ? "Unlimited" : `${Math.max(0, p.sessionsTotal - p.sessionsUsed)} left`}
                </Badge>
              </div>
              {!p.unlimitedSessions && (
                <Row label="Used" value={`${p.sessionsUsed} of ${p.sessionsTotal} sessions`} />
              )}
              {p.endDate && (
                <Row label="Valid until" value={dayLabel(p.endDate, { day: "numeric", month: "short", year: "numeric" })} />
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{label}</span>
      <span style={{ fontSize: 13.5, color: "var(--text-primary)", fontWeight: 500 }}>{value}</span>
    </div>
  );
}
