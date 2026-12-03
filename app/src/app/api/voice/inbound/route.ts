import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { upsertLead } from "@/lib/leads";
import { createCall, linkProviderCall } from "@/lib/voice/calls";
import { getVoiceAgentConfig } from "@/lib/voice/config";
import { resolveTenantByVoicePhone } from "@/lib/voice/phoneRoutes";
import { createVoiceStreamToken } from "@/lib/voice/streamToken";
import {
  buildDialTwiml,
  buildSayHangupTwiml,
  buildStreamTwiml,
  publicWebhookUrl,
  toWebSocketBaseUrl,
  verifyTwilioSignature,
  voiceConfigured,
} from "@/lib/voice/twilio";
import { assertVoiceAllowed } from "@/lib/voice/usage";
import { toE164 } from "@/lib/whatsapp/phone";

export const dynamic = "force-dynamic";

function xmlResponse(xml: string, status = 200): Response {
  return new Response(xml, {
    status,
    headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function parseFormParams(req: Request): Promise<Record<string, string>> {
  const ct = req.headers.get("content-type") ?? "";
  if (!ct.includes("application/x-www-form-urlencoded")) return {};
  const text = await req.text();
  const params: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(text).entries()) {
    params[k] = v;
  }
  return params;
}

/**
 * Inbound clinic phone call webhook for Twilio.
 *
 * Security & multi-tenancy:
 * - Verifies X-Twilio-Signature in constant time (401 on failure).
 * - Resolves the owning tenant strictly from control-plane `voice_phone_routes`
 *   using Twilio's `To` number (fail-closed — never falls back to a default tenant).
 * - If AI reception is disabled, unconfigured, or out of credits, forwards
 *   directly to the clinic's Reception transfer number instead of dropping the caller.
 */
export async function POST(req: Request) {
  const params = await parseFormParams(req);
  const fullUrl = publicWebhookUrl(req);
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() ?? "";

  if (!verifyTwilioSignature(fullUrl, params, req.headers.get("x-twilio-signature"), authToken)) {
    return xmlResponse(buildSayHangupTwiml("Unauthorized request."), 401);
  }

  const toNumber = params.To?.trim() ?? "";
  const fromNumber = params.From?.trim() ?? "";
  const callSid = params.CallSid?.trim() ?? "";

  const tenantId = resolveTenantByVoicePhone(toNumber);
  if (!tenantId) {
    return xmlResponse(
      buildSayHangupTwiml("Thank you for calling. This number is not currently configured. Please try again later."),
      200,
    );
  }

  return runWithTenant(tenantId, () => {
    const config = getVoiceAgentConfig();
    const transferTo = toE164(config.transferNumber);
    const callerId = toE164(config.fromNumber) ?? toE164(toNumber);

    let allowed = voiceConfigured() && config.inboundEnabled;
    if (allowed) {
      try {
        assertVoiceAllowed(tenantId);
      } catch {
        allowed = false;
      }
    }

    if (!allowed) {
      if (transferTo) {
        return xmlResponse(buildDialTwiml(transferTo, callerId), 200);
      }
      return xmlResponse(
        buildSayHangupTwiml("Thank you for calling. Nobody is available to take your call right now. Please try again shortly."),
        200,
      );
    }

    const callerE164 = toE164(fromNumber) ?? fromNumber;
    let leadId: number | null = null;
    if (callerE164) {
      try {
        const upserted = upsertLead({
          source: "inbound_call",
          phone: callerE164,
          notes: "Inbound phone call to AI receptionist",
        });
        leadId = upserted.lead.id;
      } catch (err) {
        console.error("[voice inbound] failed to upsert caller lead:", err);
      }
    }

    const tdb = getTenantDbById(tenantId);
    const call = createCall(tdb, {
      leadId,
      toNumber: callerE164 || "unknown",
      startedBy: "inbound",
      direction: "inbound",
    });
    if (callSid) {
      linkProviderCall(tdb, tenantId, call.id, callSid);
    }

    const streamToken = createVoiceStreamToken({
      tenantId,
      callId: call.id,
      callSid: callSid || undefined,
      direction: "inbound",
    });

    const parsedUrl = new URL(fullUrl);
    const origin = `${parsedUrl.protocol}//${parsedUrl.host}`;
    const wsUrl = `${toWebSocketBaseUrl(origin)}/api/voice/stream`;
    return xmlResponse(buildStreamTwiml(wsUrl, streamToken), 200);
  });
}
