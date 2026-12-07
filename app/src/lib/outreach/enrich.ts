import "server-only";

import { lookup as dnsLookup } from "node:dns/promises";

import type { OutreachProspect } from "@/lib/db/schema";
import { runWithConcurrency } from "@/lib/jobs/queueModel";
import {
  extractWebsiteIntel,
  isPrivateOrReservedIp,
  normalizeDomain,
  rankCorporateEmails,
  validatePublicUrl,
  type WebsiteIntel,
} from "./model";
import {
  cancelPendingProspectMessages,
  getOutreachProspect,
  isSuppressed,
  listOutreachProspects,
  updateOutreachProspect,
  type OutreachProspectChannel,
  type OutreachSocialLinks,
  type UpdateOutreachProspectPatch,
} from "./store";

const FETCH_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 512 * 1024;
const SITE_SUMMARY_MAX_CHARS = 600;
const ENRICH_CONCURRENCY = 4;

const USER_AGENT = "AdonisAgent/1.0 (+https://adonisagent.ie)";
const ACCEPT_HEADER = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1";

const REDIRECT_STATUSES = new Set<number>([301, 302, 303, 307, 308]);

const INITIAL_ENRICHABLE_STATUSES = new Set<string>([
  "discovered",
  "selected",
  "call_list",
]);

const PROTECTED_STATUSES = new Set<string>([
  "sending",
  "sent",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
]);

export type SafeFetchResult =
  | { ok: true; html: string; finalUrl: string }
  | { ok: false; error: string };

export interface EnrichProspectResult {
  ok: boolean;
  email: string | null;
  channel: OutreachProspectChannel;
  error?: string;
}

export interface BatchEnrichResult {
  enriched: number;
  emailReady: number;
  callList: number;
  failed: number;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function stripHostForLookup(hostname: string): string {
  let clean = hostname.trim();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  return clean.replace(/\.+$/, "");
}

async function lookupAddressesWithTimeout(
  hostname: string,
  timeoutMs: number,
): Promise<Array<{ address: string; family: number }>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      dnsLookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("DNS lookup timed out."));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isAllowedHtmlContentType(headerValue: string | null): boolean {
  if (!headerValue) return false;
  const mediaType = headerValue.toLowerCase().split(";")[0]?.trim() ?? "";
  return (
    mediaType.includes("text/html") ||
    mediaType.includes("text/plain") ||
    mediaType.includes("application/xhtml")
  );
}

/**
 * SSRF-hardened HTML fetcher:
 * 1. Validates URL syntax, scheme (http/https only), no credentials, and public hostname/IP.
 * 2. Resolves DNS (`all: true`) and rejects if zero addresses or ANY private/reserved IP.
 * 3. Enforces a single shared 5-second deadline across DNS lookup, redirect hops, and body read.
 * 4. Follows up to 3 redirects manually, re-running URL + DNS + IP checks on every hop.
 * 5. Enforces text/html, text/plain, or application/xhtml Content-Type.
 * 6. Streams response body up to 512 KB, aborting cleanly once the cap is reached.
 */
