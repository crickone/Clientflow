import { PageHeader } from "@/components/layout/PageHeader";
import { GoCardlessSettings } from "@/components/settings/GoCardlessSettings";
import { PaymentRoutingCard } from "@/components/settings/PaymentRoutingCard";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { gocardlessConfigured, gocardlessMode } from "@/lib/gocardless/api";
import { getGoCardlessConnection } from "@/lib/gocardless/connection";
import { getTenantBillingRailState } from "@/lib/memberships/billingRail";
import { db } from "@/lib/db";
import { clientMemberships } from "@/lib/db/schema";
import { isNotNull } from "drizzle-orm";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  cancelled: "GoCardless was not connected because the authorisation was cancelled.",
  not_configured: "GoCardless Partner credentials are not configured on the platform yet.",
  signing_unavailable: "Session signing secret is missing. Contact support.",
  state_mismatch: "GoCardless sign-in expired or belonged to another account. Please try again.",
  missing_code: "GoCardless did not return an authorisation code. Please try again.",
  in_use: "That GoCardless organisation is already connected to another business here.",
};

export default async function GoCardlessSettingsPage(props: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const searchParams = await props.searchParams;
  await requireAdminPage();
  const tenantId = getCurrentMembership()!.tenant.id;
  const conn = getGoCardlessConnection(tenantId);
  const railState = getTenantBillingRailState(tenantId);
  const error = searchParams.error
    ? ERRORS[searchParams.error] ?? `GoCardless could not connect: ${searchParams.error.slice(0, 200)}`
    : null;

  const activeMandates = conn
    ? db
        .select({ id: clientMemberships.id, status: clientMemberships.gocardlessStatus })
        .from(clientMemberships)
        .where(isNotNull(clientMemberships.gocardlessMandateId))
        .all()
        .filter((r) => r.status === "active").length
    : 0;

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Integrations"
        title="GoCardless Direct Debit"
        subtitle="Collect recurring SEPA Core (EUR) and Bacs (GBP) Direct Debit memberships with zero card expiry churn."
      />
      <PaymentRoutingCard state={railState} />
      <GoCardlessSettings
        configured={gocardlessConfigured()}
        platformEnv={gocardlessMode()}
        connection={
          conn
            ? {
                organisationId: conn.organisationId,
                creditorName: conn.creditorName,
                email: conn.email,
                environment: conn.environment,
                schemes: conn.schemes,
                verificationStatus: conn.verificationStatus,
                connectedAt: conn.connectedAt,
              }
            : null
        }
        activeMandates={activeMandates}
        justConnected={searchParams.connected === "1"}
        error={error}
      />
    </div>
  );
}
