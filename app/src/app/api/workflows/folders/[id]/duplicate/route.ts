import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { duplicateWorkflowFolder } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const folderId = Number(id);
  if (!Number.isInteger(folderId) || folderId <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid folder id." }, { status: 400 });
  }

  const result = duplicateWorkflowFolder(folderId);
  if (!result) return NextResponse.json({ ok: false, error: "Folder not found." }, { status: 404 });
  return NextResponse.json({ ok: true, folder: result.folder, workflows: result.workflows }, { status: 201 });
}
