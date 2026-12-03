import {
  buildSayHangupTwiml,
  buildStreamTwiml,
  publicWebhookUrl,
  toWebSocketBaseUrl,
  verifyTwilioSignature,
} from "@/lib/voice/twilio";
import { createVoiceStreamToken, verifyVoiceStreamToken } from "@/lib/voice/streamToken";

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
 * Outbound call TwiML endpoint called by Twilio as soon as the recipient picks up.
 * Verifies X-Twilio-Signature and the signed call token, then returns a
 * <Connect><Stream> pointing to our Gemini 4 Live WebSocket gateway.
 */
export async function POST(req: Request) {
  const params = await parseFormParams(req);
  const fullUrl = publicWebhookUrl(req);
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() ?? "";

  if (!verifyTwilioSignature(fullUrl, params, req.headers.get("x-twilio-signature"), authToken)) {
    return xmlResponse(buildSayHangupTwiml("Unauthorized request."), 401);
  }

  const parsedUrl = new URL(fullUrl);
  const token = parsedUrl.searchParams.get("token");
  const claims = verifyVoiceStreamToken(token);
  if (!claims) {
    return xmlResponse(buildSayHangupTwiml("Sorry, this call session has expired."), 200);
  }

  const callSid = params.CallSid?.trim() || claims.callSid || undefined;
  // Re-issue a stream token carrying the confirmed Twilio CallSid.
  const streamToken = createVoiceStreamToken({
    tenantId: claims.tenantId,
    callId: claims.callId,
    callSid,
    direction: claims.direction,
    isTest: claims.isTest,
  });

  const origin = `${parsedUrl.protocol}//${parsedUrl.host}`;
  const wsUrl = `${toWebSocketBaseUrl(origin)}/api/voice/stream`;
  return xmlResponse(buildStreamTwiml(wsUrl, streamToken), 200);
}
