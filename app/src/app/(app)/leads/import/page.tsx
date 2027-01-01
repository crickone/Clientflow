import { asc } from "drizzle-orm";

import { requireAdminPage } from "@/lib/auth";
import { db } from "@/lib/db";
import { clients, leads } from "@/lib/db/schema";
import { defaultPipelineId, listPipelines } from "@/lib/pipeline/pipelineRepo";
import { listStages, resolveEntryStageId } from "@/lib/pipeline/stageRepo";
import { PageHeader } from "@/components/layout/PageHeader";
import { LeadImportWizard, type BoardOption } from "@/components/leads/LeadImportWizard";

export const dynamic = "force-dynamic";

const hasContact = (p: { email: string | null; phone: string | null }) => Boolean((p.email ?? "").trim() || (p.phone ?? "").trim());

export default async function ImportLeadsPage() {
  await requireAdminPage();

  const boards: BoardOption[] = listPipelines().map((p) => ({
    id: p.id,
    name: p.name,
    entryStageId: resolveEntryStageId(p.id),
    stages: listStages(p.id).map((s) => ({ id: s.id, name: s.name })),
  }));

  // In id order, as the import loads them (lib/leads/importList.ts), so the
  // preview matches people the way the import will.
  const existingLeads = db
    .select({ firstName: leads.firstName, lastName: leads.lastName, email: leads.email, phone: leads.phone })
    .from(leads)
    .orderBy(asc(leads.id))
    .all()
    .filter(hasContact);
  const existingClients = db
    .select({ firstName: clients.firstName, email: clients.email, phone: clients.phone })
    .from(clients)
    .orderBy(asc(clients.id))
    .all()
    .filter(hasContact);

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/leads", label: "Leads" }}
        eyebrow="Pipeline"
        title="Import leads"
        subtitle="Upload a lead list, match its columns, and pick where the leads go."
      />
      <LeadImportWizard boards={boards} defaultBoardId={defaultPipelineId()} existingLeads={existingLeads} existingClients={existingClients} />
    </div>
  );
}
