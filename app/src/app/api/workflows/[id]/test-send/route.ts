import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getAppBaseUrl } from "@/lib/appUrl";
import { getCurrentMembership } from "@/lib/auth";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { renderEmailShell, textToParagraphs } from "@/lib/email";
import { getLeadFlowSettingsForTenant } from "@/lib/leadFlows/settings";
import { getFlowTransport } from "@/lib/leadFlows/transport";
import { getThemeForTenant } from "@/lib/settings";
import { loadWorkflowContactContext, type WorkflowRunContextData } from "@/lib/workflows/engine";
import { renderWorkflowTemplate, type WorkflowStep } from "@/lib/workflows/model";
import { getWorkflowBySlugOrId } from "@/lib/workflows/store";
import { postOutboundWebhook } from "@/lib/workflows/webhook";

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

  const step = body.step;
  if (!step || !step.type) {
    return NextResponse.json({ ok: false, error: "Step payload is required." }, { status: 400 });
  }

  const tenantId = m.tenant.id;
  const now = Date.now();
  const leadId = typeof body.leadId === "number" ? body.leadId : null;
  const clientId = typeof body.clientId === "number" ? body.clientId : null;
  const contactType = leadId != null ? "lead" : clientId != null ? "client" : "external";

  const runCtx: WorkflowRunContextData = {
    eventAt: now + 48 * 3_600_000,
    callDay: "Tomorrow",
    callTime: "10:00",
    treatment: "Consultation",
    appointmentDay: "Tomorrow",
    appointmentTime: "14:00",
    depositLine: "",
    offerName: "Sample Offer",
    offerLink: `${getAppBaseUrl()}/offers/sample`,
    amount: "€99.00",
    webhook:
      body.webhookPayload && typeof body.webhookPayload === "object"
        ? body.webhookPayload
        : existing.lastWebhookPayload ?? null,
    manualOverride:
      leadId == null && clientId == null
        ? {
            firstName: m.user.name?.split(/\s+/)[0] || "Alex",
            lastName: m.user.name?.split(/\s+/).slice(1).join(" ") || "Test",
            fullName: m.user.name || "Alex Test",
            email: m.user.email,
            phone: getLeadFlowSettingsForTenant(tenantId).alertWhatsAppTo || getBusinessProfileForTenant(tenantId).phone || "",
          }
        : undefined,
  };

  const { contact, evalCtx } = loadWorkflowContactContext(
    tenantId,
    { contactType, leadId, clientId },
    runCtx,
    { now, workflow: existing, triggerEvent: existing.triggerType },
  );

  if (step.type === "send_whatsapp") {
    const rendered = renderWorkflowTemplate(step.config.message ?? "", evalCtx).trim();
    if (!rendered) {
      return NextResponse.json({ ok: false, error: "WhatsApp message is empty." }, { status: 400 });
    }
    const targetPhone =
      (body.toPhone ?? "").trim() ||
      (getLeadFlowSettingsForTenant(tenantId).alertWhatsAppTo ?? "").trim() ||
      (getBusinessProfileForTenant(tenantId).phone ?? "").trim();
    if (!targetPhone) {
      return NextResponse.json(
        { ok: false, error: "Enter a destination phone number or configure an alert WhatsApp number first." },
        { status: 400 },
      );
    }
    const transport = getFlowTransport();
    if (!transport.whatsAppConnected()) {
      return NextResponse.json({ ok: false, error: "WhatsApp is not connected for this account." }, { status: 400 });
    }
    try {
      await transport.sendWhatsAppToNumber(targetPhone, rendered);
      return NextResponse.json({
        ok: true,
        channel: "whatsapp",
        to: targetPhone,
        rendered: { message: rendered },
      });
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          channel: "whatsapp",
          to: targetPhone,
          error: err instanceof Error ? err.message : "WhatsApp test send failed.",
        },
        { status: 502 },
      );
    }
  }

  if (step.type === "send_email") {
    const subject = renderWorkflowTemplate(step.config.subject ?? "", evalCtx).trim() || `Test from ${evalCtx.businessName || "Adonis"}`;
    const renderedBody = renderWorkflowTemplate(step.config.body ?? "", evalCtx).trim();
    if (!renderedBody) {
      return NextResponse.json({ ok: false, error: "Email body is empty." }, { status: 400 });
    }
    const targetEmail = (body.toEmail ?? "").trim() || m.user.email;
    if (!targetEmail) {
      return NextResponse.json({ ok: false, error: "Enter a destination email address." }, { status: 400 });
    }
    const profile = getBusinessProfileForTenant(tenantId);
    const accent = getThemeForTenant(tenantId).accent;
    const html = renderEmailShell({
      businessName: profile.businessName,
      accent,
      bodyHtml: textToParagraphs(renderedBody),
      footer: `Test preview sent by ${profile.businessName}.`,
    });
    const res = await getFlowTransport().sendEmail(tenantId, {
      to: targetEmail,
      subject: `[Test] ${subject}`,
      html,
      text: renderedBody,
    });
    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          channel: "email",
          to: targetEmail,
          error: ("error" in res && typeof res.error === "string" && res.error) || "Email test send failed.",
        },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      channel: "email",
      to: targetEmail,
      rendered: { subject, body: renderedBody },
    });
  }

  if (step.type === "send_webhook") {
    const url = renderWorkflowTemplate(step.config.url ?? "", evalCtx).trim();
    if (!url) {
      return NextResponse.json({ ok: false, error: "Webhook URL is required." }, { status: 400 });
    }
    let payload: unknown;
    if (step.config.payloadMode === "custom" && step.config.customBodyJson?.trim()) {
      const rendered = renderWorkflowTemplate(step.config.customBodyJson, evalCtx);
      try {
        payload = JSON.parse(rendered);
      } catch {
        payload = { raw: rendered };
      }
    } else {
      payload = {
        test: true,
        event: existing.triggerType,
        workflowId: existing.id,
        workflowName: existing.name,
        timestamp: new Date(now).toISOString(),
        contact: {
          type: contact.contactType,
          leadId: contact.leadId,
          clientId: contact.clientId,
          firstName: contact.firstName,
          lastName: contact.lastName,
          fullName: contact.fullName,
          email: contact.email,
          phone: contact.phone,
        },
      };
    }
    const headers = (step.config.headers ?? []).map((h) => ({
      key: h.key,
      value: renderWorkflowTemplate(h.value, evalCtx),
    }));
    const res = await postOutboundWebhook({
      url,
      method: step.config.method,
      headers,
      payload,
      signingSecret: step.config.signingSecret ?? null,
      retryDelaysMs: [],
    });
    return NextResponse.json(
      {
        ok: res.ok,
        channel: "webhook",
        url,
        statusCode: res.statusCode,
        responseSnippet: res.responseSnippet,
        error: res.error,
      },
      { status: res.ok ? 200 : 502 },
    );
  }

  return NextResponse.json(
    { ok: false, error: `Live test-send is supported for send_whatsapp, send_email, and send_webhook steps.` },
    { status: 400 },
  );
}
