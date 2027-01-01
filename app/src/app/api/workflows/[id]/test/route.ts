import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { dryRunWorkflow } from "@/lib/workflows/engine";
import {
  TRIGGER_MAP,
  type WorkflowSettings,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  let body: {
    leadId?: number | null;
    clientId?: number | null;
    webhookPayload?: Record<string, unknown> | null;
    triggerType?: WorkflowTriggerType;
    triggerConfig?: WorkflowTriggerConfig;
    settings?: Partial<WorkflowSettings>;
    steps?: WorkflowStep[];
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }

  const wf = {
    ...existing,
    triggerType: body.triggerType && TRIGGER_MAP[body.triggerType] ? body.triggerType : existing.triggerType,
    triggerConfig:
      body.triggerConfig && typeof body.triggerConfig === "object" ? body.triggerConfig : existing.triggerConfig,
    settings:
      body.settings && typeof body.settings === "object"
        ? { ...existing.settings, ...body.settings }
        : existing.settings,
    steps: Array.isArray(body.steps) ? body.steps : existing.steps,
  };

  const result = await dryRunWorkflow(wf, {
    leadId: typeof body.leadId === "number" ? body.leadId : null,
    clientId: typeof body.clientId === "number" ? body.clientId : null,
    webhookPayload:
      body.webhookPayload && typeof body.webhookPayload === "object"
        ? body.webhookPayload
        : existing.lastWebhookPayload ?? null,
  });

  return NextResponse.json({ ok: true, ...result });
}