export async function safeFetchHtml(rawUrl: string): Promise<SafeFetchResult> {
  let currentUrl = rawUrl.trim();
  const seenUrls = new Set<string>();
  const deadline = Date.now() + FETCH_TIMEOUT_MS;
  const remainingTimeoutMs = () => deadline - Date.now();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = validatePublicUrl(currentUrl);
    if (!validated.ok) {
      return { ok: false, error: validated.reason };
    }
    const url = validated.url;
    const normalizedHopUrl = url.toString();
    if (seenUrls.has(normalizedHopUrl)) {
      return { ok: false, error: "Redirect loop detected." };
    }
    seenUrls.add(normalizedHopUrl);

    const lookupHost = stripHostForLookup(url.hostname);
    if (!lookupHost) {
      return { ok: false, error: "Missing hostname." };
    }

    const dnsBudgetMs = remainingTimeoutMs();
    if (dnsBudgetMs <= 0) {
      return { ok: false, error: "Request timed out." };
    }

    let addresses: Array<{ address: string; family: number }>;
    try {
      addresses = await lookupAddressesWithTimeout(lookupHost, dnsBudgetMs);
    } catch (err) {
      return { ok: false, error: `DNS lookup failed: ${errorMessage(err)}` };
    }

    if (addresses.length === 0) {
      return { ok: false, error: "DNS lookup returned no addresses." };
    }
    for (const addr of addresses) {
      if (isPrivateOrReservedIp(addr.address)) {
        return {
          ok: false,
          error: "Hostname resolved to a private or reserved IP address.",
        };
      }
    }

    const fetchBudgetMs = remainingTimeoutMs();
    if (fetchBudgetMs <= 0) {
      return { ok: false, error: "Request timed out." };
    }

    const timeoutSignal = AbortSignal.timeout(fetchBudgetMs);
    const capController = new AbortController();
    const signal = AbortSignal.any([timeoutSignal, capController.signal]);

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        redirect: "manual",
        signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: ACCEPT_HEADER,
        },
      });
    } catch (err) {
      if (timeoutSignal.aborted) {
        return { ok: false, error: "Request timed out." };
      }
      return { ok: false, error: `Fetch failed: ${errorMessage(err)}` };
    }

    if (REDIRECT_STATUSES.has(res.status)) {
      await res.body?.cancel().catch(() => {});
      if (hop >= MAX_REDIRECTS) {
        return { ok: false, error: "Too many redirects." };
      }
      const location = res.headers.get("location")?.trim();
      if (!location) {
        return { ok: false, error: "Redirect response missing Location header." };
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, url);
      } catch {
        return { ok: false, error: "Invalid redirect Location URL." };
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, error: `HTTP ${res.status}` };
    }

    const contentType = res.headers.get("content-type");
    if (!isAllowedHtmlContentType(contentType)) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        error: `Unsupported Content-Type: ${(contentType ?? "missing").slice(0, 100)}`,
      };
    }

    if (!res.body) {
      return { ok: true, html: "", finalUrl: url.toString() };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let html = "";
    let bytesRead = 0;
    let reachedByteCap = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        const remaining = MAX_RESPONSE_BYTES - bytesRead;
        if (value.byteLength >= remaining) {
          html += decoder.decode(value.subarray(0, remaining), {
            stream: false,
          });
          bytesRead += remaining;
          reachedByteCap = true;
          capController.abort();
          await reader.cancel().catch(() => {});
          break;
        }

        html += decoder.decode(value, { stream: true });
        bytesRead += value.byteLength;
      }

      if (!reachedByteCap) {
        html += decoder.decode();
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      if (reachedByteCap) {
        return { ok: true, html, finalUrl: url.toString() };
      }
      if (timeoutSignal.aborted) {
        return { ok: false, error: "Request timed out." };
      }
      return { ok: false, error: `Response read failed: ${errorMessage(err)}` };
    } finally {
      reader.releaseLock();
    }

    return { ok: true, html, finalUrl: url.toString() };
  }

  return { ok: false, error: "Too many redirects." };
}

function canonicalUrlKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.origin.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim();
  }
}

function mergeSocialLinks(intels: readonly WebsiteIntel[]): OutreachSocialLinks {
  const merged: OutreachSocialLinks = {};
  for (const intel of intels) {
    if (!merged.instagram && intel.socialLinks.instagram) {
      merged.instagram = intel.socialLinks.instagram;
    }
    if (!merged.facebook && intel.socialLinks.facebook) {
      merged.facebook = intel.socialLinks.facebook;
    }
    if (!merged.linkedin && intel.socialLinks.linkedin) {
      merged.linkedin = intel.socialLinks.linkedin;
    }
  }
  return merged;
}

function buildMergedSiteSummary(
  homeSummary: string,
  aboutSummary?: string,
  contactSummary?: string,
): string {
  const parts: string[] = [];
  const addDistinct = (raw: string | undefined) => {
    const clean = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!clean) return;
    if (parts.some((existing) => existing.includes(clean) || clean.includes(existing))) {
      return;
    }
    parts.push(clean);
  };

  addDistinct(homeSummary);
  if ((parts[0]?.length ?? 0) < 420) {
    addDistinct(aboutSummary);
  }
  if (parts.join(" | ").length < 300) {
    addDistinct(contactSummary);
  }

  let combined = parts.join(" | ").trim();
  if (combined.length > SITE_SUMMARY_MAX_CHARS) {
    combined = `${combined.slice(0, SITE_SUMMARY_MAX_CHARS - 3).trimEnd()}...`;
  }
  return combined;
}

