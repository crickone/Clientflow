import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { isTaskPriority, isTaskStatus, type TaskSubtask } from "@/lib/tasks/model";
import {
  deleteTaskForTenant,
  getTaskForTenant,
  updateTaskForTenant,
} from "@/lib/tasks/store";

export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ ok: false, error: "Invalid task id." }, { status: 400 });
  const task = getTaskForTenant(m.tenant.id, id);
  if (!task) return NextResponse.json({ ok: false, error: "Task not found." }, { status: 404 });
  return NextResponse.json({ ok: true, task });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ ok: false, error: "Invalid task id." }, { status: 400 });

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

  const updated = updateTaskForTenant(m.tenant.id, id, {
    title: typeof body.title === "string" ? body.title : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    status: isTaskStatus(body.status) ? body.status : undefined,
    priority: isTaskPriority(body.priority) ? body.priority : undefined,
    dueDate: body.dueDate !== undefined ? body.dueDate : undefined,
    projectId: body.projectId !== undefined ? body.projectId : undefined,
    tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === "string") : undefined,
    subtasks: Array.isArray(body.subtasks) ? body.subtasks : undefined,
    assigneeUserId: body.assigneeUserId !== undefined ? body.assigneeUserId : undefined,
  });

  if (!updated) return NextResponse.json({ ok: false, error: "Task not found." }, { status: 404 });
  return NextResponse.json({ ok: true, task: updated });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const denied = await guard("user");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ ok: false, error: "Invalid task id." }, { status: 400 });

  const ok = deleteTaskForTenant(m.tenant.id, id);
  if (!ok) return NextResponse.json({ ok: false, error: "Task not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
