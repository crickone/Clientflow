import { PageHeader } from "@/components/layout/PageHeader";
import { ProductsTabs } from "@/components/layout/ProductsTabs";
import { requireUser } from "@/lib/auth";
import { resolveCurrentTenant } from "@/lib/db/tenant";
import { getSchedulingMode } from "@/lib/settings";
import {
  listAssignableClients,
  listMemberships,
  listPurchased,
} from "@/lib/memberships";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import { canCollectDirectDebit, getGoCardlessConnection } from "@/lib/gocardless/connection";
import { todayIso } from "@/lib/timetable";
import { MembershipsView } from "@/components/memberships/MembershipsView";

export const dynamic = "force-dynamic";

export default async function MembershipsPage() {
  const me = await requireUser();
  const tenant = resolveCurrentTenant();
  const stripeConnected = tenant ? canTakePayments(getStripeConnection(tenant.id)) : false;
  const gocardlessConnected = tenant ? canCollectDirectDebit(getGoCardlessConnection(tenant.id)) : false;

  const catalog = listMemberships();
  const purchased = listPurchased({});
  const clients = listAssignableClients().map((c) => ({
    id: c.id,
    name: `${c.firstName} ${c.lastName ?? ""}`.trim(),
  }));

  const mode = getSchedulingMode();

  return (
    <div className="workspace-tabs-wrap">
      <ProductsTabs mode={mode} />
      <div className="app-page">
        <PageHeader
          eyebrow="Commerce"
          title="Memberships"
          subtitle="Recurring plans your clients subscribe to."
        />
        <MembershipsView
          catalog={catalog}
          purchased={purchased}
          clients={clients}
          today={todayIso()}
          stripeConnected={stripeConnected}
          gocardlessConnected={gocardlessConnected}
          isAdmin={me.role === "admin"}
        />
      </div>
    </div>
  );
}