function toChannel(raw: string): OutreachProspectChannel {
  return raw === "call" ? "call" : "email";
}

interface InternalEnrichOutcome {
  result: EnrichProspectResult;
  suppressed: boolean;
}

async function enrichProspectInternal(
  prospectId: number,
): Promise<InternalEnrichOutcome> {
  const prospect = getOutreachProspect(prospectId);
  if (!prospect) {
    return {
      result: {
        ok: false,
        email: null,
        channel: "call",
        error: "Prospect not found.",
      },
      suppressed: false,
    };
  }

  const isProtected = PROTECTED_STATUSES.has(prospect.status);
  const isInitial = INITIAL_ENRICHABLE_STATUSES.has(prospect.status);
  const currentChannel = toChannel(prospect.channel);

  const websiteUrl = prospect.websiteUrl?.trim() ?? "";
  if (!websiteUrl) {
    if (prospect.email) {
      const suppressed = isSuppressed(prospect.email, prospect.websiteDomain);
      const patch: UpdateOutreachProspectPatch = {
        enrichStatus: "enriched",
        enrichError: null,
      };
      if (suppressed && !isProtected) {
        cancelPendingProspectMessages(
          prospect.id,
          "Email or domain is on the suppression list.",
        );
        patch.status = "unsubscribed";
      }
      updateOutreachProspect(prospect.id, patch);
      return {
        result: { ok: true, email: prospect.email, channel: currentChannel },
        suppressed,
      };
    }

    const domainSuppressed = isSuppressed(null, prospect.websiteDomain);
    const patch: UpdateOutreachProspectPatch = {
      enrichStatus: "no_email",
      enrichError: null,
    };
    if (domainSuppressed && !isProtected) {
      cancelPendingProspectMessages(
        prospect.id,
        "Domain is on the suppression list.",
      );
      patch.status = "unsubscribed";
    } else if (isInitial) {
      patch.channel = "call";
      patch.status = "call_list";
      if (!prospect.callStatus) {
        patch.callStatus = "to_call";
      }
    }
    updateOutreachProspect(prospect.id, patch);
    return {
      result: { ok: true, email: null, channel: patch.channel ?? currentChannel },
      suppressed: domainSuppressed,
    };
  }

  const homeRes = await safeFetchHtml(websiteUrl);
  if (!homeRes.ok) {
    const truncatedError = homeRes.error.slice(0, 300);
    updateOutreachProspect(prospect.id, {
      enrichStatus: "failed",
      enrichError: truncatedError,
    });
    return {
      result: {
        ok: false,
        email: prospect.email,
        channel: currentChannel,
        error: truncatedError,
      },
      suppressed: false,
    };
  }

  const homeIntel = extractWebsiteIntel(homeRes.html, homeRes.finalUrl);
  const fetchedKeys = new Set<string>([
    canonicalUrlKey(websiteUrl),
    canonicalUrlKey(homeRes.finalUrl),
  ]);

  let contactIntel: WebsiteIntel | null = null;
  let contactFinalUrl: string | null = null;
  const firstContactUrl = homeIntel.contactUrls[0];
  if (firstContactUrl) {
    const contactKey = canonicalUrlKey(firstContactUrl);
    if (contactKey === canonicalUrlKey(homeRes.finalUrl)) {
      contactFinalUrl = homeRes.finalUrl;
    } else if (!fetchedKeys.has(contactKey)) {
      fetchedKeys.add(contactKey);
      const contactRes = await safeFetchHtml(firstContactUrl);
      if (contactRes.ok) {
        fetchedKeys.add(canonicalUrlKey(contactRes.finalUrl));
        contactFinalUrl = contactRes.finalUrl;
        contactIntel = extractWebsiteIntel(contactRes.html, contactRes.finalUrl);
      }
    }
  }

  let aboutIntel: WebsiteIntel | null = null;
  const firstAboutUrl = homeIntel.aboutUrls[0];
  if (firstAboutUrl && !fetchedKeys.has(canonicalUrlKey(firstAboutUrl))) {
    fetchedKeys.add(canonicalUrlKey(firstAboutUrl));
    const aboutRes = await safeFetchHtml(firstAboutUrl);
    if (aboutRes.ok) {
      fetchedKeys.add(canonicalUrlKey(aboutRes.finalUrl));
      aboutIntel = extractWebsiteIntel(aboutRes.html, aboutRes.finalUrl);
    }
  }

  const collectedIntels: WebsiteIntel[] = [homeIntel];
  if (contactIntel) collectedIntels.push(contactIntel);
  if (aboutIntel) collectedIntels.push(aboutIntel);

  const allEmails = collectedIntels.flatMap((intel) => intel.emails);
  const effectiveDomain =
    normalizeDomain(homeRes.finalUrl) ??
    normalizeDomain(prospect.websiteDomain) ??
    normalizeDomain(websiteUrl);
  const ranked = rankCorporateEmails(allEmails, effectiveDomain);
  const socialLinks = mergeSocialLinks(collectedIntels);
  const contactPageUrl = contactFinalUrl ?? prospect.contactPageUrl ?? null;
  const siteSummary = buildMergedSiteSummary(
    homeIntel.summaryText,
    aboutIntel?.summaryText,
    contactIntel?.summaryText,
  );

  const preferredDomain =
    normalizeDomain(prospect.websiteDomain) ?? effectiveDomain;
  const domainPatch: Partial<UpdateOutreachProspectPatch> =
    !prospect.websiteDomain && preferredDomain
      ? { websiteDomain: preferredDomain }
      : {};

  const hasRecordedCallDisposition =
    prospect.status === "call_list" &&
    prospect.callStatus !== null &&
    prospect.callStatus !== "to_call";
  const preserveExistingEmail =
    (prospect.status === "drafted" || prospect.status === "approved") &&
    Boolean(prospect.email);

  if (ranked.length > 0) {
    const chosenEmail =
      ranked.find(
        (candidate) =>
          !isSuppressed(candidate, preferredDomain) &&
          !isSuppressed(candidate, effectiveDomain),
      ) ?? ranked[0]!;

    if (isProtected) {
      const suppressed =
        isSuppressed(prospect.email ?? chosenEmail, preferredDomain) ||
        isSuppressed(prospect.email ?? chosenEmail, effectiveDomain);
      updateOutreachProspect(prospect.id, {
        ...domainPatch,
        ...(prospect.email ? {} : { email: chosenEmail }),
        emailCandidatesJson: JSON.stringify(ranked),
        contactPageUrl,
        socialLinks,
        siteSummary,
        enrichStatus: "enriched",
        enrichError: null,
      });
      return {
        result: {
          ok: true,
          email: prospect.email ?? chosenEmail,
          channel: currentChannel,
        },
        suppressed,
      };
    }

    const effectiveEmail = preserveExistingEmail
      ? prospect.email!
      : chosenEmail;
    const suppressed =
      isSuppressed(effectiveEmail, preferredDomain) ||
      isSuppressed(effectiveEmail, effectiveDomain);

    const patch: UpdateOutreachProspectPatch = {
      ...domainPatch,
      ...(preserveExistingEmail ? {} : { email: chosenEmail }),
      emailCandidatesJson: JSON.stringify(ranked),
      contactPageUrl,
      socialLinks,
      siteSummary,
      enrichStatus: "enriched",
      enrichError: null,
    };

    if (suppressed) {
      cancelPendingProspectMessages(
        prospect.id,
        "Email or domain is on the suppression list.",
      );
      patch.status = "unsubscribed";
    } else if (!hasRecordedCallDisposition) {
      if (!preserveExistingEmail) {
        patch.channel = "email";
      }
      if (prospect.status === "call_list") {
        patch.status = "discovered";
        patch.callStatus = null;
      }
    }

    updateOutreachProspect(prospect.id, patch);
    return {
      result: {
        ok: true,
        email: effectiveEmail,
        channel: patch.channel ?? currentChannel,
      },
      suppressed,
    };
  }

  const domainSuppressed =
    isSuppressed(prospect.email, preferredDomain) ||
    isSuppressed(prospect.email, effectiveDomain);

  if (isProtected) {
    updateOutreachProspect(prospect.id, {
      ...domainPatch,
      emailCandidatesJson: "[]",
      contactPageUrl,
      socialLinks,
      siteSummary,
      enrichStatus: prospect.email ? "enriched" : "no_email",
      enrichError: null,
    });
    return {
      result: {
        ok: true,
        email: prospect.email,
        channel: currentChannel,
      },
      suppressed: domainSuppressed,
    };
  }

  const patch: UpdateOutreachProspectPatch = {
    ...domainPatch,
    emailCandidatesJson: "[]",
    contactPageUrl,
    socialLinks,
    siteSummary,
    enrichError: null,
    enrichStatus: prospect.email ? "enriched" : "no_email",
  };

  if (domainSuppressed) {
    cancelPendingProspectMessages(
      prospect.id,
      "Domain is on the suppression list.",
    );
    patch.status = "unsubscribed";
  } else if (!prospect.email && isInitial) {
    patch.channel = "call";
    patch.status = "call_list";
    if (!prospect.callStatus) {
      patch.callStatus = "to_call";
    }
  }

  updateOutreachProspect(prospect.id, patch);

  return {
    result: {
      ok: true,
      email: prospect.email,
      channel: patch.channel ?? currentChannel,
    },
    suppressed: domainSuppressed,
  };
}

