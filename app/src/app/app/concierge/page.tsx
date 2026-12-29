import { PageTitle } from "@/components/clientapp/ui";
import { ClientConciergeView } from "@/components/clientapp/ClientConciergeView";
import { businessContact } from "@/lib/agreements";
import { requireClientPage } from "@/lib/clientAuth";
import { getSchedulingMode } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function ClientConciergePage(props: {
  searchParams?: Promise<{ q?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const { client } = requireClientPage();
  const business = businessContact().name;
  const schedulingMode = getSchedulingMode();
  const initialPrompt = typeof searchParams.q === "string" ? searchParams.q.slice(0, 200) : "";

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <PageTitle sub="Quick answers on your bookings, credits, receipts and recovery">
        Member help
      </PageTitle>
      <ClientConciergeView
        businessName={business}
        firstName={client.firstName ?? ""}
        initialPrompt={initialPrompt}
        schedulingMode={schedulingMode}
      />
    </div>
  );
}
