import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { controlSqlite } from "@/lib/db/control";
import { guardPlatform } from "@/lib/platform/auth";
import { recordAudit, requestIp } from "@/lib/platform/audit";
import { parseId } from "@/lib/platform/routeTenant";
import { deleteTask, listTasks, setTaskDone } from "@/lib/platform/tasks";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const sp = req.nextUrl.searchParams;
  const raw = sp.get("assignedTo");
  const assignedTo = raw === null ? undefined : parseId(raw);
  if (assignedTo === null) return NextResponse.json({ ok: false, error: "That request does not make sense." }, { status: 400 });
  return NextResponse.json({ tasks: listTasks({ assignedTo, open: sp.get("open") === "1" }) });
}

export async function PATCH(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const parsed = z.object({ id: z.number().int().positive(), done: z.boolean() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "That request does not make sense." }, { status: 400 });
  const row = controlSqlite.prepare("SELECT tenant_id FROM platform_tasks WHERE id = ?").get(parsed.data.id) as { tenant_id: number | null } | undefined;
  if (!row) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  setTaskDone(parsed.data.id, parsed.data.done);
  recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: row.tenant_id, action: "task.done", detail: { id: parsed.data.id, done: parsed.data.done }, ip: requestIp(req) });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const g = guardPlatform(req);
  if (g instanceof Response) return g;
  const taskId = parseId(req.nextUrl.searchParams.get("id"));
  if (!taskId) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const row = controlSqlite.prepare("SELECT tenant_id FROM platform_tasks WHERE id = ?").get(taskId) as { tenant_id: number | null } | undefined;
  if (!row) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  deleteTask(taskId);
  recordAudit({ actorUserId: g.userId, actorEmail: g.email, actorRole: g.role, tenantId: row.tenant_id, action: "task.delete", detail: { id: taskId }, ip: requestIp(req) });
  return NextResponse.json({ ok: true });
}
