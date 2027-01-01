import { requireClientPage } from "@/lib/clientAuth";
import { clientMembership } from "@/lib/clientApp";
import { clientCreditStanding } from "@/lib/clientapp/selfBooking";
import { Badge } from "@/components/ui/Badge";
import { Card, dayLabel, PageTitle, SectionTitle } from "@/components/clientapp/ui";
import { CancelMembership } from "@/components/clientapp/CancelMembership";
import { businessContact } from "@/lib/agreements";
import { getTenantLocaleFor } from "@/lib/locale/regionStore";
import { pendingRequest } from "@/lib/cancellations";
import { resolveMemberBillingStanding } from "@/lib/memberships/billingModel";
import { getTenantBillingRailState } from "@/lib/memberships/billingRail";
import { signBillingSetupToken } from "@/lib/memberships/setupTokens";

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
  const { clientId, tenantId } = requireClientPage();
  const tl = getTenantLocaleFor(tenantId);
  const region = tl.region;
  const fmtMoney = (cents: number) => tl.formatCents(cents);
  const m = clientMembership(clientId);
  const notice = pendingRequest(clientId);
  const creditStanding = clientCreditStanding(clientId, tl.todayIso());
  const therapyBundles = creditStanding.bundles;
  const creditPackages = creditStanding.gymPacks;
  const hasPackages = therapyBundles.length > 0 || creditPackages.length > 0;
  const statusMeta = m ? membershipStatusMeta(m.status) : null;

  const activeBillingRail = getTenantBillingRailState(tenantId).activeRail;
  const billingTarget =
    m && m.status === "ending" && m.upcomingMembership ? m.upcomingMembership : m;
  const billingTargetStatus = billingTarget === m ? m?.status : "active";
  const billingStanding =
    billingTarget && billingTargetStatus
      ? resolveMemberBillingStanding({
          status: billingTargetStatus,
          stripeSubscriptionId: billingTarget.stripeSubscriptionId,
          stripeStatus: billingTarget.stripeStatus,
          gocardlessSubscriptionId: billingTarget.gocardlessSubscriptionId,
          gocardlessStatus: billingTarget.gocardlessStatus,
        })
      : null;
  const onStripe = Boolean(billingStanding?.onStripe);
  const onGoCardless = Boolean(billingStanding?.onGoCardless);
  const isPastDue = Boolean(billingStanding?.stripePastDue);
  const isGcPastDue = Boolean(billingStanding?.gocardlessPastDue);
  const showCardSetup = Boolean(
    activeBillingRail === "stripe" && billingTarget && billingStanding?.needsSetup,
  );
  const showDirectDebitSetup = Boolean(
    activeBillingRail === "gocardless" && billingTarget && billingStanding?.needsSetup,
  );
  const switchToken =
    showCardSetup && billingTarget ? signBillingSetupToken("stripe", tenantId, billingTarget.id) : null;
  const ddToken =
    showDirectDebitSetup && billingTarget
      ? signBillingSetupToken("gocardless", tenantId, billingTarget.id)
      : null;
  const nextBillingFormatted =
    billingTarget?.nextBillingDate
      ? dayLabel(billingTarget.nextBillingDate, { day: "numeric", month: "long", year: "numeric" })
      : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <PageTitle>{hasPackages ? "Plan & credits" : "Membership"}</PageTitle>

      {m && statusMeta ? (
        <>
          <Card style={{ padding: 20 }}>
            <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 22, color: "var(--text-primary)" }}>{m.name}</div>
            {m.category && <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>{m.category}</div>}
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 12 }}>
              <span style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 26, color: "var(--text-primary)" }}>{fmtMoney(m.priceCents)}</span>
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
            {onStripe && (
              <>
                <div style={{ height: 1, background: "var(--hairline)", margin: "10px 0" }} />
                <Row label="Automatic renewal" value="Card on file" />
              </>
            )}
            {onGoCardless && (
              <>
                <div style={{ height: 1, background: "var(--hairline)", margin: "10px 0" }} />
                <Row label="Automatic renewal" value="Direct Debit (GoCardless)" />
              </>
            )}
          </Card>

          {isPastDue && (
            <Card
              style={{
                borderColor: "rgba(251, 191, 36, 0.35)",
                background: "rgba(251, 191, 36, 0.08)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 600, color: "#fbbf24" }}>
                Payment card needs attention
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                Your latest automatic membership renewal could not be taken. Please contact {businessContact().name} to update your payment card and keep your plan active.
              </div>
            </Card>
          )}

          {m.upcomingMembership && (
            <Card style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                  Upcoming plan: {m.upcomingMembership.name}
                </span>
                <Badge tone="neutral">Starts {dayLabel(m.upcomingMembership.startDate, { day: "numeric", month: "short" })}</Badge>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                {fmtMoney(m.upcomingMembership.priceCents)} {formatCycle(m.upcomingMembership.billingInterval, m.upcomingMembership.billingCount)}
              </div>
            </Card>
          )}

          {isGcPastDue && (
            <Card
              style={{
                borderColor: "rgba(251, 191, 36, 0.35)",
                background: "rgba(251, 191, 36, 0.08)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 600, color: "#fbbf24" }}>
                Direct Debit needs attention
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                Your latest automatic Direct Debit payment could not be collected. Please contact {businessContact().name} to resolve your Direct Debit and keep your plan active.
              </div>
            </Card>
          )}

          {!isPastDue && showCardSetup && switchToken && billingTarget && (
            <Card style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                Confirm your card for automatic renewals
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                {nextBillingFormatted
                  ? `No payment is taken today. Your card is saved securely with Stripe and your next payment of ${fmtMoney(billingTarget.priceCents)} stays scheduled for ${nextBillingFormatted}.`
                  : "Confirm your card securely with Stripe so your renewals run automatically."}
              </div>
              <a
                href={`/m/${encodeURIComponent(switchToken)}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "11px 16px",
                  borderRadius: "var(--radius)",
                  background: "var(--accent)",
                  color: "var(--accent-contrast)",
                  fontSize: 13.5,
                  fontWeight: 600,
                  textDecoration: "none",
                  marginTop: 2,
                }}
              >
                Set up card on Stripe
              </a>
            </Card>
          )}

          {showDirectDebitSetup && ddToken && billingTarget && (
            <Card style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                Set up Direct Debit for automatic renewals
              </div>
              <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                {nextBillingFormatted
                  ? `No payment is taken today. Authorise your ${region.currency === "GBP" ? "Bacs Direct Debit" : "SEPA / Direct Debit"} mandate securely with GoCardless and your next payment of ${fmtMoney(billingTarget.priceCents)} stays scheduled for ${nextBillingFormatted}.`
                  : "Authorise your Direct Debit mandate securely with GoCardless so your renewals run automatically with zero card expiry issues."}
              </div>
              <a
                href={`/dd/${encodeURIComponent(ddToken)}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "11px 16px",
                  borderRadius: "var(--radius)",
                  background: "var(--accent)",
                  color: "var(--accent-contrast)",
                  fontSize: 13.5,
                  fontWeight: 600,
                  textDecoration: "none",
                  marginTop: 2,
                }}
              >
                Set up Direct Debit
              </a>
            </Card>
          )}

          {m.status !== "ending" && (
            <CancelMembership
              businessName={businessContact().name}
              membershipName={m.name}
              pendingSince={notice ? new Date(notice.requestedAt).toLocaleDateString(region.locale, { day: "numeric", month: "long", year: "numeric", timeZone: region.timeZone }) : null}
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
          {therapyBundles.map((p) => (
            <Card key={`bundle-${p.id}`} style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.name}</span>
                {p.expired ? (
                  <Badge tone="amber">Expired</Badge>
                ) : (
                  <Badge tone={p.available > 0 ? "green" : "neutral"}>{p.available} left</Badge>
                )}
              </div>
              <Row label="Used" value={`${p.sessionsUsed} of ${p.totalSessions} sessions`} />
              {p.booked > 0 && (
                <Row
                  label="Booked ahead"
                  value={`${p.booked} ${p.booked === 1 ? "session" : "sessions"} held`}
                />
              )}
              <Row label="Valid until" value={dayLabel(p.expiryDate, { day: "numeric", month: "short", year: "numeric" })} />
            </Card>
          ))}
          {creditPackages.map((p) => (
            <Card key={`pack-${p.id}`} style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{p.name}</span>
                {p.expired ? (
                  <Badge tone="amber">Expired</Badge>
                ) : (
                  <Badge tone={p.bookable ? "green" : "neutral"}>
                    {p.unlimited ? "Unlimited" : `${p.remaining} left`}
                  </Badge>
                )}
              </div>
              {!p.unlimited && (
                <Row label="Used" value={`${p.sessionsUsed} of ${p.totalSessions} sessions`} />
              )}
              {p.expiryDate && (
                <Row label="Valid until" value={dayLabel(p.expiryDate, { day: "numeric", month: "short", year: "numeric" })} />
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
