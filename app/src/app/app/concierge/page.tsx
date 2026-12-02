import { PageTitle } from "@/components/clientapp/ui";
import { ClientConciergeView } from "@/components/clientapp/ClientConciergeView";
import { businessContact } from "@/lib/agreements";
import { requireClientPage } from "@/lib/clientAuth";

export const dynamic = "force-dynamic";

export default async function ClientConciergePage() {
  const { client } = requireClientPage();
  const business = businessContact().name;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <PageTitle sub="24/7 answers on your bookings, credits, receipts and recovery">
        Member assistant
      </PageTitle>
      <ClientConciergeView businessName={business} firstName={client.firstName ?? ""} />
    </div>
  );
}
