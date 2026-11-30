import { resolvePublicSite, normalizeHost } from "@/lib/cms/resolveHost";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { isBot } from "@/lib/analytics/pageViews";
import { adContextFromHeaders, queueFunnelEvent } from "@/lib/facebook/capi";
import { knownVisitorPerson } from "@/lib/facebook/knownVisitor";
import { verifyViewContentToken } from "@/lib/facebook/viewContentToken";

export const dynamic = "force-dynamic";

const NO_CONTENT = () => new Response(null, { status: 204 });
const MAX_BODY_CHARS = 8192;
const SITE_LIMIT_PER_MIN = 300;

/**
 * Public: a campaign page's server-side ViewContent, sent by the browser the
 * moment the visitor accepts the cookie banner (components/campaigns/
 * PixelEvent.tsx). The render could not send it: a visitor arriving from an
 * ad has not answered the banner yet, so the page saw no consent.
 *
 * Nothing is sent unless all of these hold: the request is for a client
 * domain (resolved by host, as /api/site-events), the signed token was minted
 * by that site's campaign page with an offer on it (lib/facebook/
 * viewContentToken.ts), and the consent cookie SiteTracking sets on Accept is
 * there. The token's event id is the browser Pixel's, and the queue key, so
 * one page view sends one event however often this is called. Always 204.
 */
export async function POST(req: Request) {
  try {
    const ip = clientIp(req);
    if (!rateLimit(`view-content:${ip}`, 30, 60_000).ok) return NO_CONTENT();
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_CHARS) return NO_CONTENT();
    if (isBot(req.headers.get("user-agent"))) return NO_CONTENT();
    const host = siteRequestHost();
    const site = resolvePublicSite({ host, siteParam: null });
    if (!site || site.resolvedVia !== "host") return NO_CONTENT();
    if (!rateLimit(`view-content:site:${site.site.id}`, SITE_LIMIT_PER_MIN, 60_000).ok) return NO_CONTENT();

    const text = await req.text();
    if (text.length > MAX_BODY_CHARS) return NO_CONTENT();
    let body: { token?: unknown; u?: unknown } | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      return NO_CONTENT();
    }
    const claim = verifyViewContentToken(String(body?.token ?? ""));
    if (!claim || claim.tenantId !== site.tenantId || claim.siteId !== site.site.id) return NO_CONTENT();

    // The page's own address (with an ad click's fbclid), only when it is on this site's host.
    let pageUrl: string | null = null;
    if (typeof body?.u === "string") {
      try {
        const u = new URL(body.u);
        if (normalizeHost(u.host) === normalizeHost(host ?? "")) pageUrl = u.toString();
      } catch {
        pageUrl = null;
      }
    }
    const ctx = adContextFromHeaders(req.headers, ip, pageUrl);
    if (!ctx.consent) return NO_CONTENT();
    queueFunnelEvent({
      tenantId: claim.tenantId,
      siteId: claim.siteId,
      name: "ViewContent",
      eventId: claim.eventId,
      ctx,
      custom: claim.params,
      person: knownVisitorPerson(req.headers.get("cookie"), claim.tenantId),
    });
  } catch (err) {
    console.error("[capi] view-content beacon failed", err);
  }
  return NO_CONTENT();
}
