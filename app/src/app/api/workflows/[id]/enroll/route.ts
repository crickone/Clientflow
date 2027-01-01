import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { guard } from "@/lib/api/guard";
import { db, schema } from "@/lib/db";
import { startWorkflowRun, type WorkflowRunContextData } from "@/lib/workflows/engine";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";

export const dynamic = "force-dynamic";

const MAX_ENROLL_BATCH = 100;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guard("admin");
  if (denied) return denied;
  const { id } = await ctx.params;
  const existing = getWorkflowBySlugOrId(id);
  if (!existing) return NextResponse.json({ ok: false, error: "Workflow not found." }, { status: 404 });

  let body: {
    leadIds?: unknown[];
    clientIds?: unknown[];
    ignoreReentry?: boolean;
    ignoreEntryConditions?: boolean;
    context?: WorkflowRunContextData;
  } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const leadIds = Array.from(
    new Set(
      (Array.isArray(body.leadIds) ? body.leadIds : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  );
  const clientIds = Array.from(
    new Set(
      (Array.isArray(body.clientIds) ? body.clientIds : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  );

  if (leadIds.length === 0 && clientIds.length === 0) {
    return NextResponse.json({ ok: false, error: "Select at least one lead or client to enroll." }, { status: 400 });
  }
  if (leadIds.length + clientIds.length > MAX_ENROLL_BATCH) {
    return NextResponse.json(
      { ok: false, error: `Maximum ${MAX_ENROLL_BATCH} contacts per manual enrollment.` },
      { status: 400 },
    );
  }

  const results: Array<{ contactType: "lead" | "client"; id: number; runId: number | null; skipped: string | null }> = [];
  let enrolled = 0;
  let skipped = 0;
  const extraCtx = body.context && typeof body.context === "object" ? body.context : {};

  for (const leadId of leadIds) {
    const exists = db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.id, leadId)).get();
    if (!exists) {
      results.push({ contactType: "lead", id: leadId, runId: null, skipped: "Lead not found" });
      skipped++;
      continue;
    }
    const res = await startWorkflowRun(existing, {
      contactType: "lead",
      leadId,
      triggerEvent: "manual.enrolled",
      ignoreReentry: Boolean(body.ignoreReentry),
      ignoreEntryConditions: body.ignoreEntryConditions ?? true,
      context: extraCtx,
    });
    results.push({ contactType: "lead", id: leadId, runId: res.runId, skipped: res.skipped });
    if (res.runId != null) enrolled++;
    else skipped++;
  }

  for (const clientId of clientIds) {
    const exists = db.select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, clientId)).get();
    if (!exists) {
      results.push({ contactType: "client", id: clientId, runId: null, skipped: "Client not found" });
      skipped++;
      continue;
    }
    const res = await startWorkflowRun(existing, {
      contactType: "client",
      clientId,
      triggerEvent: "manual.enrolled",
      ignoreReentry: Boolean(body.ignoreReentry),
      ignoreEntryConditions: body.ignoreEntryConditions ?? true,
      context: extraCtx,
    });
    results.push({ contactType: "client", id: clientId, runId: res.runId, skipped: res.skipped });
    if (res.runId != null) enrolled++;
    else skipped++;
  }

  return NextResponse.json({ ok: true, enrolled, skipped, results });
}
