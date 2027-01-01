import "server-only";

import crypto from "node:crypto";

/**
 * AES-256-GCM encryption for OAuth tokens and secrets at rest.
 *
 * New writes (`v2:`) derive per-ciphertext 32-byte keys with HKDF-SHA256
 * (~0.01 ms, ~4,300x faster than scrypt for high-entropy server secrets).
 * Legacy unprefixed ciphertexts (scrypt-derived) remain 100% readable and
 * cache their derived 32-byte key in a process-wide bounded LRU keyed by
 * `(sha256(secret), salt)` ONLY after AES-GCM authentication succeeds, so
 * rotating or removing EMAIL_TOKEN_SECRET still fails closed immediately.
 */

const V2_PREFIX = "v2:";
const HKDF_INFO = Buffer.from("adonis-token-v2");
const MAX_KEY_CACHE = 512;

const globalCrypto = globalThis as unknown as {
  __adonisScryptKeyCache?: Map<string, Buffer>;
};
const scryptKeyCache =
  globalCrypto.__adonisScryptKeyCache ??
  (globalCrypto.__adonisScryptKeyCache = new Map<string, Buffer>());

function resolveSecret(secretOverride?: string): string {
  const secret = secretOverride ?? process.env.EMAIL_TOKEN_SECRET;
  if (secret) return secret;

  // Fail closed in production: silently keying off GOOGLE_CLIENT_SECRET means
  // a routine OAuth-secret rotation would rotate the token-encryption key too
  // and permanently break decryption of every tenant's already-stored tokens;
  // falling back further to a hardcoded constant would make the encryption
  // meaningless. Both are only acceptable for local dev, never prod.
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "EMAIL_TOKEN_SECRET is not set. Refusing to derive the OAuth token " +
        "encryption key from GOOGLE_CLIENT_SECRET or a dev constant in " +
        "production — set EMAIL_TOKEN_SECRET.",
    );
  }
  return process.env.GOOGLE_CLIENT_SECRET || "clientflow-dev-only-secret";
}

function secretFingerprint(secret: string): string {
  return crypto.createHash("sha256").update(secret, "utf8").digest("hex");
}

function deriveKeyV2(salt: Buffer, secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret, salt, HKDF_INFO, 32));
}

function rememberScryptKey(cacheKey: string, key: Buffer): void {
  if (scryptKeyCache.has(cacheKey)) {
    scryptKeyCache.delete(cacheKey);
  } else if (scryptKeyCache.size >= MAX_KEY_CACHE) {
    const oldest = scryptKeyCache.keys().next().value;
    if (oldest !== undefined) scryptKeyCache.delete(oldest);
  }
  scryptKeyCache.set(cacheKey, key);
}

export function encryptToken(plain: string): string {
  const secret = resolveSecret();
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKeyV2(salt, secret);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return V2_PREFIX + Buffer.concat([salt, iv, tag, ct]).toString("base64");
}

function decryptWith(payload: string, secretOverride?: string): string {
  const secret = resolveSecret(secretOverride);
  const isV2 = payload.startsWith(V2_PREFIX);
  const raw = isV2 ? payload.slice(V2_PREFIX.length) : payload;
  const buf = Buffer.from(raw, "base64");
  const salt = buf.subarray(0, 16);
  const iv = buf.subarray(16, 28);
  const tag = buf.subarray(28, 44);
  const ct = buf.subarray(44);

  if (isV2) {
    const key = deriveKeyV2(salt, secret);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  }

  const cacheKey = `${secretFingerprint(secret)}:${salt.toString("hex")}`;
  let key = scryptKeyCache.get(cacheKey);
  const wasCached = key !== undefined;
  if (!key) {
    key = crypto.scryptSync(secret, salt, 32);
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  if (!wasCached) rememberScryptKey(cacheKey, key);
  return plain;
}

/**
 * Decrypt with the current key, or, during a key rotation, the previous one.
 *
 * ROTATING EMAIL_TOKEN_SECRET: set EMAIL_TOKEN_SECRET_PREVIOUS to the old
 * value and EMAIL_TOKEN_SECRET to the new one, then redeploy. Everything
 * still decrypts (this fallback), and lib/security/resealSecrets.ts
 * re-encrypts every stored secret with the new key shortly after boot and
 * logs what is left. Once it reports 0 left, remove the _PREVIOUS variable.
 * Without the fallback, changing the secret made every stored token, API key
 * and password unreadable at once, so it could never be rotated.
 */
export function decryptToken(payload: string): string {
  try {
    return decryptWith(payload);
  } catch (err) {
    const previous = process.env.EMAIL_TOKEN_SECRET_PREVIOUS;
    if (!previous) throw err;
    return decryptWith(payload, previous);
  }
}

/**
 * The same secret under the CURRENT key when `payload` is only readable with
 * the previous one; null when it is already current (or unreadable either
 * way, which is reported, never rewritten).
 */
export function resealIfPrevious(payload: string): { resealed: string } | { current: true } | { unreadable: true } {
  try {
    decryptWith(payload);
    return { current: true };
  } catch {
    const previous = process.env.EMAIL_TOKEN_SECRET_PREVIOUS;
    if (!previous) return { unreadable: true };
    try {
      return { resealed: encryptToken(decryptWith(payload, previous)) };
    } catch {
      return { unreadable: true };
    }
  }
}
