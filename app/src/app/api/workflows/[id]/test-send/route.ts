import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { testSendWorkflowStep } from "@/lib/workflows";
import type { WorkflowStep } from "@/lib/workflows/model";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const m = getCurrentMembership();
  if (!m) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  let body: {
    step?: WorkflowStep;
    leadId?: number | null;
    clientId?: number | null;
    toEmail?: string | null;
    toPhone?: string | null;
    webhookPayload?: Record<string, unknown> | null;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.step || !body.step.type) {
    return NextResponse.json({ ok: false, error: "Step payload is required." }, { status: 400 });
  }

  const res = await testSendWorkflowStep({
    tenantId: m.tenant.id,
    workflow: existing,
    step: body.step,
    leadId: body.leadId ?? null,
    clientId: body.clientId ?? null,
    toEmail: body.toEmail ?? null,
    toPhone: body.toPhone ?? null,
    webhookPayload: body.webhookPayload ?? null,
    previewUser: { name: m.user.name, email: m.user.email },
  });

  if (!res.ok) {
    const { status, ...rest } = res;
    return NextResponse.json(rest, { status });
  }
  return NextResponse.json(res);
}
