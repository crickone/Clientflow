import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import {
  TRIGGER_MAP,
  validateWorkflowSteps,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";
import {
  deleteWorkflow,
  getWorkflowBuilderLookups,
  getWorkflowBySlugOrId,
  getWorkflowStepCounts,
  updateWorkflow,
} from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("user");
  if (denied) return denied;
  ensureLegacyAutomationsMigrated();
  const { id } = await ctx.params;
  const workflow = getWorkflowBySlugOrId(id);
  if (!workflow) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  const m = getCurrentMembership();
  const stepCounts = getWorkflowStepCounts(workflow.id);
  const lookups = m ? getWorkflowBuilderLookups(m.tenant.id) : null;
  return NextResponse.json(
    { ok: true, workflow, stepCounts, lookups },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  ensureLegacyAutomationsMigrated();
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  let body: {
    name?: string;
    description?: string;
    folderId?: number | null;
    status?: WorkflowStatus;
    triggerType?: WorkflowTriggerType;
    triggerConfig?: WorkflowTriggerConfig;
    steps?: WorkflowStep[];
    settings?: Partial<WorkflowSettings>;
    regenerateWebhookToken?: boolean;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (body.triggerType && !TRIGGER_MAP[body.triggerType]) {
    return NextResponse.json({ ok: false, error: "Unknown trigger type." }, { status: 400 });
  }

  const nextStatus = body.status ?? existing.status;
  const nextSteps = Array.isArray(body.steps) ? body.steps : existing.steps;
  if (nextStatus === "active") {
    const errs = validateWorkflowSteps(nextSteps);
    if (errs.length > 0) {
      return NextResponse.json({ ok: false, error: errs[0] }, { status: 400 });
    }
  }

  const workflow = updateWorkflow(existing.id, {
    name: typeof body.name === "string" ? body.name : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    folderId: body.folderId !== undefined ? (typeof body.folderId === "number" ? body.folderId : null) : undefined,
    status: body.status === "active" || body.status === "paused" || body.status === "draft" ? body.status : undefined,
    triggerType: body.triggerType,
    triggerConfig: body.triggerConfig,
    steps: Array.isArray(body.steps) ? body.steps : undefined,
    settings: body.settings,
    regenerateWebhookToken: Boolean(body.regenerateWebhookToken),
  });

  return NextResponse.json({ ok: true, workflow });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });
  deleteWorkflow(existing.id);
  return NextResponse.json({ ok: true });
}
