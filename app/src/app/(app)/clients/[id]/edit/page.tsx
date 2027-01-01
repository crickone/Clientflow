import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/PageHeader";
import { ClientForm } from "@/components/clients/ClientForm";
import { getClient } from "@/lib/queries";

export default async function EditClientPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  const id = Number(params.id);
  const client = await getClient(id);
  if (!client) notFound();
  const fullName = `${client.firstName} ${client.lastName ?? ""}`.trim() || "Client";
  return (
    <div className="app-page">
      <PageHeader
        back={{ href: `/clients/${client.id}`, label: fullName }}
        eyebrow="People"
        title={`Edit ${fullName}`}
      />
      <ClientForm client={client} />
    </div>
  );
}
