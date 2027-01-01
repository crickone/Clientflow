import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getTenantById, runWithTenant } from "@/lib/db/tenant";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { rowToWorkflow } from "@/lib/workflows/store";
import { parseWebhookToken, safeTokenEqual } from "@/lib/workflows/webhook";

export const dynamic = "force-dynamic";

/**
 * Public inbound webhook endpoint for Zapier, Make, Typeform, or external forms.
 * URL format: POST /api/webhooks/workflows/wf_<tenantId>_<32hex>
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const parsed = parseWebhookToken(token);
  if (!parsed) {
    return NextResponse.json({ ok: false, error: "Invalid webhook token." }, { status: 404 });
  }

  const tenant = getTenantById(parsed.tenantId);
  if (!tenant || !tenant.isActive) {
    return NextResponse.json({ ok: false, error: "Unknown webhook." }, { status: 404 });
  }

  // Parse JSON or form-encoded payloads cleanly
  let payload: Record<string, unknown> = {};
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  try {
    if (contentType.includes("application/json")) {
      const json = await req.json();
      payload = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : { data: json };
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const form = await req.formData();
      for (const [k, v] of form.entries()) payload[k] = typeof v === "string" ? v : v.name;
    } else {
      const raw = await req.text();
      if (raw.trim()) {
        try {
          const json = JSON.parse(raw);
          payload = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : { data: json };
        } catch {
          payload = { raw };
        }
      }
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Could not parse request body." }, { status: 400 });
  }

  const result = await runWithTenant(parsed.tenantId, async () => {
    const row = db
      .select()
      .from(schema.workflows)
      .where(eq(schema.workflows.webhookToken, parsed.fullToken))
      .get();

    if (!row || !safeTokenEqual(row.webhookToken, parsed.fullToken)) {
      return { status: 404 as const, body: { ok: false, error: "Webhook not found." } };
    }

    const wf = rowToWorkflow(row);
    if (wf.triggerType !== "webhook.received") {
      return { status: 400 as const, body: { ok: false, error: "Workflow is not configured for incoming webhooks." } };
    }

    const requiredSecret = (wf.triggerConfig.secretHeader ?? "").trim();
    if (requiredSecret) {
      const provided = req.headers.get("x-webhook-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      if (!safeTokenEqual(requiredSecret, provided)) {
        return { status: 401 as const, body: { ok: false, error: "Invalid webhook secret." } };
      }
    }

    if (wf.status !== "active") {
      return { status: 202 as const, body: { ok: true, accepted: false, reason: "Workflow is currently paused." } };
    }

    const runIds = await emitWorkflowEvent({
      type: "webhook.received",
      workflowId: wf.id,
      context: { webhook: payload },
    });

    return { status: 200 as const, body: { ok: true, accepted: true, runId: runIds[0] ?? null } };
  });

  return NextResponse.json(result.body, { status: result.status });
}
