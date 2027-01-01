import { getCurrentMembership, requireUser } from "@/lib/auth";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import { redactWorkflowSecrets } from "@/lib/workflows/model";
import {
  ensureStarterWorkflowFolders,
  listWorkflowFolders,
  listWorkflows,
} from "@/lib/workflows/store";
import { WorkflowsListClient } from "@/components/automations/WorkflowsListClient";

export const dynamic = "force-dynamic";

export default async function AutomationsPage(props: {
  searchParams: Promise<{ folder?: string; status?: string; q?: string }>;
}) {
  await requireUser();
  const isAdmin = getCurrentMembership()?.role === "admin";
  ensureLegacyAutomationsMigrated();
  ensureStarterWorkflowFolders();
  const rawWorkflows = listWorkflows();
  const workflows = isAdmin ? rawWorkflows : rawWorkflows.map((w) => redactWorkflowSecrets(w));
  const folders = listWorkflowFolders();
  const sp = await props.searchParams;

  return (
    <WorkflowsListClient
      initialWorkflows={workflows}
      initialFolders={folders}
      isAdmin={isAdmin}
      initialFolderParam={sp.folder}
      initialStatusParam={sp.status}
      initialQueryParam={sp.q}
    />
  );
}
