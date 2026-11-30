/**
 * The page address a Meta event carries (event_source_url): origin and path,
 * plus the ad click's fbclid when there is one, and nothing else. The query
 * can hold an offer's ad-only access key (k), UTM tags or an email address
 * from a link, none of which Meta needs. Used by the browser (PixelEvent) and
 * the server (lib/facebook/capi.ts adContextFromHeaders) alike, so it has no
 * server-only imports.
 */
export function cleanEventUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const fbclid = u.searchParams.get("fbclid");
    const click = fbclid && /^[\w-]{10,500}$/.test(fbclid) ? `?fbclid=${fbclid}` : "";
    return `${u.origin}${u.pathname}${click}`.slice(0, 1000);
  } catch {
    return null;
  }
}
