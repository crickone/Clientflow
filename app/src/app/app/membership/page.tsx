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

function formatCycle(interval: string, count: number): string {
  const unit = count === 1 ? interval : `${interval}s`;
  return count === 1 ? `/ ${unit}` : `/ ${count} ${unit}`;
}

function membershipStatusMeta(status: "active" | "ending" | "frozen"): { label: string; tone: "green" | "amber" } {
  if (status === "frozen") return { label: "Frozen", tone: "amber" };
  if (status === "ending") return { label: "Ending", tone: "amber" };
  return { label: "Active", tone: "green" };
}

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
  const statusMeta = m ? membershipStatusMeta(m.status) : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <PageTitle>{hasPackages ? "Plan & credits" : "Membership"}</PageTitle>

      {m && statusMeta ? (
        <>
          <Card style={{ padding: 20 }}>
            <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 22, color: "var(--text-primary)" }}>{m.name}</div>
            {m.category && <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>{m.category}</div>}
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 12 }}>
              <span style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 26, color: "var(--text-primary)" }}>{euros(m.priceCents)}</span>
              <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{formatCycle(m.billingInterval, m.billingCount)}</span>
            </div>
            <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
              {m.status !== "frozen" && !m.unlimitedSessions && m.sessionsQuantity > 0 && (
                <Badge tone={m.sessionsUsed >= m.sessionsQuantity ? "amber" : "neutral"}>
                  {Math.max(0, m.sessionsQuantity - m.sessionsUsed)} of {m.sessionsQuantity} left
                </Badge>
              )}
              {m.status !== "frozen" && m.unlimitedSessions && (
                <Badge tone="neutral">Unlimited sessions</Badge>
              )}
            </div>
            {m.status === "frozen" && (
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 10, lineHeight: 1.45 }}>
                Your membership is currently frozen. Class bookings on this plan are paused until it resumes.
              </div>
            )}
          </Card>

          <Card>
            <Row label="Started" value={dayLabel(m.startDate, { day: "numeric", month: "long", year: "numeric" })} />
            <div style={{ height: 1, background: "var(--hairline)", margin: "10px 0" }} />
            {m.status === "ending" ? (
              <Row label="Ends" value={m.endDate ? dayLabel(m.endDate, { day: "numeric", month: "long", year: "numeric" }) : "—"} />
            ) : m.status === "frozen" ? (
              <Row label="Resumes" value={m.nextBillingDate ? dayLabel(m.nextBillingDate, { day: "numeric", month: "long", year: "numeric" }) : "—"} />
            ) : (
              <Row label="Next billing" value={m.nextBillingDate ? dayLabel(m.nextBillingDate, { day: "numeric", month: "long", year: "numeric" }) : "—"} />
            )}
            <div style={{ height: 1, background: "var(--hairline)", margin: "10px 0" }} />
            {m.unlimitedSessions ? (
              <Row label="Sessions" value="Unlimited" />
            ) : (
              <>
                <Row label="Sessions this period" value={`${m.sessionsUsed} of ${m.sessionsQuantity} used`} />
                <div style={{ height: 1, background: "var(--hairline)", margin: "10px 0" }} />
                <Row
                  label="Current period"
                  value={`${dayLabel(m.periodStart, { day: "numeric", month: "short" })} – ${dayLabel(m.periodEnd, { day: "numeric", month: "short" })}`}
                />
              </>
            )}
          </Card>

          {m.status !== "ending" && (
            <CancelMembership
              businessName={businessContact().name}
              membershipName={m.name}
              pendingSince={notice ? new Date(notice.requestedAt).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" }) : null}
            />
          )}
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
