import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { isTaskPriority, isTaskStatus, type TaskSubtask } from "@/lib/tasks/model";
import {
  createTaskForTenant,
  listProjectsForTenant,
  listTasksForTenant,
} from "@/lib/tasks/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const tasks = listTasksForTenant(m.tenant.id);
  const projects = listProjectsForTenant(m.tenant.id);
  return NextResponse.json({ ok: true, tasks, projects }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  let body: {
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
    dueDate?: string | null;
    projectId?: number | null;
    tags?: string[];
    subtasks?: TaskSubtask[];
    assigneeUserId?: number | null;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return NextResponse.json({ ok: false, error: "Task title is required." }, { status: 400 });
  }

  const task = createTaskForTenant({
    tenantId: m.tenant.id,
    title,
    description: typeof body.description === "string" ? body.description : "",
    status: isTaskStatus(body.status) ? body.status : "todo",
    priority: isTaskPriority(body.priority) ? body.priority : "medium",
    dueDate: body.dueDate ?? null,
    projectId: typeof body.projectId === "number" ? body.projectId : null,
    tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === "string") : [],
    subtasks: Array.isArray(body.subtasks) ? body.subtasks : [],
    assigneeUserId: body.assigneeUserId === undefined ? m.user.id : body.assigneeUserId,
    createdByUserId: m.user.id,
    createdByName: (m.user.name || m.user.email).trim(),
  });

  return NextResponse.json({ ok: true, task });
}
