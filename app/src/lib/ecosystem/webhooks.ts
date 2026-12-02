import crypto from "node:crypto";

export type WebhookEventType =
  | "booking.created"
  | "booking.cancelled"
  | "lead.created"
  | "order.paid"
  | "membership.activated"
  | "scan.received";

export interface OutboundWebhookEnvelope {
  id: string;
  type: WebhookEventType;
  tenantId: number;
  createdAt: number; // unix seconds
  data: Record<string, unknown>;
}

/** Build a canonical outbound webhook event envelope. */
export function buildWebhookEnvelope(opts: {
  type: WebhookEventType;
  tenantId: number;
  data: Record<string, unknown>;
  nowMs?: number;
}): OutboundWebhookEnvelope {
  return {
    id: `evt_${crypto.randomBytes(12).toString("hex")}`,
    type: opts.type,
    tenantId: opts.tenantId,
    createdAt: Math.floor((opts.nowMs ?? Date.now()) / 1000),
    data: opts.data,
  };
}

/** Compute `X-Adonis-Signature` header (`t=<unix>,v1=<hex hmac-sha256>`). */
export function signWebhookPayload(rawBody: string, secret: string, timestampSec: number): string {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest("hex");
  return `t=${timestampSec},v1=${sig}`;
}

/** Constant-time signature verification with replay window (default 5 min). */
export function verifyWebhookSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
  toleranceSec = 300,
): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return i < 0 ? [kv.trim(), ""] : [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  ) as Record<string, string>;
  const t = Number(parts.t);
  const v1 = parts.v1 ?? "";
  if (!Number.isFinite(t) || !v1) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(v1, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|.*\.local|.*\.internal)$/i;

/** SSRF guard: outbound tenant webhooks must target public HTTPS endpoints. */
export function validateWebhookUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Invalid webhook URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URLs must use HTTPS." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Webhook URLs must not contain embedded credentials." };
  }
  if (PRIVATE_HOST_RE.test(parsed.hostname)) {
    return { ok: false, error: "Private, loopback, and internal hosts are not allowed." };
  }
  return { ok: true, url: parsed.toString() };
}
