import { PageHeader } from "@/components/layout/PageHeader";
import { SellPackageForm } from "@/components/packages/SellPackageForm";
import { db } from "@/lib/db";
import { clients, packageTemplates, therapies } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function NewPackagePage(
  props: {
    searchParams: Promise<{ client?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const therapyList = db
    .select()
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .all();
  const clientList = db.select().from(clients).all();
  const templates = db
    .select()
    .from(packageTemplates)
    .where(eq(packageTemplates.isActive, true))
    .all();
  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/packages", label: "Session bundles" }}
        eyebrow="Commerce"
        title="Sell session bundle"
      />
      <SellPackageForm
        clients={clientList}
        therapies={therapyList}
        templates={templates}
        defaultClientId={searchParams.client ? Number(searchParams.client) : undefined}
      />
    </div>
  );
}
