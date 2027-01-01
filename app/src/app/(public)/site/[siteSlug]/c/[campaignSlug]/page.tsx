/**
 * NAMESPACE NOTE: this route permanently reserves the `/c/*` path segment on
 * every public site — `/site/<slug>/c/<campaignSlug>` resolves HERE, ahead
 * of the catch-all CMS page renderer (site/[siteSlug]/[...slug]/page.tsx). A
 * CMS page ever published at a `/c/...` slug would be shadowed and
 * unreachable, same accepted tradeoff as the existing `/blog/*` segment
 * (also a dedicated route ahead of the catch-all, for the same structural
 * reason). Not a bug — just a reserved-namespace cost worth knowing about if
 * a client ever wants a CMS page at `/c/...`.
 *
 * NO SITE NAVIGATION HERE, DELIBERATELY. The blog routes render inside the
 * tenant's own navbar and footer (lib/cms/siteChrome), because a blog is part
 * of the website. A campaign landing page sells one thing, and every link in
 * a navbar is an exit from it (decided with the operator 2026-09-19). So it
 * takes the site's DESIGN — its stylesheet and fonts (getSiteChrome().head)
 * and its own photographs (getSitePhotos) — but not its header or footer.
 * Since 2026-10-14: the operator found the page built from the app theme
 * alone looked nothing like their site.
 */
import type { Metadata } from "next";
import fs from "node:fs";
import path from "node:path";
import { notFound } from "next/navigation";

import { getCurrentMembership } from "@/lib/auth";
import { resolvePublicSite, siteUrl, type PublicSite } from "@/lib/cms/resolveHost";
import { siteVerificationMeta } from "@/lib/cms/render";
import { runWithTenant, getCurrentTenant } from "@/lib/db/tenant";
import {
  findApprovedLandingAsset,
  getCampaignBySlug,
  incrementCampaignViews,
  listAssets,
  type Campaign,
} from "@/lib/campaigns/store";
import { parseLandingBody, type ParsedLandingBody } from "@/lib/campaigns/assetBody";
import { signCampaignSignupToken } from "@/lib/campaigns/signupToken";
import { getThemeForTenant } from "@/lib/settings";
import { getSiteChrome, headerLogoSrc } from "@/lib/cms/siteChrome";
import { getSitePhotos } from "@/lib/cms/sitePhotos";
import { topicWords } from "@/lib/cms/sitePhotosModel";
import type { ThemeConfig } from "@/lib/theme";
import { getBusinessProfile, type BusinessProfile } from "@/lib/businessProfile";
import { resolveLogoPath } from "@/lib/branding";
import { CampaignLanding } from "@/components/campaigns/CampaignLanding";
import { SiteBeacon } from "@/components/cms/SiteBeacon";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { SiteTracking } from "@/components/cms/SiteTracking";
import type { LandingOffer } from "@/components/campaigns/OfferBuyBox";
import { listOffersForCampaign, getOrder, getOffer as getOfferById } from "@/lib/offers/store";
import { signCheckoutToken } from "@/lib/offers/checkoutToken";
import { fulfilCheckout } from "@/lib/offers/fulfil";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { getCheckoutSession } from "@/lib/stripe/api";
import { cookies, headers, type UnsafeUnwrappedCookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { adContextFromHeaders, queueFunnelEvent } from "@/lib/facebook/capi";
import { PixelEvent } from "@/components/campaigns/PixelEvent";
import { knownVisitorPerson } from "@/lib/facebook/knownVisitor";
import { signViewContentToken } from "@/lib/facebook/viewContentToken";
import { accessCookieName, getOfferAccessKey, hasOfferAccess } from "@/lib/offers/access";
import { RememberOfferAccess } from "@/components/campaigns/RememberOfferAccess";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ siteSlug: string; campaignSlug: string }>;
  searchParams: Promise<{ site?: string; paid?: string; session_id?: string; k?: string; preview?: string }>;
};

const LOGO_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

