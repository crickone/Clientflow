import { redirect } from "next/navigation";

import { getCurrentMembership } from "@/lib/auth";
import { getTenantLocale } from "@/lib/locale/regionStore";
import {
  listProjectsForTenant,
  listTasksForTenant,
  listTenantTaskMembers,
} from "@/lib/tasks/store";
import { TasksWorkspace } from "@/components/tasks/TasksWorkspace";

export const dynamic = "force-dynamic";

export default async function TasksPage() {
  const m = getCurrentMembership();
  if (!m) redirect("/login");

  const tl = getTenantLocale();
  const now = Date.now();
  const todayIso = tl.localDay(now);
  const weekEndIso = tl.localDay(now + 7 * 86_400_000);

  const tasks = listTasksForTenant(m.tenant.id);
  const projects = listProjectsForTenant(m.tenant.id);
  const members = listTenantTaskMembers(m.tenant.id);

  return (
    <TasksWorkspace
      initialTasks={tasks}
      initialProjects={projects}
      members={members}
      currentUserId={m.user.id}
      currentUserName={(m.user.name || m.user.email).trim()}
      todayIso={todayIso}
      weekEndIso={weekEndIso}
    />
  );
}
