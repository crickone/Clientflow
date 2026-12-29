import crypto from "node:crypto";

/**
 * Constant-time HMAC-SHA256 verification of GoCardless `Webhook-Signature`
 * header against the raw request body and endpoint webhook secret.
 * Kept in its own Node-only module so client components can safely import
 * pure helpers from `./model`.
 */
export function verifyGoCardlessSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string | null | undefined,
): boolean {
  if (!signatureHeader || !secret) return false;
  const provided = signatureHeader.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const expected = crypto
    .createHmac("sha256", secret.trim())
    .update(rawBody, "utf8")
    .digest("hex");
  const a = Buffer.from(provided, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
