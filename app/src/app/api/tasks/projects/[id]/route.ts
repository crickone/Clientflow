import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { deleteProjectForTenant, updateProjectForTenant } from "@/lib/tasks/store";

export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  return /^\d+$/.test(raw) ? Number(raw) : null;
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
  if (!id) return NextResponse.json({ ok: false, error: "Invalid project id." }, { status: 400 });

  let body: { name?: string; color?: string; description?: string } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const project = updateProjectForTenant(m.tenant.id, id, {
    name: typeof body.name === "string" ? body.name : undefined,
    color: typeof body.color === "string" ? body.color : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
  });
  if (!project) return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  return NextResponse.json({ ok: true, project });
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
  if (!id) return NextResponse.json({ ok: false, error: "Invalid project id." }, { status: 400 });

  const ok = deleteProjectForTenant(m.tenant.id, id);
  if (!ok) return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