/**
 * Enrich a single outreach prospect from its public website (homepage + up to
 * 1 contact page + up to 1 about page) using SSRF-safe bounded fetches.
 * Preserves contacted/terminal statuses and respects the suppression list.
 */
export async function enrichProspectById(
  prospectId: number,
): Promise<EnrichProspectResult> {
  try {
    const { result } = await enrichProspectInternal(prospectId);
    return result;
  } catch (err) {
    const message = errorMessage(err).slice(0, 300);
    console.error(
      `[outreach/enrich] enrichProspectById(${prospectId}) failed:`,
      err,
    );
    let existing: OutreachProspect | null = null;
    try {
      existing = getOutreachProspect(prospectId);
      if (existing) {
        updateOutreachProspect(prospectId, {
          enrichStatus: "failed",
          enrichError: message,
        });
      }
    } catch {
      // Best-effort failure persistence.
    }
    return {
      ok: false,
      email: existing?.email ?? null,
      channel: existing ? toChannel(existing.channel) : "call",
      error: message,
    };
  }
}

/**
 * Enrich pending prospects for a campaign with bounded concurrency (4 at a time).
 */
export async function enrichPendingProspectsForCampaign(
  campaignId: number,
  limit = 40,
): Promise<BatchEnrichResult> {
  const maxItems = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 40;
  if (maxItems === 0) {
    return { enriched: 0, emailReady: 0, callList: 0, failed: 0 };
  }

  const pending = listOutreachProspects(campaignId, { enrichStatus: "pending" })
    .filter(
      (prospect) =>
        !PROTECTED_STATUSES.has(prospect.status) &&
        prospect.status !== "skipped",
    )
    .slice(0, maxItems);

  const outcomes = await runWithConcurrency(
    pending,
    ENRICH_CONCURRENCY,
    async (prospect): Promise<InternalEnrichOutcome> => {
      try {
        return await enrichProspectInternal(prospect.id);
      } catch (err) {
        const message = errorMessage(err).slice(0, 300);
        console.error(
          `[outreach/enrich] batch enrich failed for prospect ${prospect.id}:`,
          err,
        );
        try {
          updateOutreachProspect(prospect.id, {
            enrichStatus: "failed",
            enrichError: message,
          });
        } catch {
          // Best-effort failure persistence.
        }
        return {
          result: {
            ok: false,
            email: prospect.email,
            channel: toChannel(prospect.channel),
            error: message,
          },
          suppressed: false,
        };
      }
    },
  );

  let enriched = 0;
  let emailReady = 0;
  let callList = 0;
  let failed = 0;

  for (const outcome of outcomes) {
    if (!outcome.result.ok) {
      failed++;
      continue;
    }
    enriched++;
    if (outcome.suppressed) {
      continue;
    }
    if (outcome.result.channel === "email" && outcome.result.email) {
      emailReady++;
    } else {
      callList++;
    }
  }

  return { enriched, emailReady, callList, failed };
}
