import "server-only";

import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

/** Generates a unique public inbound webhook token encoding tenantId for O(1) lookup. */
export function generateWebhookToken(tenantId: number): string {
  const secret = crypto.randomBytes(16).toString("hex");
  return `wf_${tenantId}_${secret}`;
}

export function parseWebhookToken(raw: string): { tenantId: number; fullToken: string } | null {
  const trimmed = raw.trim();
  const m = /^wf_(\d+)_([a-f0-9]{32})$/.exec(trimmed);
  if (!m) return null;
  const tenantId = Number(m[1]);
  if (!Number.isInteger(tenantId) || tenantId <= 0) return null;
  return { tenantId, fullToken: trimmed };
}

export function safeTokenEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/** True when an IPv4 or IPv6 address belongs to loopback, private, link-local, or metadata ranges. */
export function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  if (clean.startsWith("::ffff:")) {
    return isPrivateOrBlockedIp(clean.slice(7));
  }
  const kind = net.isIP(clean);
  if (kind === 4) {
    const parts = clean.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (kind === 6) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // link-local
    }
    return false;
  }
  return true;
}

export async function validateOutboundWebhookUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Invalid webhook URL." };
  }

  const allowHttp = process.env.NODE_ENV !== "production";
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    return { ok: false, error: "Webhook URL must use HTTPS." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, error: "Private or local webhook hosts are blocked." };
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      return { ok: false, error: "Private or local IP addresses are blocked." };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      return { ok: false, error: "Could not resolve webhook hostname." };
    }
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        return { ok: false, error: "Webhook hostname resolves to a blocked private IP address." };
      }
    }
  } catch {
    return { ok: false, error: "Could not resolve webhook hostname." };
  }

  return { ok: true, url: parsed };
}

export interface OutboundWebhookResult {
  ok: boolean;
  statusCode: number | null;
  responseSnippet: string;
  error: string | null;
}

export async function postOutboundWebhook(input: {
  url: string;
  method?: "POST" | "PUT";
  headers?: { key: string; value: string }[];
  payload: unknown;
  timeoutMs?: number;
}): Promise<OutboundWebhookResult> {
  const check = await validateOutboundWebhookUrl(input.url);
  if (!check.ok) {
    return { ok: false, statusCode: null, responseSnippet: "", error: check.error };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "AdonisAgent-Workflows/1.0",
  };
  for (const h of input.headers ?? []) {
    const k = h.key.trim();
    if (!k) continue;
    const lower = k.toLowerCase();
    if (lower === "host" || lower === "content-length") continue;
    headers[k] = h.value;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 10_000);
  try {
    const res = await fetch(check.url.toString(), {
      method: input.method === "PUT" ? "PUT" : "POST",
      headers,
      body: JSON.stringify(input.payload),
      redirect: "manual",
      signal: controller.signal,
    });
    const text = (await res.text().catch(() => "")).slice(0, 500);
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, statusCode: res.status, responseSnippet: text, error: `Redirect blocked (HTTP ${res.status}).` };
    }
    if (!res.ok) {
      return { ok: false, statusCode: res.status, responseSnippet: text, error: `HTTP ${res.status}` };
    }
    return { ok: true, statusCode: res.status, responseSnippet: text, error: null };
  } catch (err) {
    const msg = err instanceof Error && err.name === "AbortError" ? "Webhook timed out after 10s." : err instanceof Error ? err.message : "Webhook request failed.";
    return { ok: false, statusCode: null, responseSnippet: "", error: msg };
  } finally {
    clearTimeout(timer);
  }
}
