import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { duplicateWorkflow, getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });
  const copy = duplicateWorkflow(existing.id);
  if (!copy) return NextResponse.json({ ok: false, error: "Could not duplicate workflow." }, { status: 500 });
  return NextResponse.json({ ok: true, workflow: copy }, { status: 201 });
}