// Unlike the app chrome's own logo (served via a URL, /api/branding/logo),
// this page inlines the raw bytes as a base64 data URI (see logoDataUri()'s
// doc below) — so an oversized upload bloats THIS page's initial HTML
// directly. Raster logos are already implicitly bounded by whatever upload
// limit exists elsewhere, but an SVG is stored verbatim with no downscale: a
// ~5MB SVG would become a ~6.65MB base64 blob embedded in the document.
// 512KB is generous headroom over any real logo (raster or vector) while
// still ruling out that pathological case.
const MAX_LOGO_BYTES = 512 * 1024;

/**
 * Inline the tenant's uploaded logo as a base64 data URI instead of linking
 * `getChromeLogoSrc()`'s `/api/branding/logo` URL. That endpoint resolves
 * its tenant from the SESSION COOKIE only (api/branding/logo/route.ts ->
 * lib/branding.ts's resolveLogoPath -> getCurrentTenant) — correct for the
 * logged-in app chrome (and for /app/login's lingering-session case), but a
 * public campaign-landing visitor never has one, so that URL would 404 for
 * this page's entire actual audience. Calling resolveLogoPath() directly
 * here (still the SAME lib/branding.ts module the brief points at) runs
 * inside this render's runWithTenant(tenantId, …) binding below, so it
 * always resolves the right tenant's file regardless of any cookie —
 * inlining the bytes also keeps the page genuinely self-contained (no
 * follow-up request that could fail independently). Mirrors
 * api/branding/logo/route.ts's own MIME map and fail-closed-to-null
 * behaviour (no logo / unreadable file -> null -> <Logo> falls back to the
 * neutral AdonisAgent wordmark, same as that route's 404 leaves the admin
 * chrome's <Logo>).
 */
