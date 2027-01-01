/**
 * Single source of truth for which public CMS website requests are safe to
 * edge-cache (Cloudflare / CDN).
 *
 * Edge-safe (no Node built-ins) so Next.js middleware can call it directly.
 * The production HTTP proxy (`voice-gateway.mjs`) upgrades the final response's
 * cache headers ONLY when the rendered page returns HTTP 200 text/html with no
 * `Set-Cookie` header.
 */

export const PUBLIC_CACHE_SIGNAL_HEADER = "x-adonis-public-cache";

/**
 * First-segment paths beneath a site root that are dynamic, personalised,
 * transactional, or secret and must NEVER be publicly cached:
 * - `book`: live booking page / embed / preselected therapy
 * - `vouchers`: fires server-side Meta CAPI ViewContent + Stripe return
 * - `c`: campaign landing pages (view counter, ad-only cookie, CAPI, Stripe return)
 * - `v`: recipient secret gift-voucher reveal page
 * - `blog-posts`: legacy 308 redirect shim
 */
const NON_CACHEABLE_SITE_SEGMENTS = new Set(["book", "vouchers", "c", "v", "blog-posts"]);

/** Query params that alter rendered HTML or carry private/checkout state. */
const NON_CACHEABLE_QUERY_KEYS = [
  "cmsedit",
  "preview",
  "paid",
  "session_id",
  "k",
  "embed",
  "site",
] as const;

export interface PublicSiteCacheCheckInput {
  method: string;
  /** Rewritten internal path under `/site/<slug>...`. */
  rewrittenSitePath: string;
  searchParams: URLSearchParams;
  hasStaffCookie: boolean;
  hasClientCookie: boolean;
  hasRscOrPrefetchHeader: boolean;
}

export function isPublicSiteHtmlCacheable(input: PublicSiteCacheCheckInput): boolean {
  const method = input.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  if (input.hasStaffCookie || input.hasClientCookie || input.hasRscOrPrefetchHeader) return false;
  if (!input.rewrittenSitePath.startsWith("/site/")) return false;

  // Strip `/site/<slug>` prefix to inspect the site-relative path.
  const rest = input.rewrittenSitePath.slice("/site/".length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx !== -1) {
    const afterSlug = rest.slice(slashIdx + 1);
    const firstSegment = afterSlug.split("/")[0]?.toLowerCase() ?? "";
    if (NON_CACHEABLE_SITE_SEGMENTS.has(firstSegment)) return false;
  }

  for (const key of NON_CACHEABLE_QUERY_KEYS) {
    if (input.searchParams.has(key)) return false;
  }

  return true;
}
