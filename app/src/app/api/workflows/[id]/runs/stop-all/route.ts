import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { stopAllRunsForWorkflow } from "@/lib/workflows/engine";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  let reason = "Stopped all runs by staff";
  try {
    const body = await req.json();
    if (body && typeof body.reason === "string" && body.reason.trim()) {
      reason = body.reason.trim().slice(0, 200);
    }
  } catch {
    // default reason
  }

  const stopped = stopAllRunsForWorkflow(existing.id, reason);
  return NextResponse.json({ ok: true, stopped });
}
