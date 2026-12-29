import { PageTitle } from "@/components/clientapp/ui";
import { ClientConciergeView } from "@/components/clientapp/ClientConciergeView";
import { businessContact } from "@/lib/agreements";
import { requireClientPage } from "@/lib/clientAuth";

export const dynamic = "force-dynamic";

export default async function ClientConciergePage(props: {
  searchParams?: Promise<{ q?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const { client } = requireClientPage();
  const business = businessContact().name;
  const initialPrompt = typeof searchParams.q === "string" ? searchParams.q.slice(0, 200) : "";

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <PageTitle sub="24/7 answers on your bookings, credits, receipts and recovery">
        Member assistant
      </PageTitle>
      <ClientConciergeView
        businessName={business}
        firstName={client.firstName ?? ""}
        initialPrompt={initialPrompt}
      />
    </div>
  );
}
