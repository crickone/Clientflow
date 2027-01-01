/**
 * AdonisAgent client-domain proxy (Cloudflare Worker).
 *
 * Every client domain (www.optimalhealthatinspire.ie, ...) is a Cloudflare
 * for SaaS custom hostname on the adonisagent.ie zone. This Worker runs on
 * the zone's catch-all route (`*\/*`) and forwards each request to the one
 * Railway service, telling the app which domain the visitor typed and proving,
 * with a shared secret, that the request came through here. The app trusts
 * that domain only with the secret: see app/src/lib/cms/proxyHost.ts.
 *
 * Edge caching:
 *   Published marketing & blog HTML pages are cached in Cloudflare's edge cache
 *   (`caches.default`) for 60s (stale-while-revalidate 300s) when the origin
 *   emits `CDN-Cache-Control: public, ...` on HTTP 200 with no `Set-Cookie`.
 *   Ad/tracking query params (fbclid, gclid, utm_*, etc.) are stripped from the
 *   cache key so paid ad traffic hits the edge cache rather than origin.
 *   Dynamic/transactional/secret routes (/app, /api, /book, /vouchers, /c/*,
 *   /v/*, /f/*, /u/*, /m/*, /dd/*, previews, cookies) always bypass the cache.
 *
 * Variables (Worker > Settings > Variables):
 *   ORIGIN      e.g. https://clientflow-production-ee94.up.railway.app
 *   PROXY_KEY   secret; the same value as SITES_PROXY_SECRET on Railway
 *
 * Deploy: Workers & Pages > Create > paste this file, add the variables,
 * then add the route `*\/*` on the adonisagent.ie zone (Settings > Domains &
 * Routes). Re-paste after any change to this file.
 */

const BYPASS_FIRST_SEGMENTS = new Set([
  "api",
  "app",
  "_next",
  "book",
  "vouchers",
  "c",
  "v",
  "f",
  "u",
  "m",
  "dd",
  "blog-posts",
  "site-media",
  "library-media",
]);

const BYPASS_QUERY_KEYS = ["cmsedit", "preview", "paid", "session_id", "k", "embed", "site"];

const TRACKING_QUERY_EXACT = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "ttclid",
  "mc_cid",
  "mc_eid",
  "_ga",
  "_gl",
  "ref",
]);

function isTrackingParam(key) {
  const lower = key.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_QUERY_EXACT.has(lower);
}

function canUseEdgeCache(request, url) {
  if (request.method !== "GET") return false;
  const firstSegment = url.pathname.replace(/^\/+/, "").split("/")[0]?.toLowerCase() ?? "";
  if (BYPASS_FIRST_SEGMENTS.has(firstSegment)) return false;
  if (/\.(png|jpe?g|svg|ico|webp|gif|mp4|webm|mov|otf|ttf|woff2?|css|js|xml|txt|webmanifest)$/i.test(url.pathname)) {
    return false;
  }
  for (const k of BYPASS_QUERY_KEYS) {
    if (url.searchParams.has(k)) return false;
  }
  const cookie = request.headers.get("cookie") || "";
  if (cookie.includes("clientflow_session=") || cookie.includes("cf_client_session=")) return false;
  if (
    request.headers.get("rsc") ||
    request.headers.get("next-router-prefetch") ||
    request.headers.get("next-router-segment-prefetch")
  ) {
    return false;
  }
  return true;
}

function buildNormalizedCacheKey(url) {
  const normalized = new URL(url.toString());
  const kept = [];
  for (const [k, v] of normalized.searchParams.entries()) {
    if (!isTrackingParam(k)) kept.push([k, v]);
  }
  kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  normalized.search = "";
  for (const [k, v] of kept) normalized.searchParams.append(k, v);
  normalized.hash = "";
  return new Request(normalized.toString(), { method: "GET" });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    // The platform's own names are not client domains: leave them to their
    // own DNS records rather than looping them back through here.
    if (host === "adonisagent.ie" || host.endsWith(".adonisagent.ie")) {
      return fetch(request);
    }

    const edgeCacheEligible = canUseEdgeCache(request, url);
    const cache = edgeCacheEligible && typeof caches !== "undefined" ? caches.default : null;
    const cacheKey = cache ? buildNormalizedCacheKey(url) : null;

    if (cache && cacheKey) {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const out = new Response(hit.body, hit);
        out.headers.set("cache-control", "public, max-age=0, must-revalidate");
        out.headers.set("x-adonis-edge-cache", "HIT");
        return out;
      }
    }

    const origin = new URL(env.ORIGIN);
    const target = new URL(url.pathname + url.search, origin);

    const headers = new Headers(request.headers);
    headers.set("x-adonis-site-host", host);
    headers.set("x-adonis-proxy-key", env.PROXY_KEY);
    headers.set("x-forwarded-proto", "https");
    // The visitor's real address, first, so rate limits count visitors and
    // not Cloudflare.
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) headers.set("x-forwarded-for", ip);
    headers.delete("host");

    const res = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
      redirect: "manual",
    });

    // A redirect the app wrote with its own (Railway) name goes back out on
    // the client's domain.
    const location = res.headers.get("location");
    if (location) {
      try {
        const loc = new URL(location, target);
        if (loc.host === origin.host) {
          loc.host = host;
          loc.protocol = "https:";
          const out = new Response(res.body, res);
          out.headers.set("location", loc.toString());
          return out;
        }
      } catch {
        // not a URL; pass it through as-is
      }
    }

    if (cache && cacheKey) {
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      const cdnCc = (
        res.headers.get("cloudflare-cdn-cache-control") ||
        res.headers.get("cdn-cache-control") ||
        ""
      ).toLowerCase();
      const hasSetCookie = res.headers.has("set-cookie");

      if (res.status === 200 && ct.includes("text/html") && cdnCc.includes("public") && !hasSetCookie) {
        const toCache = new Response(res.clone().body, res);
        // Browser revalidates, while Cloudflare edge retains for 60s + 300s SWR.
        toCache.headers.set("cache-control", "public, max-age=60, stale-while-revalidate=300");
        toCache.headers.delete("set-cookie");
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(cache.put(cacheKey, toCache));
        } else {
          await cache.put(cacheKey, toCache);
        }
        const out = new Response(res.body, res);
        out.headers.set("x-adonis-edge-cache", "MISS");
        return out;
      }

      const out = new Response(res.body, res);
      out.headers.set("x-adonis-edge-cache", "BYPASS");
      return out;
    }

    return res;
  },
};
