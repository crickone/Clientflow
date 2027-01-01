import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { deleteWorkflowFolder, updateWorkflowFolder } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const folderId = Number(id);
  if (!Number.isInteger(folderId) || folderId <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
  }

  let body: { name?: string; color?: string | null; position?: number } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const folder = updateWorkflowFolder(folderId, {
    name: typeof body.name === "string" ? body.name : undefined,
    color: body.color !== undefined ? (typeof body.color === "string" ? body.color : null) : undefined,
    position: typeof body.position === "number" ? body.position : undefined,
  });
  if (!folder) return NextResponse.json({ ok: false, error: "Folder not found." }, { status: 404 });
  return NextResponse.json({ ok: true, folder });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const folderId = Number(id);
  if (!Number.isInteger(folderId) || folderId <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
  }
  const deleted = deleteWorkflowFolder(folderId);
  if (!deleted) return NextResponse.json({ ok: false, error: "Folder not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
