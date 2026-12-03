"use server";

import { sealCapiToken } from "@/lib/facebook/capi";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireUserPage, requireAdminPage } from "@/lib/auth";
import { createRequest } from "@/lib/cms/requests";
import {
  extractVerificationToken,
  isValidGoogleTagId,
  isValidPixelId,
  isValidSiteVerification,
  looksLikeMetaTag,
} from "@/lib/cms/trackingIds";
import {
  createSite,
  deleteSiteCascade,
  getSiteBySlug,
  normalizeSlug,
  summariseSiteDeletion,
  updateSite,
  type SiteDeletionSummary,
} from "@/lib/cms/sites";
import { canDeleteSite } from "@/lib/cms/siteDeletion";

export type SiteState = { ok: boolean; error?: string };

/** Admin: directly provision a new client site (you, the agency). */
export async function addSiteAction(
  _prev: SiteState,
  formData: FormData,
): Promise<SiteState> {
  await requireAdminPage();
  const name = String(formData.get("name") ?? "").trim();
  const slug = normalizeSlug(String(formData.get("slug") ?? "") || name);
  const primaryHost = String(formData.get("primaryHost") ?? "").trim();
  if (!name) return { ok: false, error: "Site name is required." };
  if (!slug) return { ok: false, error: "A valid slug is required." };
  try {
    await createSite({ name, slug, primaryHost: primaryHost || null });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not create site." };
  }
  revalidatePath("/cms");
  redirect(`/cms/${slug}`);
}

export type RequestState = { ok: boolean; error?: string };

export async function createRequestAction(
  _prev: RequestState,
  formData: FormData,
): Promise<RequestState> {
  const user = await requireUserPage();
  const businessName = String(formData.get("businessName") ?? "").trim();
  if (!businessName) return { ok: false, error: "Business name is required." };

  createRequest({
    businessName,
    contactName: String(formData.get("contactName") ?? "").trim() || null,
    contactEmail: String(formData.get("contactEmail") ?? "").trim() || null,
    notes: String(formData.get("notes") ?? "").trim() || null,
  });

  revalidatePath("/cms/requests");
  revalidatePath("/cms");
  redirect(user.role === "admin" ? "/cms?requested=1" : "/cms/request?sent=1");
}

// ============ Delete site ============

export type SiteDeletionSummaryState =
  | { ok: true; summary: SiteDeletionSummary }
  | { ok: false; error: string };

/** Admin: what deleting this site would remove, for the confirm modal. */
export async function getSiteDeletionSummaryAction(
  siteSlug: string,
): Promise<SiteDeletionSummaryState> {
  await requireAdminPage();
  const site = await getSiteBySlug(siteSlug);
  if (!site) return { ok: false, error: "Unknown site." };
  const summary = await summariseSiteDeletion(site.id);
  return { ok: true, summary };
}

/**
 * Admin: permanently delete a site and everything belonging to it. Refuses
 * unless `confirmSlug` exactly matches the site's own slug (typed
 * confirmation, enforced here — not just in the UI) and unless every domain
 * still mapped to the site is unverified — deleting a site a live, verified
 * domain still points at would take a client's website down without warning.
 */
export async function deleteSiteAction(
  siteSlug: string,
  confirmSlug: string,
): Promise<SiteState> {
  await requireAdminPage();
  const site = await getSiteBySlug(siteSlug);
  if (!site) return { ok: false, error: "Unknown site." };

  const summary = await summariseSiteDeletion(site.id);
  const verifiedDomains = summary.domains.filter((d) => d.verified).length;
  const decision = canDeleteSite({ confirmSlug, siteSlug: site.slug, verifiedDomains });
  if (!decision.ok) return { ok: false, error: decision.reason };

  await deleteSiteCascade(site.id);
  revalidatePath("/cms");
  return { ok: true };
}

/**
 * Set (or clear) a site's tracking tags.
 *
 * Validated here as well as at render. The render check stops a bad value
 * reaching a <script> tag; validating on save is the only place an operator
 * finds out they pasted the wrong thing. A GTM container typed into the
 * Meta box would otherwise just silently never fire, and nobody looks again
 * for weeks.
 *
 * Both are written in one call so a half-saved pair cannot exist.
 */
/**
 * The site's Meta Conversions API token (server-side events) and the optional
 * Events Manager test code. The token is write-only: it is sealed on the way
 * in and never sent back to a browser; `token` null keeps the saved one,
 * `removeToken` deletes it. Admin-only.
 */
export async function saveConversionsApiAction(
  siteSlug: string,
  opts: { token: string | null; testCode: string; removeToken?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  await requireAdminPage();
  const site = await getSiteBySlug(siteSlug);
  if (!site) return { ok: false, error: "Unknown site." };
  const token = (opts.token ?? "").trim();
  if (token && !/^[A-Za-z0-9_-]{40,600}$/.test(token)) {
    return { ok: false, error: "That does not look like a Conversions API token. Copy the whole token Meta shows under the Pixel's Settings, Conversions API." };
  }
  const testCode = opts.testCode.trim();
  if (testCode && !/^TEST\d{3,12}$/i.test(testCode)) {
    return { ok: false, error: "A test event code looks like TEST12345. Leave it empty once you have checked events arrive." };
  }
  await updateSite(site.id, {
    ...(opts.removeToken ? { metaCapiToken: null } : token ? { metaCapiToken: sealCapiToken(token) } : {}),
    metaCapiTestCode: testCode ? testCode.toUpperCase() : null,
  });
  revalidatePath(`/cms/${siteSlug}/domains`);
  return { ok: true };
}

export async function saveTrackingAction(
  siteSlug: string,
  pixelId: string,
  googleTagId: string,
  siteVerification = "",
): Promise<{ ok: boolean; error?: string }> {
  await requireAdminPage();
  const site = await getSiteBySlug(siteSlug);
  if (!site) return { ok: false, error: "Unknown site." };

  const pixel = pixelId.trim();
  const google = googleTagId.trim();
  // Google shows the token inside a whole <meta> tag, and that is what
  // gets copied. Take the token out of the paste rather than rejecting it.
  const verification = extractVerificationToken(siteVerification);

  if (pixel && !isValidPixelId(pixel)) {
    return {
      ok: false,
      error:
        "That Meta Pixel id does not look right. It is 8 to 20 digits and nothing else — a GTM container goes in the Google box.",
    };
  }
  if (google && !isValidGoogleTagId(google)) {
    return {
      ok: false,
      error:
        "That Google tag does not look right. Use a container (GTM-XXXXXXX), a GA4 tag (G-XXXXXXXXXX) or an Ads id (AW-123456789).",
    };
  }

  if (verification && !isValidSiteVerification(verification)) {
    return {
      ok: false,
      error: looksLikeMetaTag(siteVerification)
        ? "That meta tag has no content=\"…\" value to read. Copy the token Google shows, or the whole tag including its content attribute."
        : "That Google verification token does not look right. It is the long content=\"…\" value from Search Console — letters, digits, hyphens and underscores.",
    };
  }

  await updateSite(site.id, {
    metaPixelId: pixel || null,
    googleTagId: google ? google.toUpperCase() : null,
    googleSiteVerification: verification || null,
  });
  revalidatePath(`/cms/${siteSlug}`);
  revalidatePath(`/cms/${siteSlug}/domains`);
  return { ok: true };
}
