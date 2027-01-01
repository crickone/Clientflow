import { getCurrentMembership, requireUser } from "@/lib/auth";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import {
  ensureStarterWorkflowFolders,
  listWorkflowFolders,
  listWorkflows,
} from "@/lib/workflows/store";
import { WorkflowsListClient } from "@/components/automations/WorkflowsListClient";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  await requireUser();
  const isAdmin = getCurrentMembership()?.role === "admin";
  ensureLegacyAutomationsMigrated();
  ensureStarterWorkflowFolders();
  const workflows = listWorkflows();
  const folders = listWorkflowFolders();
  return (
    <WorkflowsListClient
      initialWorkflows={workflows}
      initialFolders={folders}
      isAdmin={isAdmin}
    />
  );
}
