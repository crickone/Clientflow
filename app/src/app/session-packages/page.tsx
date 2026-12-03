import { PageHeader } from "@/components/layout/PageHeader";
import { ProductsTabs } from "@/components/layout/ProductsTabs";
import { requireUser } from "@/lib/auth";
import { getSchedulingMode } from "@/lib/settings";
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
        <PackagesView catalog={catalog} purchased={purchased} clients={clients} today={todayIso()} />
      </div>
    </div>
  );
}
