import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { ensureLegacyAutomationsMigrated } from "@/lib/workflows/migrateLegacy";
import {
  redactWorkflowSecrets,
  TRIGGER_MAP,
  validateWorkflowSteps,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";
import { createWorkflow, ensureStarterWorkflowFolders, listWorkflowFolders, listWorkflows } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await guard("user");
  if (denied) return denied;
  ensureLegacyAutomationsMigrated();
  ensureStarterWorkflowFolders();
  const m = getCurrentMembership();
  const isAdmin = m?.role === "admin";
  const rawWorkflows = listWorkflows();
  const workflows = isAdmin ? rawWorkflows : rawWorkflows.map((w) => redactWorkflowSecrets(w));
  const folders = listWorkflowFolders();
  return NextResponse.json({ ok: true, workflows, folders }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const denied = await guard("admin");
  if (denied) return denied;
  ensureLegacyAutomationsMigrated();

  let body: {
    name?: string;
    description?: string;
    folderId?: number | null;
    triggerType?: WorkflowTriggerType;
    triggerConfig?: WorkflowTriggerConfig;
    steps?: WorkflowStep[];
    settings?: Partial<WorkflowSettings>;
    status?: WorkflowStatus;
    templateId?: string | null;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (body.triggerType && !TRIGGER_MAP[body.triggerType]) {
    return NextResponse.json({ ok: false, error: "Unknown trigger type." }, { status: 400 });
  }
  if (body.status !== undefined && body.status !== "active" && body.status !== "paused" && body.status !== "draft") {
    return NextResponse.json({ ok: false, error: "Invalid workflow status." }, { status: 400 });
  }
  if (Array.isArray(body.steps)) {
    const errs = validateWorkflowSteps(body.steps);
    if (errs.length > 0 && body.status === "active") {
      return NextResponse.json({ ok: false, error: errs[0], errors: errs }, { status: 400 });
    }
  }

  const workflow = createWorkflow({
    name: typeof body.name === "string" ? body.name : undefined,
    description: typeof body.description === "string" ? body.description : undefined,
    folderId: typeof body.folderId === "number" ? body.folderId : null,
    triggerType: body.triggerType,
    triggerConfig: body.triggerConfig,
    steps: Array.isArray(body.steps) ? body.steps : undefined,
    settings: body.settings,
    status: body.status ?? "draft",
    templateId: typeof body.templateId === "string" ? body.templateId : null,
  });

  return NextResponse.json({ ok: true, workflow }, { status: 201 });
}
