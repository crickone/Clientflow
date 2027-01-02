import { notFound } from "next/navigation";
import { LeadDetail } from "@/components/leads/LeadDetail";
import { CustomFieldsCard } from "@/components/people/CustomFieldsCard";
import { GhlImportCard } from "@/components/people/GhlImportCard";
import { PersonLinksCard } from "@/components/people/PersonLinksCard";
import { getEntityCustomFields, listCustomFields } from "@/lib/customFields/store";
import { mapEnabled } from "@/lib/adonisMap/access";
import { personLinksForLead } from "@/lib/adonisMap/decisions";
import { getCurrentMembership } from "@/lib/auth";
import { getImportedPerson } from "@/lib/ghlImport/store";
import { listAssignableStaff } from "@/lib/leadFlows/assignment";
import { listLeadCalls } from "@/lib/leadFlows/calls";
import { getLeadAutomationStatus } from "@/lib/workflows";
import { getLead } from "@/lib/leads";
import type { LeadMessage } from "@/lib/db/schema";
import { conversationThread } from "@/lib/conversation";
import { leadActivity } from "@/lib/leadActivity";
import { listStages } from "@/lib/pipeline/stageRepo";
import { getSchedulingMode } from "@/lib/settings";
import { voiceAvailability } from "@/lib/voice/dial";

export const dynamic = "force-dynamic";

export default async function LeadDetailPage(
  props: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ draft?: string; reply?: string }>;
  }
) {
  const params = await props.params;
  const sp = await props.searchParams;
  const id = Number(params.id);
  const lead = getLead(id);
  if (!lead) notFound();
  // The lead's own rows, and its client's chat when the lead is linked to one
  // (the client owns it). Rows read through from the client get ids of their own.
  const messages: LeadMessage[] = conversationThread({ type: "lead", id }, { view: "leadPage" }).map(({ from: _from, pageId, real: _real, ...m }) => ({
    ...m,
    id: pageId,
    leadId: id,
  }));
  const stages = listStages(lead.pipelineId);
  const voice = voiceAvailability();
  const membership = getCurrentMembership();
  const staff = membership ? listAssignableStaff(membership.tenant.id).map((s) => ({ userId: s.userId, name: s.name })) : [];
  const flow = getLeadAutomationStatus(id);
  const calls = listLeadCalls(id).map((c) => ({
    id: c.id,
    kind: c.kind,
    outcome: c.outcome,
    scheduledFor: c.scheduledFor,
    scheduledDay: c.scheduledDay,
    createdAt: c.createdAt,
  }));
  const personLinks = membership && mapEnabled(membership.tenant.id) ? personLinksForLead(membership.tenant.id, id) : null;
  const imported = getImportedPerson({ leadId: id });
  const customFieldValues = getEntityCustomFields("lead", id);
  const allCustomFields = listCustomFields();
  const showLinks = !!personLinks && (personLinks.linked.length > 0 || personLinks.reviews.length > 0);
  const activity = leadActivity(lead);

  return (
    <div className="app-page">
      <LeadDetail
        lead={lead}
        messages={messages}
        stages={stages}
        voice={voice}
        staff={staff}
        flow={flow}
        calls={calls}
        activity={activity}
        schedulingMode={getSchedulingMode()}
        initialDraft={sp.draft === "1"}
        initialChannel={sp.reply === "whatsapp" ? "whatsapp" : undefined}
        extras={
          <>
            <CustomFieldsCard
              entityType="lead"
              entityId={id}
              values={customFieldValues}
              allFields={allCustomFields}
            />
            {showLinks && personLinks && <PersonLinksCard linked={personLinks.linked} reviews={personLinks.reviews} />}
            {imported && <GhlImportCard person={imported} leadId={id} isAdmin={membership?.role === "admin"} />}
          </>
        }
      />
    </div>
  );
}