function logoDataUri(): string | null {
  let filePath: string | null;
  try {
    filePath = resolveLogoPath();
  } catch {
    return null;
  }
  if (!filePath) return null;
  try {
    // Stat before read: an oversized file (see MAX_LOGO_BYTES's doc — the
    // pathological case is an uncompressed SVG) shouldn't be inlined at all,
    // so there's no point paying to read+base64-encode it first. <Logo>
    // already renders a text wordmark fallback when src is null, so this is
    // a graceful degrade, not a broken page.
    const size = fs.statSync(filePath).size;
    if (size > MAX_LOGO_BYTES) {
      console.warn(
        `[campaign landing] logo for tenant "${getCurrentTenant().slug}" is ${size} bytes (over the ${MAX_LOGO_BYTES}-byte inline cap) — skipping inline, falling back to text wordmark`,
      );
      return null;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = LOGO_MIME_BY_EXT[ext] ?? "application/octet-stream";
    const buf = fs.readFileSync(filePath);
    return `data:${mime};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

interface Resolved {
  campaign: Campaign;
  body: ParsedLandingBody;
  theme: ThemeConfig;
  siteHead: string;
  photos: string[];
  logoSrc: string | null;
  business: BusinessProfile;
  signupToken: string;
  offers: LandingOffer[];
  /** Ad-only campaign: the key to remember for this visitor (they arrived with it), and whether the page is ad-only at all. */
  rememberKey: string | null;
  adOnly: boolean;
  /** The resolved public site (host → tenant/site), kept around so
   *  generateMetadata can build this page's own canonical URL via
   *  siteUrl() — mirrors PageContext.resolved in lib/cms/render.ts. */
  publicSite: PublicSite;
  /** Request host, for siteUrl()'s dev (?site=) fallback branch — mirrors
   *  PageContext.host in lib/cms/render.ts. */
  host: string | null;
  /** True when rendered for a signed-in staff preview (`?preview=1`). */
  isStaffPreview: boolean;
}

function isStaffOfTenant(tenantId: number): boolean {
  try {
    return getCurrentMembership()?.tenant.id === tenantId;
  } catch {
    return false;
  }
}

/**
 * Full resolve-and-gate for a campaign landing page. Host -> site -> tenant
 * via resolvePublicSite (never client input — see resolveHost.ts's doc),
 * then everything else bound inside runWithTenant(site.tenantId, …) so the
 * ambient ancillaries (the `db` proxy campaign store reads through, plus the
 * ambient-tenant branding readers getBrandFontIds/getBusinessProfile/
 * resolveLogoPath) resolve the RIGHT tenant even though a public visitor
 * carries no session cookie at all — the exact same binding
 * /api/campaigns/signup uses around its own enquiryArrived call.
 *
 * Returns null for every "don't render" case — unmapped host, unknown
 * campaign slug, a still-`ready` (approved-but-unlaunched) campaign reached
 * via the unmapped-host fallback (resolvedVia "fallback" — see below), or
 * the findApprovedLandingAsset gate failing (campaign not in
 * {ready,active}, or no APPROVED landing_page asset) — so both callers
 * below treat every failure identically. No path here ever reveals to the
 * client WHY a page didn't render (matches /api/campaigns/signup folding
 * "unknown token" and "tampered token" into the same 400).
 *
 * Called once per render pass by generateMetadata AND the page component
 * (Next.js runs them as separate passes with no shared cache here — this
 * mirrors site/[siteSlug]/page.tsx's own generateMetadata, which likewise
 * re-runs resolvePageContext rather than sharing it with the page body). The
 * work is a handful of synchronous, in-process better-sqlite3 reads, so
 * paying it twice is not worth adding a request-scoped cache for.
 *
 * Also returns `publicSite` + `host` (unused by the page body itself)
 * purely so generateMetadata can build this page's own canonical URL —
 * same shape lib/cms/render.ts's PageContext carries `resolved`/`host` for.
 *
 * `opts.countView` (this task, default false): when true, bumps the
 * campaign's landing-page view counter (incrementCampaignViews) right after
 * the landing-asset gate passes below — i.e. only once this function has
 * already decided a real, live landing page IS about to render, never on a
 * 404/not-found path. Threaded in as a caller-controlled flag rather than
 * always-on because this function is called twice per real page view
 * (generateMetadata AND the page component below both call it, as separate
 * Next.js render passes with no shared cache — see this doc's own note two
 * paragraphs up) and counting both would double every real view. Only the
 * page component opts in. The increment ALSO has to happen HERE, inside the
 * runWithTenant(...) callback below, rather than after this function
 * returns: incrementCampaignViews writes through the ambient `db` proxy,
 * which resolves the current tenant from the runWithTenant AsyncLocalStorage
 * binding — a binding that's only live for the duration of this callback
 * (see lib/db/tenant.ts's tenantContext.run). A public visitor here carries
 * no session cookie at all, so calling it after the callback has returned
 * would hit getCurrentTenant()'s no-context throw on every single real
 * view — silently swallowed by the try/catch below, sure, but the counter
 * would then never actually move.
 */
function resolveCampaignLanding(
  params: Awaited<Props["params"]>,
  searchParams: Awaited<Props["searchParams"]>,
  opts?: { countView?: boolean },
): Resolved | null {
  const host = siteRequestHost();
  const resolved = resolvePublicSite({
    host,
    siteParam: searchParams.site ?? params.siteSlug,
  });
  if (!resolved) return null;

  const isStaffPreview = searchParams.preview === "1" && isStaffOfTenant(resolved.tenantId);

  return runWithTenant(resolved.tenantId, (): Resolved | null => {
    const campaign = getCampaignBySlug(params.campaignSlug);
    if (!campaign) return null;

    // Unmapped-host fallback (resolvedVia "fallback" — resolveHost.ts's dev
    // preview path, which trusts the URL's siteSlug with no proof of
    // hostname ownership) must not leak a `ready` campaign's landing copy to
    // the public. Signed-in staff of this exact tenant (`?preview=1`) may
    // preview pre-launch pages safely without counting views or firing pixels.
    if (!isStaffPreview && resolved.resolvedVia === "fallback" && campaign.status !== "active") {
      return null;
    }

    const assets = listAssets(campaign.id);
    const landingAsset =
      findApprovedLandingAsset(campaign.status, assets) ??
      (isStaffPreview ? assets.find((a) => a.kind === "landing_page" && a.body.trim().length > 0) ?? null : null);
    if (!landingAsset) return null;

    // Landing-page view counter (this task) — best-effort only: a missed
    // increment must never take down the page. Never count staff previews.
    if (opts?.countView && !isStaffPreview) {
      try {
        incrementCampaignViews(campaign.id);
      } catch (err) {
        console.error("[campaign landing] view-count increment failed:", err);
      }
    }

    const body = parseLandingBody(landingAsset.body) ?? {
      headline: campaign.name,
      subhead: "",
      bullets: [],
      benefits: [],
      faqs: [],
      ctaLabel: "Sign up",
      metaTitle: "",
      metaDescription: "",
    };

    // Mint the signup token HERE — this is the only place in the whole
    // request that has a verified (tenantId, campaignId) pair (resolved
    // from the HOST above + the tenant-scoped campaign lookup just above,
    // never from anything a client sent). It carries that identity down to
    // <CampaignLanding> -> <SignupForm> as the ONLY thing the public form
    // POSTs that names a tenant/campaign — no siteSlug, no campaignSlug (see
    // lib/campaigns/signupToken.ts's header comment for the vulnerability
    // this closes).
    const signupToken = signCampaignSignupToken({
      tenantId: resolved.tenantId,
      campaignId: campaign.id,
    });

    // Something for sale: only with a connected Stripe account, and only an
    // offer the operator has switched on. The token carries the address
    // Stripe returns the buyer to, so nothing in the request can choose it.
    // Ad-only offers show only to visitors who came through the ad link
    // (?k=<key>) or did before (cookie). Everyone else gets the page and the
    // signup form, without prices.
    const accessKey = getOfferAccessKey(campaign.id);
    let cookieKey: string | undefined;
    try {
      cookieKey = (/* @next-codemod-ignore sync request access still works in Next 15 (dev warning only); making this helper and its callers async is a separate migration */
      cookies() as unknown as UnsafeUnwrappedCookies).get(accessCookieName(campaign.id))?.value;
    } catch {
      cookieKey = undefined;
    }
    const allowed = hasOfferAccess(accessKey, searchParams.k, cookieKey);
    const rememberKey = accessKey && searchParams.k === accessKey && cookieKey !== accessKey ? accessKey : null;

    let offers: LandingOffer[] = [];
    if (allowed && canTakePayments(getStripeConnection(resolved.tenantId))) {
      const returnUrl = landingReturnUrl(resolved, params.campaignSlug, host);
      offers = listOffersForCampaign(campaign.id)
        .filter((o) => o.isActive)
        .map((o) => ({
          id: o.id,
          title: o.title,
          priceCents: o.priceCents,
          compareAtCents: o.compareAtCents,
          items: o.items.map((i) => ({ name: i.name, sessions: i.sessions, durationMinutes: i.durationMinutes })),
          useByDate: o.useByDate,
          useWithinDays: o.useWithinDays,
          saleEndsAt: o.saleEndsAt,
          terms: o.terms,
          state: o.state,
          left: o.left,
          checkoutToken: signCheckoutToken({ tenantId: resolved.tenantId, campaignId: campaign.id, offerId: o.id, returnUrl }),
        }));
    }

    const chrome = getSiteChrome(resolved.db, resolved.site.id, resolved.resolvedVia === "host" ? resolved.site.slug : null);
    const siteHead = chrome.head;
    // The site's own header logo matches its design; the uploaded app logo is the fallback.
    const siteLogo = headerLogoSrc(chrome.header);
    const itemNames = listOffersForCampaign(campaign.id).flatMap((o) => o.items.map((i) => i.name));
    const photos = getSitePhotos(resolved.db, resolved.site.id, topicWords(campaign.name, body.headline, ...itemNames), 4);

    return {
      campaign,
      body,
      offers,
      rememberKey,
      adOnly: accessKey !== null,
      theme: getThemeForTenant(resolved.tenantId),
      siteHead,
      photos,
      logoSrc: siteLogo ?? logoDataUri(),
      business: getBusinessProfile(),
      signupToken,
      publicSite: resolved,
      host,
      isStaffPreview,
    };
  });
}

/**
 * Full SEO suite for a campaign landing page: title, description, OG,
 * Twitter card, canonical, robots. `data.body.metaTitle`/`metaDescription`
 * are the AI-generated meta copy (Campaign Engine Slice 2 SEO pass — see
 * ./assetBody's ParsedLandingBody + ./generate's LANDING_FORMAT_RULES);
 * every other field has a defensive fallback chain, because a landing body
 * can legitimately have blank meta fields (an older asset generated before
 * this SEO pass shipped, a model that dropped the field, or the
 * findApprovedLandingAsset default object) and this must never throw or
 * render an obviously-broken title/description.
 *
 * No og:image/twitter:image: the tenant logo is only servable as a data:
 * URI here (see logoDataUri()'s doc — the cookie-scoped /api/branding/logo
 * URL 404s for an anonymous crawler) and a data: URI isn't a valid OG image
 * value, so images are left out entirely rather than shipping a broken one.
 * TODO: og:image once a public campaign image URL exists.
 */
/**
 * This page's own address, for Stripe to send the buyer back to. On a
 * connected domain that's https://domain/c/<slug>; on the platform mount it
 * keeps the request's port, which siteUrl drops (local dev).
 */
function landingReturnUrl(site: PublicSite, campaignSlug: string, host: string | null): string {
  if (!site.primaryHost && host && /:\d+$/.test(host)) {
    const proto = /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https";
    return `${proto}://${host}/site/${site.site.slug}/c/${campaignSlug}`;
  }
  return siteUrl(site, `/c/${campaignSlug}`, host);
}

/**
 * The buyer back from Stripe (?paid=<order>&session_id=<session>). If the
 * webhook hasn't landed yet, ask Stripe about the session and fulfil it here
 * (fulfilCheckout is safe to run twice). Only a session id that matches the
 * order counts, so a guessed order number shows nothing.
 */
async function purchaseState(tenantId: number, searchParams: Awaited<Props["searchParams"]>) {
  const orderId = Number(searchParams.paid);
  const sessionId = String(searchParams.session_id ?? "");
  if (!Number.isInteger(orderId) || orderId <= 0 || !sessionId.startsWith("cs_")) return null;
  const order = runWithTenant(tenantId, () => getOrder(orderId));
  if (!order || order.stripeSessionId !== sessionId) return null;
  let status = order.status;
  let email = order.email;
  if (status === "pending" || status === "expired") {
    const s = await getCheckoutSession(order.stripeAccountId, sessionId);
    if (s.ok && s.data.client_reference_id === String(order.id)) {
      const r = await fulfilCheckout(tenantId, order.stripeAccountId, s.data);
      if (r.status === "fulfilled" || r.status === "already") {
        status = "paid";
        email = s.data.customer_details?.email ?? email;
      }
    }
  }
  if (status !== "paid" && status !== "pending") return null;
  const title = runWithTenant(tenantId, () => getOfferById(order.offerId)?.title ?? "order");
  return {
    status: status === "paid" ? ("paid" as const) : ("processing" as const),
    email,
    title,
    orderId: order.id,
    amountCents: order.amountCents,
    currency: order.currency,
  };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const data = resolveCampaignLanding(params, searchParams);
  if (!data) return { title: "Campaign" };

  const { campaign, body, business, publicSite, host } = data;
  const businessName = business.businessName.trim();
  const headline = body.headline.trim();
  // "headline — business name" only when both halves are real — a bare
  // template-string join (`${headline} — ${businessName}`) would still be
  // "truthy" (a non-empty " — ") even when BOTH are blank, so a naive ||
  // chain built straight from that join would never actually reach the
  // campaign.name fallback below. Same conditional-suffix idiom the
  // pre-SEO version of this function, and buildPageMetadata (site/[siteSlug]
  // /page.tsx), already used.
  const headlineTitle = headline ? (businessName ? `${headline} — ${businessName}` : headline) : "";
  const title = body.metaTitle.trim() || headlineTitle || campaign.name;
  const description = body.metaDescription.trim() || body.subhead.trim() || campaign.offer || undefined;
  const canonical = siteUrl(publicSite, `/c/${params.campaignSlug}`, host);
  // Campaign pages are never indexed: they're temporary offers reached from
  // ads, emails and posts, not part of the website (operator, 2026-10-14:
  // "as long as it's not on the actual website"). Not in the sitemap either.
  const isLive = false;

  return {
    title,
    description,
    alternates: { canonical },
    verification: siteVerificationMeta(publicSite.site),
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: businessName || undefined,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
    robots: isLive ? { index: true, follow: true } : { index: false, follow: false },
  };
}

export default async function CampaignLandingPage(props: Props) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  // countView: true — this is the actual page render (as opposed to
  // generateMetadata's separate pass over the same request), so this is the
  // one call site that should count as a view. See resolveCampaignLanding's
  // opts.countView doc for the full reasoning.
  const data = resolveCampaignLanding(params, searchParams, { countView: true });
  if (!data) notFound();
  const purchase = searchParams.paid ? await purchaseState(data.publicSite.tenantId, searchParams) : null;

  // The offer was seen (prices on screen): Meta's ViewContent, from the
  // browser and our server with the same id (PixelEvent), so Meta keeps one.
  // Only for a visitor who accepted advertising cookies. One who already had
  // is sent from here; one who accepts on this page view is sent when they
  // click Accept (PixelEvent posts the signed token to /api/site/view-content).
  let viewEvent: { eventId: string; params: Record<string, unknown>; serverToken: string | null } | null = null;
  if (!data.isStaffPreview && data.offers.length > 0 && !purchase) {
    const cheapest = Math.min(...data.offers.map((o) => o.priceCents));
    const regionCurrency = getTenantRegionFor(data.publicSite.tenantId).currency;
    const evParams = { content_name: data.campaign.name, content_ids: data.offers.map((o) => String(o.id)), content_type: "product", value: cheapest / 100, currency: regionCurrency };
    const eventId = `vc-${randomUUID()}`;
    const h = await headers();
    // The ad click's fbclid stays on the event's page address: it is Meta's
    // click id when the _fbc cookie is not there yet.
    const fbclid = (searchParams as { fbclid?: string }).fbclid;
    const pageUrl = (() => {
      const base = siteUrl(data.publicSite, `/c/${params.campaignSlug}`, data.host);
      if (!fbclid) return base;
      try {
        const u = new URL(base);
        u.searchParams.set("fbclid", String(fbclid));
        return u.toString();
      } catch {
        return base;
      }
    })();
    const ctx = adContextFromHeaders(h, null, pageUrl);
    queueFunnelEvent({
      tenantId: data.publicSite.tenantId,
      siteId: data.publicSite.site.id,
      name: "ViewContent",
      eventId,
      ctx,
      custom: evParams,
      person: knownVisitorPerson(h.get("cookie"), data.publicSite.tenantId),
    });
    viewEvent = {
      eventId,
      params: evParams,
      serverToken: ctx.consent ? null : signViewContentToken({ tenantId: data.publicSite.tenantId, siteId: data.publicSite.site.id, eventId, params: evParams }),
    };
  }

  return (
    <>
      {!data.isStaffPreview && (data.campaign.status === "active" || data.campaign.status === "ready") && <SiteBeacon />}
      {!data.isStaffPreview && data.rememberKey && <RememberOfferAccess name={`oak_${data.campaign.id}`} value={data.rememberKey} />}
      {!data.isStaffPreview && (
        <SiteTracking siteSlug={data.publicSite.site.slug} pixelId={data.publicSite.site.metaPixelId} googleTagId={data.publicSite.site.googleTagId} />
      )}
      {!data.isStaffPreview && viewEvent && <PixelEvent name="ViewContent" eventId={viewEvent.eventId} params={viewEvent.params} serverToken={viewEvent.serverToken} />}
      <CampaignLanding
        offers={data.offers}
        purchase={purchase}
        body={data.body}
        theme={data.theme}
        siteHead={data.siteHead}
        photos={data.photos}
        dates={{ startsOn: data.campaign.startsOn, endsOn: data.campaign.endsOn }}
        logoSrc={data.logoSrc}
        business={data.business}
        signupToken={data.signupToken}
      />
    </>
  );
}
