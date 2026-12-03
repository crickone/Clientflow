/**
 * Short-lived HMAC-SHA256 signed tokens for authenticating Twilio Media Stream
 * WebSocket connections and TwiML callbacks without exposing raw tenant/call IDs.
 */
import crypto from "node:crypto";

export interface VoiceStreamTokenPayload {
  tenantId: number;
  callId: number;
  callSid?: string | null;
  direction: "outbound" | "inbound";
  /** Optional test-call marker (skips lead timeline writes when leadId is null). */
  isTest?: boolean;
  /** Expiry epoch in milliseconds. */
  exp: number;
}

const DEFAULT_TTL_MS = 20 * 60 * 1000;

function tokenSecret(overrideSecret?: string): string {
  const s =
    overrideSecret ||
    process.env.TWILIO_AUTH_TOKEN?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    "";
  return s;
}

function signBody(bodyB64: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(bodyB64, "utf8").digest("base64url");
}

export function createVoiceStreamToken(
  payload: Omit<VoiceStreamTokenPayload, "exp"> & { ttlMs?: number },
  overrideSecret?: string,
): string {
  const secret = tokenSecret(overrideSecret);
  if (!secret) throw new Error("Voice stream token secret is not configured.");
  const body: VoiceStreamTokenPayload = {
    tenantId: payload.tenantId,
    callId: payload.callId,
    ...(payload.callSid ? { callSid: payload.callSid } : {}),
    direction: payload.direction,
    ...(payload.isTest ? { isTest: true } : {}),
    exp: Date.now() + (payload.ttlMs ?? DEFAULT_TTL_MS),
  };
  const bodyB64 = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  const sig = signBody(bodyB64, secret);
  return `${bodyB64}.${sig}`;
}

export function verifyVoiceStreamToken(
  token: string | null | undefined,
  overrideSecret?: string,
): VoiceStreamTokenPayload | null {
  if (!token || typeof token !== "string") return null;
  const secret = tokenSecret(overrideSecret);
  if (!secret) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const bodyB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!sig) return null;

  const expected = signBody(bodyB64, secret);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8")) as VoiceStreamTokenPayload;
    if (
      !parsed ||
      !Number.isInteger(parsed.tenantId) ||
      parsed.tenantId <= 0 ||
      !Number.isInteger(parsed.callId) ||
      parsed.callId <= 0 ||
      (parsed.direction !== "outbound" && parsed.direction !== "inbound") ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Verify internal localhost voice-gateway header secret in constant time. */
export function verifyInternalBridgeSecret(provided: string | null): boolean {
  const expected = process.env.INTERNAL_VOICE_BRIDGE_SECRET?.trim() ?? "";
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided.trim(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
