import "server-only";

import crypto from "node:crypto";

/**
 * Public, HMAC-signed image links for delivered marketing emails.
 *
 * Email clients (Gmail, Apple Mail, Outlook) fetch embedded <img> URLs with
 * no session cookie. Rather than exposing the tenant's Photo Library openly,
 * each photo placed in a designed email gets an HMAC-signed token carrying
 * `{ tenantId, assetId, width, graded }`. Unlike short-lived Meta post tokens,
 * email links do not expire quickly because subscribers open emails days or
 * months later; the HMAC still prevents enumeration or tampering.
 */

export interface EmailMediaClaim {
  tenantId: number;
  assetId: number;
  width: 1200 | 640;
  graded: boolean;
}

function secret(): string | null {
  return (
    process.env.EMAIL_TOKEN_SECRET ||
    process.env.SOCIAL_TOKEN_SECRET ||
    process.env.AUTH_SECRET ||
    (process.env.NODE_ENV !== "production" ? "dev-email-media-secret-local" : null)
  );
}

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

function sign(payload: string, key: string): string {
  return b64url(crypto.createHmac("sha256", key).update(`email-media:${payload}`).digest());
}

export function signEmailMediaToken(claim: EmailMediaClaim): string | null {
  const key = secret();
  if (!key) return null;
  if (!Number.isInteger(claim.tenantId) || claim.tenantId <= 0) return null;
  if (!Number.isInteger(claim.assetId) || claim.assetId <= 0) return null;
  const payload = JSON.stringify({
    t: claim.tenantId,
    i: claim.assetId,
    w: claim.width === 640 ? 640 : 1200,
    g: claim.graded ? 1 : 0,
  });
  const body = b64url(Buffer.from(payload, "utf8"));
  return `${body}.${sign(body, key)}`;
}

export function verifyEmailMediaToken(token: string): EmailMediaClaim | null {
  const key = secret();
  if (!key) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(body, key);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  let parsed: { t?: unknown; i?: unknown; w?: unknown; g?: unknown };
  try {
    parsed = JSON.parse(fromB64url(body).toString("utf8"));
  } catch {
    return null;
  }
  if (
    typeof parsed.t !== "number" ||
    !Number.isInteger(parsed.t) ||
    parsed.t <= 0 ||
    typeof parsed.i !== "number" ||
    !Number.isInteger(parsed.i) ||
    parsed.i <= 0
  ) {
    return null;
  }
  const width: 1200 | 640 = parsed.w === 640 ? 640 : 1200;
  const graded = parsed.g === 1;
  return { tenantId: parsed.t, assetId: parsed.i, width, graded };
}

export function emailMediaUrl(
  baseUrl: string | null,
  claim: EmailMediaClaim,
): string | null {
  const token = signEmailMediaToken(claim);
  if (!token) return null;
  const prefix = baseUrl ? baseUrl.replace(/\/+$/, "") : "";
  return `${prefix}/api/email-media/${encodeURIComponent(token)}`;
}
