import { finalizeVoiceCall } from "@/lib/voice/completeCall";
import { verifyInternalBridgeSecret } from "@/lib/voice/streamToken";

export const dynamic = "force-dynamic";

/**
 * Localhost-only post-call completion route called by `voice-gateway.mjs` when
 * a Twilio Media Stream closes. Idempotently records transcript, outcome,
 * duration, lead timeline message, and minute billing.
 */
export async function POST(req: Request) {
  if (!verifyInternalBridgeSecret(req.headers.get("x-voice-bridge-secret"))) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    tenantId?: number;
    callId?: number;
    callSid?: string;
    durationSeconds?: number;
    transcript?: string | null;
    outcome?: string | null;
  } | null;

  if (!body || (!body.callSid && (!body.tenantId || !body.callId))) {
    return Response.json({ ok: false, error: "Missing call identifiers" }, { status: 400 });
  }

  const res = finalizeVoiceCall({
    callSid: String(body.callSid ?? ""),
    tenantId: typeof body.tenantId === "number" ? body.tenantId : undefined,
    callId: typeof body.callId === "number" ? body.callId : undefined,
    durationSeconds: Number(body.durationSeconds ?? 0),
    transcript: body.transcript ?? null,
    outcome: body.outcome ?? null,
  });

  return Response.json(res);
}
