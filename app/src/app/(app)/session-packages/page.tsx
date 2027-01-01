import { PageHeader } from "@/components/layout/PageHeader";
import { ProductsTabs } from "@/components/layout/ProductsTabs";
import { requireUser } from "@/lib/auth";
import { getSchedulingMode } from "@/lib/settings";
import { listMemberships } from "@/lib/memberships";
import {
  listAssignableClients,
  listPackagePlans,
  listPurchasedPackages,
} from "@/lib/sessionPackages";
import { todayIso } from "@/lib/timetable";
import { PackagesView } from "@/components/packages/PackagesView";

export const dynamic = "force-dynamic";

export default async function SessionPackagesPage() {
  await requireUser();

  const catalog = listPackagePlans();
  const purchased = listPurchasedPackages({});
  const memberships = listMemberships().map((m) => ({
    id: m.id,
    name: m.name,
  }));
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
          title="Package plans"
          subtitle="Prepaid session-credit bundles clients buy and draw down."
        />
        <PackagesView
          catalog={catalog}
          purchased={purchased}
          clients={clients}
          memberships={memberships}
          today={todayIso()}
        />
      </div>
    </div>
  );
}
