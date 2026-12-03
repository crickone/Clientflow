import { executeGeminiVoiceTool } from "@/lib/voice/liveBooking";
import { verifyInternalBridgeSecret } from "@/lib/voice/streamToken";
import { hangupLiveCall, transferLiveCall } from "@/lib/voice/twilio";

export const dynamic = "force-dynamic";

/**
 * Localhost-only live tool execution route called by `voice-gateway.mjs` during
 * an active Gemini 4 Live call. Handles calendar lookups, live booking, live
 * Twilio call transfer, GDPR opt-out, and graceful hangup.
 */
export async function POST(req: Request) {
  if (!verifyInternalBridgeSecret(req.headers.get("x-voice-bridge-secret"))) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    tenantId?: number;
    callId?: number;
    callSid?: string;
    leadId?: number | null;
    callerPhone?: string | null;
    name?: string;
    args?: Record<string, unknown>;
    /** Set when the bridge finishes playing the farewell/handoff audio and wants Twilio to act. */
    executeBridgeAction?: {
      kind: "transfer" | "hangup";
      callSid: string;
      transferTo?: string;
      callerId?: string;
    };
  } | null;

  if (!body) {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  if (body.executeBridgeAction) {
    const act = body.executeBridgeAction;
    if (act.kind === "transfer" && act.callSid && act.transferTo) {
      const res = await transferLiveCall(act.callSid, act.transferTo, act.callerId);
      return Response.json(res);
    }
    if (act.kind === "hangup" && act.callSid) {
      const res = await hangupLiveCall(act.callSid);
      return Response.json(res);
    }
    return Response.json({ ok: false, error: "Invalid bridge action" }, { status: 400 });
  }

  if (!Number.isInteger(body.tenantId) || !Number.isInteger(body.callId) || !body.name) {
    return Response.json({ ok: false, error: "Missing tool context" }, { status: 400 });
  }

  const result = await executeGeminiVoiceTool(
    {
      tenantId: body.tenantId!,
      callId: body.callId!,
      callSid: String(body.callSid ?? ""),
      leadId: typeof body.leadId === "number" ? body.leadId : null,
      callerPhone: typeof body.callerPhone === "string" ? body.callerPhone : null,
    },
    body.name,
    body.args && typeof body.args === "object" ? body.args : {},
  );

  return Response.json(result);
}
