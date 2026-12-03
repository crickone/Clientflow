/**
 * Twilio Voice REST + TwiML + webhook signature client for the Gemini 4 Live
 * AI Phone Agent. Raw `fetch`, zero SDK bloat, fail-soft by design (never
 * throws on outbound dial / call control — mirroring the house voice contract).
 */
import crypto from "node:crypto";

const TWILIO_API_BASE = "https://api.twilio.com/2010-04-01";
const TIMEOUT_MS = 20_000;
const NOT_CONFIGURED_ERROR = "not_configured";

export type VoiceApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

export interface VoiceEnvStatus {
  geminiKey: boolean;
  twilioSid: boolean;
  twilioToken: boolean;
  ready: boolean;
  missing: string[];
}

export function getVoiceEnvStatus(): VoiceEnvStatus {
  const geminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const twilioSid = Boolean(process.env.TWILIO_ACCOUNT_SID?.trim());
  const twilioToken = Boolean(process.env.TWILIO_AUTH_TOKEN?.trim());
  const missing: string[] = [];
  if (!geminiKey) missing.push("GEMINI_API_KEY");
  if (!twilioSid) missing.push("TWILIO_ACCOUNT_SID");
  if (!twilioToken) missing.push("TWILIO_AUTH_TOKEN");
  return {
    geminiKey,
    twilioSid,
    twilioToken,
    ready: missing.length === 0,
    missing,
  };
}

export function voiceConfigured(): boolean {
  return getVoiceEnvStatus().ready;
}

export function getGeminiLiveModel(): string {
  return process.env.GEMINI_LIVE_MODEL?.trim() || "gemini-4-live";
}

function twilioCreds(): { sid: string; token: string } | null {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const token = process.env.TWILIO_AUTH_TOKEN?.trim() ?? "";
  if (!sid || !token) return null;
  return { sid, token };
}

export function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Compute Twilio's X-Twilio-Signature HMAC-SHA1 (base64) for a POST webhook.
 * Sorts POST form keys by UTF-16 code unit order and appends key+value to URL.
 */
