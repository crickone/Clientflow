import { notFound } from "next/navigation";

import { getCurrentMembership, requireUser } from "@/lib/auth";
import { getAppBaseUrl } from "@/lib/appUrl";
import { getBusinessProfile } from "@/lib/businessProfile";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import {
  getWorkflowBuilderLookups,
  getWorkflowBySlugOrId,
  getWorkflowStepCounts,
} from "@/lib/workflows/store";
import { WorkflowBuilderClient } from "@/components/automations/WorkflowBuilderClient";

export const dynamic = "force-dynamic";

export default async function WorkflowDetailPage(props: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await props.params;
  await requireUser();
  const m = getCurrentMembership();
  const isAdmin = m?.role === "admin";

  ensureLegacyAutomationsMigrated();
  const workflow = getWorkflowBySlugOrId(key);
  if (!workflow) notFound();

  const stepCounts = getWorkflowStepCounts(workflow.id);
  const lookups = m ? getWorkflowBuilderLookups(m.tenant.id) : null;
  const businessName = getBusinessProfile().businessName;
  const appBaseUrl = getAppBaseUrl();

  return (
    <WorkflowBuilderClient
      initial={workflow}
      stepCounts={stepCounts}
      lookups={lookups}
      businessName={businessName}
      appBaseUrl={appBaseUrl}
      isAdmin={isAdmin}
    />
  );
}
