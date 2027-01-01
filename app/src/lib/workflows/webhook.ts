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

function isBlockedIpv4Tuple(a: number, b: number, c: number, d: number): boolean {
  if (![a, b, c, d].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true; // current network, RFC1918, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

/** Expands any valid IPv6 string (including `::` shorthand and dotted-quad IPv4 suffix) into 8 16-bit groups. */
function expandIpv6(raw: string): number[] | null {
  let s = raw.trim().toLowerCase();
  const zoneIdx = s.indexOf("%");
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);

  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1) to two hex groups
  const lastColon = s.lastIndexOf(":");
  if (lastColon !== -1 && s.slice(lastColon + 1).includes(".")) {
    const v4Part = s.slice(lastColon + 1);
    if (net.isIP(v4Part) !== 4) return null;
    const octs = v4Part.split(".").map(Number);
    const hi = ((octs[0] << 8) | octs[1]).toString(16);
    const lo = ((octs[2] << 8) | octs[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblParts = s.split("::");
  if (dblParts.length > 2) return null;

  const parseSide = (part: string): number[] | null => {
    if (!part) return [];
    const segs = part.split(":");
    const nums: number[] = [];
    for (const seg of segs) {
      if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
      nums.push(parseInt(seg, 16));
    }
    return nums;
  };

  if (dblParts.length === 1) {
    const groups = parseSide(dblParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(dblParts[0]);
  const right = parseSide(dblParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/** True when an IPv4 or IPv6 address belongs to loopback, private, link-local, NAT64-to-private, multicast, or metadata ranges. */
export function isPrivateOrBlockedIp(ip: string): boolean {
  let clean = ip.trim().toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);
  if (!clean) return true;

  const kind = net.isIP(clean);
  if (kind === 4) {
    const parts = clean.split(".").map(Number);
    if (parts.length !== 4) return true;
    return isBlockedIpv4Tuple(parts[0], parts[1], parts[2], parts[3]);
  }

  if (kind === 6) {
    const g = expandIpv6(clean);
    if (!g) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = g;

    // Unspecified (::) and Loopback (::1)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
      return true;
    }
    // IPv4-mapped (::ffff:0:0/96) — covers both ::ffff:127.0.0.1 and 0:0:0:0:0:ffff:7f00:1
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return isBlockedIpv4Tuple(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
    }
    // IPv4-translated (::ffff:0:0:0/96)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
      return isBlockedIpv4Tuple(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
    }
    // Deprecated IPv4-compatible (::/96)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }
    // NAT64 well-known prefix (64:ff9b::/96)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return isBlockedIpv4Tuple(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
    }
    // NAT64 local-use prefix (64:ff9b:1::/48)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
      return true;
    }
    // 6to4 (2002::/16) — check embedded IPv4
    if (g0 === 0x2002) {
      return isBlockedIpv4Tuple(g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff);
    }
    // Teredo (2001:0000::/32)
    if (g0 === 0x2001 && g1 === 0x0000) return true;
    // Discard-only (100::/64)
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
    // Documentation (2001:db8::/32)
    if (g0 === 0x2001 && g1 === 0x0db8) return true;
    // Unique local (fc00::/7)
    if ((g0 & 0xfe00) === 0xfc00) return true;
    // Link-local (fe80::/10)
    if ((g0 & 0xffc0) === 0xfe80) return true;
    // Site-local deprecated (fec0::/10)
    if ((g0 & 0xffc0) === 0xfec0) return true;
    // Multicast (ff00::/8)
    if ((g0 & 0xff00) === 0xff00) return true;

    return false;
  }

  return true;
}

export async function validateOutboundWebhookUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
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

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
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

const MAX_RESPONSE_BYTES = 16_384;

async function readBoundedText(res: Response, maxBytes = MAX_RESPONSE_BYTES, snippetChars = 500): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const remaining = maxBytes - total;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(slice);
        total += slice.byteLength;
      }
    }
  } catch {
    // ignore partial stream errors
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    combined.set(ch, offset);
    offset += ch.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined).slice(0, snippetChars);
}

export function signWebhookBody(body: string, secret: string): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

export interface OutboundWebhookResult {
  ok: boolean;
  statusCode: number | null;
  responseSnippet: string;
  error: string | null;
  attempts: number;
}

export async function postOutboundWebhook(input: {
  url: string;
  method?: "POST" | "PUT";
  headers?: { key: string; value: string }[];
  payload: unknown;
  timeoutMs?: number;
  signingSecret?: string | null;
  workflowDepth?: number;
  retryDelaysMs?: number[];
}): Promise<OutboundWebhookResult> {
  const check = await validateOutboundWebhookUrl(input.url);
  if (!check.ok) {
    return { ok: false, statusCode: null, responseSnippet: "", error: check.error, attempts: 0 };
  }

  const bodyStr = JSON.stringify(input.payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "AdonisAgent-Workflows/1.0",
    "X-Adonis-Workflow-Depth": String(Math.max(1, input.workflowDepth ?? 1)),
  };

  if (input.signingSecret?.trim()) {
    headers["X-Adonis-Signature"] = signWebhookBody(bodyStr, input.signingSecret.trim());
    headers["X-Adonis-Timestamp"] = String(Math.floor(Date.now() / 1000));
  }

  for (const h of input.headers ?? []) {
    const k = h.key.trim();
    if (!k) continue;
    const lower = k.toLowerCase();
    if (lower === "host" || lower === "content-length") continue;
    headers[k] = h.value;
  }

  const retryDelays = input.retryDelaysMs ?? [250, 750];
  const maxAttempts = 1 + retryDelays.length;
  const timeoutMs = input.timeoutMs ?? 10_000;

  let lastResult: OutboundWebhookResult = {
    ok: false,
    statusCode: null,
    responseSnippet: "",
    error: "Webhook request failed.",
    attempts: 0,
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Re-validate DNS before retry attempts to reduce rebinding exposure
    if (attempt > 1) {
      const recheck = await validateOutboundWebhookUrl(input.url);
      if (!recheck.ok) {
        return { ok: false, statusCode: null, responseSnippet: "", error: recheck.error, attempts: attempt };
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(check.url.toString(), {
        method: input.method === "PUT" ? "PUT" : "POST",
        headers,
        body: bodyStr,
        redirect: "manual",
        signal: controller.signal,
      });
      const text = await readBoundedText(res);

      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          statusCode: res.status,
          responseSnippet: text,
          error: `Redirect blocked (HTTP ${res.status}).`,
          attempts: attempt,
        };
      }
      if (res.ok) {
        return { ok: true, statusCode: res.status, responseSnippet: text, error: null, attempts: attempt };
      }

      lastResult = {
        ok: false,
        statusCode: res.status,
        responseSnippet: text,
        error: `HTTP ${res.status}`,
        attempts: attempt,
      };
      // Only retry 5xx server errors
      if (res.status < 500 || attempt === maxAttempts) {
        return lastResult;
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.name === "AbortError"
          ? `Webhook timed out after ${Math.round(timeoutMs / 1000)}s.`
          : err instanceof Error
            ? err.message
            : "Webhook request failed.";
      lastResult = { ok: false, statusCode: null, responseSnippet: "", error: msg, attempts: attempt };
      if (attempt === maxAttempts) return lastResult;
    } finally {
      clearTimeout(timer);
    }

    const waitMs = retryDelays[attempt - 1] ?? 0;
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  return lastResult;
}
