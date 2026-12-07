import { localDateAndTime } from "@/lib/adonis/morningBriefModel";

export const OUTREACH_HARD_DAILY_CAP = 30;
export const OUTREACH_SPACING_MS = 10 * 60 * 1000;
export const OUTREACH_MAX_CONSECUTIVE_FAILURES = 3;
export const OUTREACH_MAX_KEYWORDS = 15;

const FREE_WEBMAIL_DOMAINS = new Set<string>([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "live.ie",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.ie",
  "icloud.com",
  "me.com",
  "mac.com",
  "eircom.net",
  "proton.me",
  "protonmail.com",
  "aol.com",
]);

const JUNK_EMAIL_DOMAINS = [
  "sentry.io",
  "wixpress.com",
  "example.com",
  "wordpress.org",
  "w3.org",
  "schema.org",
] as const;

const IMAGE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".avif",
  ".ico",
] as const;

const AUTOMATED_LOCAL_PARTS = new Set<string>([
  "noreply",
  "no-reply",
  "no_reply",
  "donotreply",
  "do-not-reply",
  "do_not_reply",
  "mailer-daemon",
  "postmaster",
  "webmaster",
  "abuse",
]);

const CORPORATE_ROLE_PREFIXES = [
  "hr",
  "people",
  "wellness",
  "wellbeing",
  "partnerships",
  "sponsorship",
  "events",
  "marketing",
  "office",
  "admin",
  "reception",
  "hello",
  "info",
  "contact",
  "enquiries",
  "team",
] as const;

const DOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const EMAIL_LOCAL_PATTERN =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;

const SUMMARY_MAX_CHARS = 600;

/**
 * Normalize a domain or website URL into a bare lowercase host without `www.`,
 * protocol, port, or path. Returns null for invalid or non-domain inputs.
 */
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || /\s/.test(trimmed)) return null;

  let candidate = trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    if (!/^https?:\/\//i.test(candidate)) return null;
  } else {
    // Reject non-http schemes (mailto:, javascript:, data:) and email addresses.
    if (candidate.includes("@")) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^[a-z0-9.-]+:\d+(?:[/?#]|$)/i.test(candidate)) {
      return null;
    }
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;

  let host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("www.") && host.slice(4).includes(".")) {
    host = host.slice(4);
  }
  if (!host || !host.includes(".")) return null;
  if (/^\d+(?:\.\d+){3}$/.test(host)) return null;
  if (!DOMAIN_PATTERN.test(host)) return null;
  return host;
}

/** Validate and lowercase an email address. Returns null if malformed. */
export function normalizeEmail(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || /\s/.test(trimmed)) return null;

  const at = trimmed.indexOf("@");
  if (at <= 0 || at !== trimmed.lastIndexOf("@")) return null;

  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!local || local.length > 64 || !EMAIL_LOCAL_PATTERN.test(local)) return null;
  if (!domain || !DOMAIN_PATTERN.test(domain)) return null;

  const lastLabel = domain.slice(domain.lastIndexOf(".") + 1);
  if (lastLabel.length < 2) return null;
  return `${local}@${domain}`;
}

/** Check whether a domain belongs to a known consumer free-webmail provider. */
export function isFreeWebmailDomain(domain: string | null | undefined): boolean {
  const normalized = normalizeDomain(domain);
  return normalized !== null && FREE_WEBMAIL_DOMAINS.has(normalized);
}

/**
 * Derive suppression keys for an email address: suppress both email and domain
 * for corporate domains, or email only for free webmail providers.
 */