export function computeTwilioSignature(
  url: string,
  params: Record<string, string>,
  authToken: string,
): string {
  const keys = Object.keys(params).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let data = url;
  for (const k of keys) {
    data += k + (params[k] ?? "");
  }
  return crypto.createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

/** Constant-time verification of Twilio's X-Twilio-Signature header. */
export function verifyTwilioSignature(
  url: string,
  params: Record<string, string>,
  signatureHeader: string | null,
  authToken: string | null | undefined,
): boolean {
  if (!signatureHeader || !authToken) return false;
  const expected = computeTwilioSignature(url, params, authToken);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Reconstruct the exact public URL Twilio signed behind Railway's reverse proxy.
 */
export function publicWebhookUrl(req: Request): string {
  const raw = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || raw.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host") || raw.host;
  return `${proto}://${host}${raw.pathname}${raw.search}`;
}

/** Convert an https:// app base URL to wss:// for Twilio Media Streams. */
export function toWebSocketBaseUrl(appBaseUrl: string): string {
  const trimmed = appBaseUrl.trim().replace(/\/+$/, "");
  if (trimmed.startsWith("https://")) return `wss://${trimmed.slice("https://".length)}`;
  if (trimmed.startsWith("http://")) return `ws://${trimmed.slice("http://".length)}`;
  return trimmed;
}

/** TwiML that connects a live Twilio call directly into our Gemini Live WebSocket bridge. */
export function buildStreamTwiml(streamWsUrl: string, token: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response>` +
    `<Connect>` +
    `<Stream url="${escapeXml(streamWsUrl)}">` +
    `<Parameter name="token" value="${escapeXml(token)}" />` +
    `</Stream>` +
    `</Connect>` +
    `</Response>`
  );
}

/** TwiML for transferring a live caller to a human reception line (or fallback forward). */
export function buildDialTwiml(transferTo: string, callerId?: string | null, preamble?: string | null): string {
  const say = preamble?.trim() ? `<Say voice="Polly.Amy">${escapeXml(preamble.trim())}</Say>` : "";
  const callerAttr = callerId?.trim() ? ` callerId="${escapeXml(callerId.trim())}"` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response>` +
    say +
    `<Dial${callerAttr}>${escapeXml(transferTo.trim())}</Dial>` +
    `</Response>`
  );
}

/** Polite TwiML message followed by hangup (used when a number is unconfigured or unavailable). */
export function buildSayHangupTwiml(message: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response>` +
    `<Say voice="Polly.Amy">${escapeXml(message)}</Say>` +
    `<Hangup />` +
    `</Response>`
  );
}

async function twilioPostForm<T>(
  path: string,
  form: Record<string, string | string[]>,
  fetchImpl: typeof fetch = fetch,
): Promise<VoiceApiResult<T>> {
  const creds = twilioCreds();
  if (!creds) return { ok: false, error: NOT_CONFIGURED_ERROR };

  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(form)) {
    if (Array.isArray(v)) {
      for (const item of v) body.append(k, item);
    } else if (v !== undefined && v !== null && v !== "") {
      body.append(k, v);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const auth = Buffer.from(`${creds.sid}:${creds.token}`, "utf8").toString("base64");
    const res = await fetchImpl(`${TWILIO_API_BASE}/Accounts/${encodeURIComponent(creds.sid)}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    }
    try {
      return { ok: true, data: (text ? JSON.parse(text) : {}) as T };
    } catch {
      return { ok: false, error: `Malformed JSON from Twilio: ${text.slice(0, 200)}` };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export interface PlaceOutboundCallInput {
  fromNumber: string;
  toNumber: string;
  twimlUrl: string;
  statusCallbackUrl: string;
  recordCalls?: boolean;
  maxDurationSeconds: number;
}

export interface PlaceOutboundCallResult {
  sid?: string;
  status?: string;
}

/** Place one outbound PSTN call via Twilio REST API. Never throws. */
export async function placeOutboundCall(
  input: PlaceOutboundCallInput,
  fetchImpl: typeof fetch = fetch,
): Promise<VoiceApiResult<PlaceOutboundCallResult>> {
  if (!voiceConfigured()) return { ok: false, error: NOT_CONFIGURED_ERROR };
  return twilioPostForm<PlaceOutboundCallResult>(
    "/Calls.json",
    {
      From: input.fromNumber,
      To: input.toNumber,
      Url: input.twimlUrl,
      Method: "POST",
      StatusCallback: input.statusCallbackUrl,
      StatusCallbackMethod: "POST",
      StatusCallbackEvent: ["completed", "busy", "no-answer", "failed", "canceled"],
      Record: input.recordCalls === false ? "false" : "true",
      TimeLimit: String(Math.max(60, Math.round(input.maxDurationSeconds))),
    },
    fetchImpl,
  );
}

/** Redirect an in-progress Twilio call to a live human reception number via TwiML. */
export async function transferLiveCall(
  callSid: string,
  transferTo: string,
  callerId?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<VoiceApiResult<{ sid?: string }>> {
  if (!callSid || !transferTo) return { ok: false, error: "Missing callSid or transfer number." };
  const twiml = buildDialTwiml(transferTo, callerId, "Putting you through now.");
  return twilioPostForm<{ sid?: string }>(
    `/Calls/${encodeURIComponent(callSid)}.json`,
    { Twiml: twiml },
    fetchImpl,
  );
}

/** Gracefully hang up an active Twilio call. */
export async function hangupLiveCall(
  callSid: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VoiceApiResult<{ sid?: string }>> {
  if (!callSid) return { ok: false, error: "Missing callSid." };
  return twilioPostForm<{ sid?: string }>(
    `/Calls/${encodeURIComponent(callSid)}.json`,
    { Status: "completed" },
    fetchImpl,
  );
}
