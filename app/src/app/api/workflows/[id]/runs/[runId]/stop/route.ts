import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { stopWorkflowRunById } from "@/lib/workflows/engine";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string; runId: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id, runId } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });
  const numericRunId = Number(runId);
  if (!Number.isInteger(numericRunId) || numericRunId <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid run id." }, { status: 400 });
  }
  const stopped = stopWorkflowRunById(numericRunId, "Stopped by staff");
  return NextResponse.json({ ok: true, stopped });
}
