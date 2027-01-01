import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { dryRunWorkflow } from "@/lib/workflows/engine";
import type { WorkflowStep } from "@/lib/workflows/model";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  let body: {
    leadId?: number | null;
    clientId?: number | null;
    webhookPayload?: Record<string, unknown> | null;
    steps?: WorkflowStep[];
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }

  const wf = Array.isArray(body.steps) ? { ...existing, steps: body.steps } : existing;
  const result = await dryRunWorkflow(wf, {
    leadId: typeof body.leadId === "number" ? body.leadId : null,
    clientId: typeof body.clientId === "number" ? body.clientId : null,
    webhookPayload: body.webhookPayload && typeof body.webhookPayload === "object" ? body.webhookPayload : null,
  });

  return NextResponse.json({ ok: true, ...result });
}
