import { notFound } from "next/navigation";

import { getCurrentMembership, requireUser } from "@/lib/auth";
import { getAppBaseUrl } from "@/lib/appUrl";
import { getBusinessProfile } from "@/lib/businessProfile";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import { redactWorkflowSecrets } from "@/lib/workflows/model";
import {
  getWorkflowBuilderLookups,
  getWorkflowBySlugOrId,
  getWorkflowStepCounts,
} from "@/lib/workflows/store";
import { WorkflowBuilderClient } from "@/components/automations/WorkflowBuilderClient";

export const dynamic = "force-dynamic";

export default async function WorkflowDetailPage(props: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { key } = await props.params;
  const sp = await props.searchParams;
  const user = await requireUser();
  const m = getCurrentMembership();
  const isAdmin = m?.role === "admin";

  ensureLegacyAutomationsMigrated();
  const rawWorkflow = getWorkflowBySlugOrId(key);
  if (!rawWorkflow) notFound();
  const workflow = isAdmin ? rawWorkflow : redactWorkflowSecrets(rawWorkflow);

  const stepCounts = getWorkflowStepCounts(workflow.id);
  const lookups = m ? getWorkflowBuilderLookups(m.tenant.id) : null;
  const profile = getBusinessProfile();
  const appBaseUrl = getAppBaseUrl();
  const initialTab =
    sp.tab === "runs" || sp.tab === "settings" || sp.tab === "builder" ? sp.tab : "builder";

  return (
    <WorkflowBuilderClient
      initial={workflow}
      stepCounts={stepCounts}
      lookups={lookups}
      businessName={profile.businessName}
      appBaseUrl={appBaseUrl}
      isAdmin={isAdmin}
      initialTab={initialTab}
      currentUserEmail={user.email ?? ""}
    />
  );
}
