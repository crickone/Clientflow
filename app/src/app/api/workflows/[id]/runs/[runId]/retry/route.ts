import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { retryWorkflowRun } from "@/lib/workflows/engine";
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

  let fromStepId: string | null = null;
  try {
    const body = await req.json();
    if (body && typeof body.fromStepId === "string" && body.fromStepId.trim()) {
      fromStepId = body.fromStepId.trim();
    }
  } catch {
    fromStepId = null;
  }

  const res = await retryWorkflowRun(existing.id, numericRunId, { fromStepId });
  if (!res.ok) {
    const status = res.error.toLowerCase().includes("not found") ? 404 : 400;
    return NextResponse.json({ ok: false, error: res.error }, { status });
  }

  return NextResponse.json({ ok: true, runId: res.runId, status: res.status });
}
