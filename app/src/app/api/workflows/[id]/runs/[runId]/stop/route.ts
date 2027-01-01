import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { guard } from "@/lib/api/guard";
import { db, schema } from "@/lib/db";
import { stopFlows } from "@/lib/leadFlows/runs";
import { stopWorkflowRunById } from "@/lib/workflows/engine";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; runId: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id, runId } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  const numericRunId = Number(runId);
  if (!Number.isInteger(numericRunId) || numericRunId <= 0) {
    return NextResponse.json({ ok: false, error: "Invalid run id." }, { status: 400 });
  }

  let source: string = "workflow";
  try {
    const body = await req.json();
    if (body && typeof body.source === "string") source = body.source;
  } catch {
    source = "workflow";
  }

  if (source === "legacy_run" && existing.legacyTriggerKey) {
    const lr = db
      .select({ leadId: schema.leadFlowRuns.leadId })
      .from(schema.leadFlowRuns)
      .where(eq(schema.leadFlowRuns.id, numericRunId))
      .get();
    if (!lr) return NextResponse.json({ ok: true, stopped: false });
    const count = stopFlows(lr.leadId, "Stopped by staff", { only: [existing.legacyTriggerKey] });
    return NextResponse.json({ ok: true, stopped: count > 0 });
  }

  const stopped = stopWorkflowRunById(numericRunId, "Stopped by staff");
  return NextResponse.json({ ok: true, stopped });
}
