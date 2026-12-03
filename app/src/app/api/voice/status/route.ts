import { finalizeVoiceCall } from "@/lib/voice/completeCall";
import { publicWebhookUrl, verifyTwilioSignature } from "@/lib/voice/twilio";

export const dynamic = "force-dynamic";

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
 * Twilio StatusCallback webhook.
 * Catches unanswered / busy / failed outbound dials (where Media Streams never
 * opens) and attaches recording URLs if Twilio finishes processing after the
 * WebSocket stream closed. Strictly idempotent via `finalizeVoiceCall`.
 */
export async function POST(req: Request) {
  const params = await parseFormParams(req);
  const fullUrl = publicWebhookUrl(req);
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() ?? "";

  if (!verifyTwilioSignature(fullUrl, params, req.headers.get("x-twilio-signature"), authToken)) {
    return Response.json({ ok: false }, { status: 401 });
  }

  const callSid = params.CallSid?.trim() ?? "";
  if (!callSid) return Response.json({ ok: true, ignored: "no_call_sid" });

  const callStatus = (params.CallStatus ?? "").trim().toLowerCase();
  const durationSeconds = Math.max(0, Math.round(Number(params.CallDuration ?? params.Duration ?? 0) || 0));
  const recordingUrl = params.RecordingUrl?.trim() || null;

  const terminal = new Set(["completed", "busy", "no-answer", "failed", "canceled"]);
  if (terminal.has(callStatus) || recordingUrl) {
    try {
      finalizeVoiceCall({
        callSid,
        durationSeconds,
        twilioStatus: callStatus,
        recordingUrl,
      });
    } catch (err) {
      console.error("[voice status] failed to finalize call:", err);
    }
  }

  return Response.json({ ok: true });
}
