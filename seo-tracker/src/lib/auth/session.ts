export const SESSION_COOKIE_NAME = "seo_tracker_session";
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function isAuthEnabled(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD?.trim());
}

function getSigningSecret(): string {
  return (
    process.env.AUTH_SECRET?.trim() ||
    process.env.ADMIN_PASSWORD?.trim() ||
    ""
  );
}

async function hmacSign(payload: string, secret: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(payload),
  );
  return new Uint8Array(sig);
}

export async function verifyAdminPassword(candidate: string): Promise<boolean> {
  const expected = process.env.ADMIN_PASSWORD?.trim() || "";
  if (!expected) return true;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    globalThis.crypto.subtle.digest("SHA-256", enc.encode(candidate)),
    globalThis.crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return constantTimeEqual(new Uint8Array(a), new Uint8Array(b));
}

export async function signSessionToken(
  nowMs: number = Date.now(),
  secretOverride?: string,
): Promise<string> {
  const secret = secretOverride ?? getSigningSecret();
  if (!secret) throw new Error("AUTH_SECRET or ADMIN_PASSWORD is required.");
  const exp = nowMs + SESSION_TTL_MS;
  const payload = `v1.${exp}`;
  const sig = await hmacSign(payload, secret);
  return `${payload}.${toBase64Url(sig)}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
  secretOverride?: string,
): Promise<boolean> {
  if (!token) return false;
  const secret = secretOverride ?? getSigningSecret();
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= nowMs) return false;

  const providedSig = fromBase64Url(parts[2]);
  if (!providedSig) return false;

  const expectedSig = await hmacSign(`${parts[0]}.${parts[1]}`, secret);
  return constantTimeEqual(providedSig, expectedSig);
}
