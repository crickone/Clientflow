import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getTenantById, runWithTenant } from "@/lib/db/tenant";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { MAX_WORKFLOW_DEPTH, runAtWorkflowDepth } from "@/lib/workflows/engine";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { recordWorkflowWebhookCapture, rowToWorkflow } from "@/lib/workflows/store";
import { parseWebhookToken, safeTokenEqual } from "@/lib/workflows/webhook";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 128 * 1024; // 128 KB cap

async function readBoundedBody(req: NextRequest, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false; status: 413 }> {
  const contentLenHeader = req.headers.get("content-length");
  if (contentLenHeader) {
    const len = Number(contentLenHeader);
    if (Number.isFinite(len) && len > maxBytes) {
      return { ok: false, status: 413 };
    }
  }
  if (!req.body) return { ok: true, text: "" };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          return { ok: false, status: 413 };
        }
        chunks.push(value);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    combined.set(ch, offset);
    offset += ch.byteLength;
  }
  return { ok: true, text: new TextDecoder("utf-8", { fatal: false }).decode(combined) };
}

/**
 * Public inbound webhook endpoint for Zapier, Make, Typeform, or external forms.
 * URL format: POST /api/webhooks/workflows/wf_<tenantId>_<32hex>
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const ip = clientIp(req);
  const ipLimit = rateLimit(`wf_webhook_ip:${ip}`, 120, 60_000);
  if (!ipLimit.ok) {
    return NextResponse.json(
      { ok: false, error: "Too many webhook requests." },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSec) } },
    );
  }

  const { token } = await ctx.params;
  const parsed = parseWebhookToken(token);
  if (!parsed) {
    return NextResponse.json({ ok: false, error: "Invalid webhook token." }, { status: 404 });
  }

  const tokLimit = rateLimit(`wf_webhook_tok:${parsed.fullToken}`, 60, 60_000);
  if (!tokLimit.ok) {
    return NextResponse.json(
      { ok: false, error: "Webhook rate limit exceeded." },
      { status: 429, headers: { "Retry-After": String(tokLimit.retryAfterSec) } },
    );
  }

  const incomingDepthRaw = Number(req.headers.get("x-adonis-workflow-depth") ?? 0);
  const incomingDepth = Number.isInteger(incomingDepthRaw) && incomingDepthRaw > 0 ? incomingDepthRaw : 0;
  if (incomingDepth >= MAX_WORKFLOW_DEPTH) {
    return NextResponse.json(
      { ok: false, error: "Maximum workflow webhook recursion depth exceeded." },
      { status: 422 },
    );
  }

  const tenant = getTenantById(parsed.tenantId);
  if (!tenant || !tenant.isActive) {
    return NextResponse.json({ ok: false, error: "Unknown webhook." }, { status: 404 });
  }

  const bodyRead = await readBoundedBody(req, MAX_BODY_BYTES);
  if (!bodyRead.ok) {
    return NextResponse.json({ ok: false, error: "Payload too large (max 128KB)." }, { status: 413 });
  }

  let payload: Record<string, unknown> = {};
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  const rawText = bodyRead.text;
  try {
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(rawText);
      for (const [k, v] of params.entries()) payload[k] = v;
    } else if (rawText.trim()) {
      try {
        const json = JSON.parse(rawText);
        payload = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : { data: json };
      } catch {
        if (contentType.includes("application/json")) {
          return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
        }
        payload = { raw: rawText };
      }
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Could not parse request body." }, { status: 400 });
  }

  const decision = runWithTenant(parsed.tenantId, () => {
    const row = db
      .select()
      .from(schema.workflows)
      .where(eq(schema.workflows.webhookToken, parsed.fullToken))
      .get();

    if (!row || !safeTokenEqual(row.webhookToken, parsed.fullToken)) {
      return { status: 404 as const, body: { ok: false, error: "Webhook not found." }, enqueueWfId: null as number | null };
    }

    const wf = rowToWorkflow(row);
    if (wf.triggerType !== "webhook.received") {
      return {
        status: 400 as const,
        body: { ok: false, error: "Workflow is not configured for incoming webhooks." },
        enqueueWfId: null as number | null,
      };
    }

    const requiredSecret = (wf.triggerConfig.secretHeader ?? "").trim();
    if (requiredSecret) {
      const provided =
        req.headers.get("x-webhook-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      if (!safeTokenEqual(requiredSecret, provided)) {
        return { status: 401 as const, body: { ok: false, error: "Invalid webhook secret." }, enqueueWfId: null as number | null };
      }
    }

    // Always capture the latest webhook payload even when paused/draft so operators can inspect real fields
    recordWorkflowWebhookCapture(wf.id, payload, Date.now());

    if (wf.status !== "active") {
      return {
        status: 202 as const,
        body: { ok: true, accepted: false, captured: true, reason: "Workflow is currently paused or draft; sample payload saved." },
        enqueueWfId: null as number | null,
      };
    }

    return {
      status: 202 as const,
      body: { ok: true, accepted: true, captured: true, queued: true },
      enqueueWfId: wf.id,
    };
  });

  if (decision.enqueueWfId != null) {
    const wfId = decision.enqueueWfId;
    const tid = parsed.tenantId;
    queueMicrotask(() => {
      void runWithTenant(tid, () =>
        runAtWorkflowDepth(incomingDepth, () =>
          emitWorkflowEvent({
            type: "webhook.received",
            workflowId: wfId,
            context: { webhook: payload },
          }),
        ),
      ).catch((err) => {
        console.error(`[workflows] async webhook run failed (wf=${wfId}):`, err);
      });
    });
  }

  return NextResponse.json(decision.body, { status: decision.status });
}
