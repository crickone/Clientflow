import { getCurrentMembership, requireUser } from "@/lib/auth";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import { listWorkflows } from "@/lib/workflows/store";
import { WorkflowsListClient } from "@/components/automations/WorkflowsListClient";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  await requireUser();
  const isAdmin = getCurrentMembership()?.role === "admin";
  ensureLegacyAutomationsMigrated();
  const workflows = listWorkflows();
  return <WorkflowsListClient initialWorkflows={workflows} isAdmin={isAdmin} />;
}
