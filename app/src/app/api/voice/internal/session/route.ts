import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { getLead } from "@/lib/leads";
import { getCall, linkProviderCall } from "@/lib/voice/calls";
import { getSchedulingMode } from "@/lib/settings";
import { buildFirstMessage, buildSystemPrompt, getVoiceAgentConfig } from "@/lib/voice/config";
import { voiceToolsForMode } from "@/lib/voice/liveBooking";
import { verifyInternalBridgeSecret, verifyVoiceStreamToken } from "@/lib/voice/streamToken";
import { getGeminiLiveModel } from "@/lib/voice/twilio";
import { MAX_CALL_MINUTES } from "@/lib/voice/usage";
import { toE164 } from "@/lib/whatsapp/phone";

export const dynamic = "force-dynamic";

/**
 * Localhost-only session bootstrap called by `voice-gateway.mjs` when Twilio's
 * Media Stream sends its `start` event. Verifies both the boot-random bridge
 * secret AND the short-lived HMAC stream token, then builds the tenant's live
 * Gemini 4 Live configuration.
 */
export async function POST(req: Request) {
  if (!verifyInternalBridgeSecret(req.headers.get("x-voice-bridge-secret"))) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    token?: string;
    callSid?: string;
  } | null;

  const claims = verifyVoiceStreamToken(body?.token);
  if (!claims) {
    return Response.json({ ok: false, error: "Invalid or expired stream token." }, { status: 401 });
  }

  const callSid = String(body?.callSid || claims.callSid || "").trim();

  return runWithTenant(claims.tenantId, () => {
    const tdb = getTenantDbById(claims.tenantId);
    const call = getCall(tdb, claims.callId);
    if (!call) {
      return Response.json({ ok: false, error: "Call record not found." }, { status: 404 });
    }
    if (callSid && !call.providerCallId) {
      linkProviderCall(tdb, claims.tenantId, call.id, callSid);
    }

    const config = getVoiceAgentConfig();
    const lead = call.leadId ? getLead(call.leadId) : null;
    const leadName = lead ? [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || null : null;

    const firstMessage = buildFirstMessage(claims.direction);
    const systemInstruction = buildSystemPrompt({
      direction: claims.direction,
      leadName,
      leadInterest: lead?.therapyInterest ?? null,
      leadSource: lead?.source ?? null,
      callerPhone: call.toNumber,
      isTest: Boolean(claims.isTest),
    });

    return Response.json({
      ok: true,
      session: {
        tenantId: claims.tenantId,
        callId: call.id,
        callSid: callSid || call.providerCallId || "",
        leadId: call.leadId,
        callerPhone: call.toNumber,
        direction: claims.direction,
        model: getGeminiLiveModel(),
        voiceName: config.voiceName,
        languageCode: config.languageCode,
        firstMessage,
        systemInstruction,
        tools: voiceToolsForMode(getSchedulingMode()),
        transferNumber: toE164(config.transferNumber),
        fromNumber: toE164(config.fromNumber),
        maxDurationSeconds: MAX_CALL_MINUTES * 60,
      },
    });
  });
}