export function suppressionKeysForEmail(email: string): {
  email: string;
  domain: string | null;
} {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return { email: email.trim().toLowerCase(), domain: null };
  }
  const rawDomain = normalized.slice(normalized.indexOf("@") + 1);
  const domain = normalizeDomain(rawDomain);
  if (!domain || isFreeWebmailDomain(domain)) {
    return { email: normalized, domain: null };
  }
  return { email: normalized, domain };
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isPrivateOrReservedIpv4Octets(a: number, b: number, c: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay anycast
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function parseIpv6Words(raw: string): number[] | null {
  if (!raw.includes(":")) return null;
  let working = raw;

  // Convert trailing embedded dotted-quad IPv4 (e.g. ::ffff:127.0.0.1) to two 16-bit words.
  const lastColon = working.lastIndexOf(":");
  const tail = working.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    const wHi = ((octets[0] << 8) | octets[1]).toString(16);
    const wLo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${wHi}:${wLo}`;
  }

  const dblParts = working.split("::");
  if (dblParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const groups = side.split(":");
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  if (dblParts.length === 1) {
    const words = parseSide(dblParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSide(dblParts[0]);
  const right = parseSide(dblParts[1]);
  if (!left || !right) return null;
  const fillCount = 8 - left.length - right.length;
  if (fillCount < 1) return null;
  return [...left, ...Array<number>(fillCount).fill(0), ...right];
}

function isPrivateOrReservedIpv6Words(w: number[]): boolean {
  // :: (unspecified) and ::1 (loopback) and ::/96 (deprecated IPv4-compatible)
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
    if (w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true;
    return isPrivateOrReservedIpv4Octets(w[6] >> 8, w[6] & 0xff, w[7] >> 8);
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6, both dotted and hex forms)
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0xffff) {
    return isPrivateOrReservedIpv4Octets(w[6] >> 8, w[6] & 0xff, w[7] >> 8);
  }
  // ::ffff:0:0:0/96 (RFC 2765 SIIT IPv4-translated IPv6)
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0xffff && w[5] === 0) {
    return true;
  }
  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
    return isPrivateOrReservedIpv4Octets(w[6] >> 8, w[6] & 0xff, w[7] >> 8);
  }
  // 64:ff9b:1::/48 (NAT64 local-use)
  if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0x0001) return true;
  // 100::/64 (discard-only)
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true;
  // 2001::/32 (Teredo) and 2001:db8::/32 (documentation)
  if (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0x0db8)) return true;
  // 2002::/16 (6to4 embedding IPv4 in w1:w2)
  if (w[0] === 0x2002) {
    return isPrivateOrReservedIpv4Octets(w[1] >> 8, w[1] & 0xff, w[2] >> 8);
  }
  // fc00::/7 (Unique Local Addresses)
  if ((w[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local) and fec0::/10 (deprecated site-local)
  if ((w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((w[0] & 0xff00) === 0xff00) return true;
  return false;
}

/**
 * Return true if an IPv4 or IPv6 literal is loopback, private, link-local,
 * CGNAT, multicast, ULA, IPv4-mapped reserved, or unparseable (fail-closed).
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  let clean = ip.trim().toLowerCase();
  if (!clean) return true;
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx >= 0) {
    clean = clean.slice(0, zoneIdx);
  }

  const ipv4 = parseIpv4Octets(clean);
  if (ipv4) {
    return isPrivateOrReservedIpv4Octets(ipv4[0], ipv4[1], ipv4[2]);
  }

  const ipv6 = parseIpv6Words(clean);
  if (ipv6) {
    return isPrivateOrReservedIpv6Words(ipv6);
  }

  return true;
}

/**
 * Validate a URL before outbound SSRF-protected enrichment fetches.
 * Blocks non-http/https schemes, credentials, internal hostnames, and private IPs.
 */
export function validatePublicUrl(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: "Empty URL." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Embedded credentials are not allowed in URLs." };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host) {
    return { ok: false, reason: "Missing hostname." };
  }

  const isBracketedIpv6 = host.startsWith("[") && host.endsWith("]");
  const isIpv4 = /^\d+(?:\.\d+){3}$/.test(host);
  if (isBracketedIpv6 || isIpv4) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, reason: "Private or reserved IP addresses are not allowed." };
    }
    return { ok: true, url: parsed };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa")
  ) {
    return { ok: false, reason: "Local or internal hostnames are not allowed." };
  }

  if (!host.includes(".")) {
    return { ok: false, reason: "Single-label hostnames are not allowed." };
  }

  return { ok: true, url: parsed };
}

function decodeSafeCodePoint(code: number): string {
  if (!Number.isInteger(code) || code < 32 || code > 0x10ffff) return "";
  if (code >= 0x7f && code <= 0x9f) return ""; // DEL + C1 controls
  if (code >= 0xd800 && code <= 0xdfff) return ""; // UTF-16 lone surrogates
  return String.fromCodePoint(code);
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "-")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&hellip;/gi, "...")
    .replace(/&#(\d+);/g, (_m, dec: string) => decodeSafeCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) =>
      decodeSafeCodePoint(parseInt(hex, 16)),
    );
}

function isAcceptableEmail(email: string): boolean {
  if (IMAGE_EXTENSIONS.some((ext) => email.endsWith(ext))) return false;
  const at = email.indexOf("@");
  if (at <= 0) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const baseLocal = local.split("+")[0];
  if (AUTOMATED_LOCAL_PARTS.has(local) || AUTOMATED_LOCAL_PARTS.has(baseLocal)) {
    return false;
  }
  for (const junk of JUNK_EMAIL_DOMAINS) {
    if (domain === junk || domain.endsWith(`.${junk}`)) return false;
  }
  return true;
}

function parseAttrValue(attrs: string, name: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`,
    "i",
  );
  const m = re.exec(attrs);
  if (!m) return null;
  const val = m[1] ?? m[2] ?? m[3] ?? "";
  return decodeHtmlEntities(val).trim();
}

function cleanSnippet(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export interface WebsiteIntel {
  emails: string[];
  contactUrls: string[];
  aboutUrls: string[];
  socialLinks: { instagram?: string; facebook?: string; linkedin?: string };
  summaryText: string;
}

/**
 * Extract corporate email candidates, same-origin contact/about links, social URLs,
 * and a sanitized plain-text summary (capped at 600 chars) from raw HTML.
 */
export function extractWebsiteIntel(html: string, baseUrl: string): WebsiteIntel {
  const withoutCode = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style>|$)/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?(?:<\/noscript>|$)/gi, " ");

  let base: URL | null = null;
  try {
    base = new URL(baseUrl);
  } catch {
    base = null;
  }

  const emails: string[] = [];
  const seenEmails = new Set<string>();
  const addEmail = (rawCandidate: string) => {
    const normalized = normalizeEmail(rawCandidate);
    if (!normalized || !isAcceptableEmail(normalized) || seenEmails.has(normalized)) return;
    seenEmails.add(normalized);
    emails.push(normalized);
  };

  const contactUrls: string[] = [];
  const seenContact = new Set<string>();
  const aboutUrls: string[] = [];
  const seenAbout = new Set<string>();
  const socialLinks: { instagram?: string; facebook?: string; linkedin?: string } = {};

  const anchorRe = /<a\b([^>]*)>/gi;
  for (const match of withoutCode.matchAll(anchorRe)) {
    const href = parseAttrValue(match[1] ?? "", "href");
    if (!href) continue;

    if (/^mailto:/i.test(href)) {
      const addrPart = href.slice(7).split(/[?#]/)[0] ?? "";
      let decoded = addrPart;
      try {
        decoded = decodeURIComponent(addrPart);
      } catch {
        decoded = addrPart;
      }
      for (const piece of decoded.split(/[,;]/)) {
        addEmail(piece);
      }
      continue;
    }

    if (/^(?:#|javascript:|tel:|data:)/i.test(href) || !base) continue;

    let resolved: URL;
    try {
      resolved = new URL(href, base);
    } catch {
      continue;
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
    resolved.hash = "";
    const resolvedStr = resolved.toString();
    const host = resolved.hostname.toLowerCase();
    const isShareWidget =
      /\/(?:sharer(?:\.php)?|share|sharearticle|sharing\/|plugins\/|intent\/)/i.test(
        resolved.pathname,
      );

    if (!isShareWidget) {
      if (
        !socialLinks.instagram &&
        (host === "instagram.com" || host === "www.instagram.com")
      ) {
        socialLinks.instagram = resolvedStr;
      } else if (
        !socialLinks.facebook &&
        (host === "facebook.com" ||
          host === "www.facebook.com" ||
          host === "m.facebook.com" ||
          host === "fb.com")
      ) {
        socialLinks.facebook = resolvedStr;
      } else if (
        !socialLinks.linkedin &&
        (host === "linkedin.com" || host === "www.linkedin.com" || host.endsWith(".linkedin.com"))
      ) {
        socialLinks.linkedin = resolvedStr;
      }
    }

    if (resolved.origin === base.origin) {
      const pathLower = resolved.pathname.toLowerCase();
      if (pathLower.startsWith("/contact") && !seenContact.has(resolvedStr)) {
        seenContact.add(resolvedStr);
        contactUrls.push(resolvedStr);
      } else if (pathLower.startsWith("/about") && !seenAbout.has(resolvedStr)) {
        seenAbout.add(resolvedStr);
        aboutUrls.push(resolvedStr);
      }
    }
  }

  const visibleBodyHtml = withoutCode
    .replace(/<head\b[^>]*>[\s\S]*?(?:<\/head>|$)/gi, " ")
    .replace(/<title\b[^>]*>[\s\S]*?(?:<\/title>|$)/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?(?:<\/svg>|$)/gi, " ");
  const visibleBodyText = cleanSnippet(visibleBodyHtml);

  const emailRe = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
  for (const m of visibleBodyText.matchAll(emailRe)) {
    addEmail(m[0]);
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(withoutCode);
  const titleText = titleMatch ? cleanSnippet(titleMatch[1]) : "";

  let metaDesc = "";
  for (const m of withoutCode.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = m[1] ?? "";
    const name = parseAttrValue(attrs, "name")?.toLowerCase();
    if (name === "description") {
      metaDesc = parseAttrValue(attrs, "content") ?? "";
      if (metaDesc) break;
    }
  }

  const summaryParts = [titleText];
  if (metaDesc && metaDesc !== titleText) summaryParts.push(metaDesc);
  if (visibleBodyText) summaryParts.push(visibleBodyText);
  let summaryText = summaryParts.filter(Boolean).join(" - ").replace(/\s+/g, " ").trim();
  if (summaryText.length > SUMMARY_MAX_CHARS) {
    summaryText = `${summaryText.slice(0, SUMMARY_MAX_CHARS - 3).trimEnd()}...`;
  }

  return {
    emails,
    contactUrls,
    aboutUrls,
    socialLinks,
    summaryText,
  };
}

function matchesSiteDomain(emailDomain: string, siteDomain: string | null): boolean {
  if (!siteDomain) return false;
  const normalized = normalizeDomain(emailDomain) ?? emailDomain;
  return normalized === siteDomain || normalized.endsWith(`.${siteDomain}`);
}

/**
 * Rank discovered email addresses so corporate role inboxes on the website's own
 * domain come first, followed by other on-domain addresses, other non-webmail
 * addresses, and finally free webmail addresses.
 */
export function rankCorporateEmails(
  emails: readonly string[],
  websiteDomain: string | null,
): string[] {
  const siteDomain = normalizeDomain(websiteDomain);
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of emails) {
    const norm = normalizeEmail(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    deduped.push(norm);
  }

  const score = (email: string): [number, number] => {
    const at = email.indexOf("@");
    const local = email.slice(0, at);
    const domain = email.slice(at + 1);
    const baseLocal = local.split("+")[0];
    const roleIdx = CORPORATE_ROLE_PREFIXES.indexOf(
      baseLocal as (typeof CORPORATE_ROLE_PREFIXES)[number],
    );
    const onSite = matchesSiteDomain(domain, siteDomain);
    if (onSite && roleIdx >= 0) return [0, roleIdx];
    if (onSite) return [1, 0];
    if (!isFreeWebmailDomain(domain)) return [2, roleIdx >= 0 ? roleIdx : 999];
    return [3, 0];
  };

  return deduped
    .map((email, idx) => ({ email, idx, s: score(email) }))
    .sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.idx - b.idx)
    .map((entry) => entry.email);
}

function isoWeekday(dateIso: string): number {
  const [y, m, d] = dateIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Return true when `nowMs` falls within Mon-Fri, 08:30 (inclusive) to 17:30
 * (exclusive) in the target IANA timezone.
 */
export function isWithinBusinessSendWindow(
  nowMs: number,
  timeZone = "Europe/Dublin",
): boolean {
  if (!Number.isFinite(nowMs)) return false;
  const { dateIso, hm } = localDateAndTime(nowMs, timeZone);
  const dow = isoWeekday(dateIso);
  if (dow === 0 || dow === 6) return false;
  return hm >= "08:30" && hm < "17:30";
}

function localWallClockParts(
  epochMs: number,
  timeZone: string,
): { y: number; m: number; d: number; h: number; min: number; sec: number; ms: number } {
  const dt = new Date(epochMs);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(dt);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const rawHour = get("hour");
  const subMs = ((epochMs % 1000) + 1000) % 1000;
  return {
    y: get("year"),
    m: get("month"),
    d: get("day"),
    h: rawHour === 24 ? 0 : rawHour,
    min: get("minute"),
    sec: get("second"),
    ms: subMs,
  };
}

function localPartsAsUtcMs(
  p: { y: number; m: number; d: number; h: number; min: number; sec: number; ms: number },
): number {
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.sec, p.ms);
}

/**
 * Add N business days (Mon-Fri) in `timeZone`, preserving the local wall-clock
 * time cleanly across DST transitions.
 */
export function addBusinessDaysMs(
  fromMs: number,
  businessDays: number,
  timeZone = "Europe/Dublin",
): number {
  if (!Number.isFinite(fromMs)) return fromMs;
  const steps = Math.floor(businessDays);
  if (steps <= 0) return fromMs;

  const start = localWallClockParts(fromMs, timeZone);
  const cursor = new Date(Date.UTC(start.y, start.m - 1, start.d));
  let remaining = steps;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      remaining--;
    }
  }

  const targetWallMs = Date.UTC(
    cursor.getUTCFullYear(),
    cursor.getUTCMonth(),
    cursor.getUTCDate(),
    start.h,
    start.min,
    start.sec,
    start.ms,
  );
  const offset1 = localPartsAsUtcMs(localWallClockParts(targetWallMs, timeZone)) - targetWallMs;
  const candidate = targetWallMs - offset1;
  const offset2 = localPartsAsUtcMs(localWallClockParts(candidate, timeZone)) - candidate;
  return targetWallMs - offset2;
}

const BOUNCE_FROM_RE = /(?:^|[._-])(?:mailer-daemon|postmaster)(?:@|[._-]|$)/i;
const BOUNCE_TEXT_RE =
  /\b(delivery status notification|delivery has failed|mail delivery failed|undelivered mail|undeliverable|mail delivery subsystem|returned mail|address not found|recipient address rejected|user unknown|mailbox unavailable|no such user|550[- ]5\.1\.1)\b/i;

const OOO_SUBJECT_RE =
  /\b(out of (?:the )?office|automatic reply|auto[\s-]?reply|autoreply|away from (?:the )?office)\b/i;
const OOO_BODY_RE =
  /\b(out of (?:the )?office|automatic reply|vacation responder|i am (?:currently )?(?:away from (?:the )?office|on (?:annual |maternity |paternity )?leave|on vacation))\b/i;

const OPT_OUT_RE =
  /\b(unsubscribe|opt[\s-]?out|remove\s+(?:me|us|my\s+(?:email|address)|our\s+(?:email|address))(?:\s+from)?|take\s+(?:me|us)\s+off|not\s+interested|stop\s+(?:emailing|contacting|messaging)|(?:do\s+not|don['’]?t)\s+(?:contact|email|message))\b/i;

function stripQuotedReplyLines(bodyText: string): string {
  const withoutBlocks =
    bodyText.split(
      /(?:^|\r?\n)(?:-----Original Message-----|________________________________|On [\s\S]{5,240}? wrote:\s*\r?\n|From:\s*[^\r\n]+\r?\n(?:Sent|Date):)/i,
    )[0] ?? "";
  const unquoted = withoutBlocks
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .replace(
      /(?:^|\r?\n)?(?:---\s*\r?\n)?Prefer not to hear from [^\r\n]+\?\s*Unsubscribe:[^\r\n]*/gi,
      "",
    )
    .trim();
  return unquoted;
}

/**
 * Classify an inbound reply from a contacted prospect into bounce, OOO auto-reply,
 * opt-out request, or genuine human reply.
 */
export function classifyInboundReply(input: {
  fromEmail: string;
  subject: string;
  bodyText: string;
  isAutoReplyFlag?: boolean;
}): "bounce" | "ooo" | "opt_out" | "human_reply" {
  const from = input.fromEmail.trim().toLowerCase();
  const subject = input.subject || "";
  const body = input.bodyText || "";

  if (
    BOUNCE_FROM_RE.test(from) ||
    BOUNCE_TEXT_RE.test(subject) ||
    BOUNCE_TEXT_RE.test(body)
  ) {
    return "bounce";
  }

  const cleanBody = stripQuotedReplyLines(body);

  if (
    input.isAutoReplyFlag === true ||
    OOO_SUBJECT_RE.test(subject) ||
    OOO_BODY_RE.test(cleanBody)
  ) {
    return "ooo";
  }

  if (OPT_OUT_RE.test(subject) || OPT_OUT_RE.test(cleanBody)) {
    return "opt_out";
  }

  return "human_reply";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeHref(rawUrl: string): boolean {
  return /^(?:https?:\/\/|\/(?!\/))/i.test(rawUrl);
}

/**
 * Convert a plain-text 1-to-1 outreach body into clean minimal HTML and plain text,
 * appending a polite unsubscribe footer link when `unsubscribeUrl` is provided.
 */
export function renderOutreachEmail(input: {
  bodyText: string;
  businessName: string;
  unsubscribeUrl: string | null;
}): { text: string; html: string } {
  const normalizedBody = input.bodyText.replace(/\r\n/g, "\n").trim();
  const paragraphs = normalizedBody
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const paragraphsHtml = paragraphs
    .map((p) => `<p style="margin:0 0 14px;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`)
    .join("");

  const unsubUrl =
    input.unsubscribeUrl && isSafeHref(input.unsubscribeUrl.trim())
      ? input.unsubscribeUrl.trim()
      : null;

  const text = unsubUrl
    ? `${normalizedBody}\n\n---\nPrefer not to hear from ${input.businessName}? Unsubscribe: ${unsubUrl}`
    : normalizedBody;

  const footerHtml = unsubUrl
    ? `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">Prefer not to hear from ${escapeHtml(input.businessName)}? <a href="${escapeHtml(unsubUrl)}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a>.</p>`
    : "";

  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;">${paragraphsHtml}${footerHtml}</div>`;

  return { text, html };
}
