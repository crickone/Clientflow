import "server-only";
import { envSiteSlugForHost } from "./siteHostsEnv";

import { eq } from "drizzle-orm";

import { controlDb } from "@/lib/db/control";
import { siteDomains, sites, type Site } from "@/lib/db/schema";
import {
  getTenantById,
  openTenantDb,
  type TenantDb,
} from "@/lib/db/tenant";
import { listTenants } from "@/lib/tenants";
import { getCurrentMembership } from "@/lib/auth";
import { appHost } from "./previewHost";

/**
 * PUBLIC site resolution. Public requests have no session cookie, so the normal
 * request-scoped `db` proxy would silently resolve to the default tenant. Public
 * rendering MUST go through here instead: resolve the host → site/tenant via the
 * control-plane `site_domains` table (always available, like auth), then open
 * that tenant DB explicitly and query by site_id.
 *
 * Dev fallback: when there's no mapped host (localhost), accept `?site=<slug>`
 * against the default tenant so the public site is viewable without DNS.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);
const SLUG_CACHE_TTL_MS = 60_000;
const SLUG_CACHE_MAX = 500;
const gSlug = globalThis as unknown as {
  __adonisSiteSlugOwnerCache?: Map<string, { tenantId: number | null; at: number }>;
};
const slugOwnerCache =
  gSlug.__adonisSiteSlugOwnerCache ??
  (gSlug.__adonisSiteSlugOwnerCache = new Map<string, { tenantId: number | null; at: number }>());

function rememberSlugOwner(slug: string, tenantId: number | null, now: number): void {
  if (slugOwnerCache.size >= SLUG_CACHE_MAX && !slugOwnerCache.has(slug)) {
    const oldest = slugOwnerCache.keys().next().value;
    if (oldest !== undefined) slugOwnerCache.delete(oldest);
  }
  slugOwnerCache.set(slug, { tenantId, at: now });
}

export interface PublicSite {
  db: TenantDb;
  tenantId: number;
  tenantDbFile: string;
  site: Site;
  /** Canonical host for absolute URLs (sitemap/canonical/OG). */
  primaryHost: string | null;
  /**
   * How this site was resolved: `"host"` = a real, ownership-verified
   * hostname mapped in the control-plane `site_domains` table (step 1
   * below) — the strong case. `"fallback"` = the dev/unmapped-host slug
   * search (step 2) that lets `/site/<slug>` preview work before a
   * client's DNS is pointed — it trusts the URL's `siteSlug` alone, with
   * no proof of ownership. Most callers can ignore this; it exists so a
   * route can choose to withhold not-yet-public content (e.g. an
   * unlaunched campaign landing page) when reached via the weaker,
   * guessable path. See site/[siteSlug]/c/[campaignSlug]/page.tsx.
   */
  resolvedVia: "host" | "fallback";
}

export function normalizeHost(host?: string | null): string | null {
  if (!host) return null;
  const h = host.split(",")[0].split(":")[0].trim().toLowerCase();
  return h || null;
}

export function resolvePublicSite(opts: {
  host?: string | null;
  siteParam?: string | null;
}): PublicSite | null {
  const host = normalizeHost(opts.host);

  // 1) Real hostname → control-plane site_domains.
  if (host && !LOCAL_HOSTS.has(host) && !host.endsWith(".local")) {
    const domain = controlDb
      .select()
      .from(siteDomains)
      .where(eq(siteDomains.host, host))
      .get();
    // Only honour OWNERSHIP-VERIFIED mappings: an unverified row is a claim,
    // not proof the tenant controls the hostname (see lib/cms/domains.ts).
    if (domain && domain.verifiedAt) {
      const tenant = getTenantById(domain.tenantId);
      if (tenant) {
        const conn = openTenantDb(tenant.dbFile);
        const site = conn.db
          .select()
          .from(sites)
          .where(eq(sites.id, domain.siteId))
          .get();
        if (site) {
          return {
            db: conn.db,
            tenantId: tenant.id,
            tenantDbFile: tenant.dbFile,
            site,
            primaryHost: site.primaryHost ?? host,
            resolvedVia: "host",
          };
        }
      }
    }
  }

  // 2) Slug fallback: ?site=<slug> / /site/<slug>. A site can live in ANY tenant,
  //    so search the active tenants in registry order — there is no "default"
  //    tenant to try first any more. Connections are cached, so this stays cheap.
  //
  //    On the APP host this is only honoured for a signed-in member of the
  //    business that owns the site: the fallback trusts the URL alone, bespoke
  //    pages run their own scripts verbatim, and the app host is where the
  //    staff cookie lives. Everyone else is sent to the preview origin by the
  //    middleware before getting here (lib/cms/previewHost.ts).
  const slug = opts.siteParam?.trim().toLowerCase();
  if (slug) {
    const onAppHost = host !== null && host === appHost(process.env);
    const now = Date.now();
    const cached = slugOwnerCache.get(slug);
    if (cached && now - cached.at < SLUG_CACHE_TTL_MS) {
      if (cached.tenantId === null) return null;
      const tenant = getTenantById(cached.tenantId);
      if (tenant && tenant.isActive !== false) {
        const conn = openTenantDb(tenant.dbFile);
        const site = conn.db
          .select()
          .from(sites)
          .where(eq(sites.slug, slug))
          .get();
        if (site) {
          if (onAppHost && getCurrentMembership()?.tenant.id !== tenant.id) return null;
          return {
            db: conn.db,
            tenantId: tenant.id,
            tenantDbFile: tenant.dbFile,
            site,
            primaryHost: site.primaryHost,
            resolvedVia: "fallback",
          };
        }
      }
      slugOwnerCache.delete(slug);
    }

    for (const tenant of listTenants()) {
      if (tenant.isActive === false) continue;
      const conn = openTenantDb(tenant.dbFile);
      const site = conn.db
        .select()
        .from(sites)
        .where(eq(sites.slug, slug))
        .get();
      if (site) {
        rememberSlugOwner(slug, tenant.id, now);
        if (onAppHost && getCurrentMembership()?.tenant.id !== tenant.id) return null;
        return {
          db: conn.db,
          tenantId: tenant.id,
          tenantDbFile: tenant.dbFile,
          site,
          primaryHost: site.primaryHost,
          resolvedVia: "fallback",
        };
      }
    }
    rememberSlugOwner(slug, null, now);
  }

  return null;
}

/** Build an absolute URL for an internal path (e.g. /site-media/...), using the
 *  site's canonical host (prod) or the request host (dev). */
export function absoluteUrl(
  publicSite: PublicSite,
  pathname: string,
  requestHost?: string | null,
): string {
  const host = publicSite.primaryHost || normalizeHost(requestHost);
  if (!host) return pathname;
  const proto = LOCAL_HOSTS.has(host) ? "http" : "https";
  const p = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${proto}://${host}${p}`;
}

/**
 * Public-facing URL for a CONTENT path (page path '/about', '/blog/x'). On a
 * mapped primary host the site is served at the domain root, so URLs are clean
 * (`https://host/about`). In dev (no primary host) it falls back to the
 * `/site/<slug>` mount on the request host.
 */
export function siteUrl(
  publicSite: PublicSite,
  cleanPath: string,
  requestHost?: string | null,
): string {
  const clean = cleanPath === "/" ? "/" : `/${cleanPath.replace(/^\/+/, "")}`;
  if (publicSite.primaryHost) {
    return `https://${publicSite.primaryHost}${clean === "/" ? "/" : clean}`;
  }
  const host = normalizeHost(requestHost) || "localhost";
  const proto = LOCAL_HOSTS.has(host) ? "http" : "https";
  const base = `/site/${publicSite.site.slug}`;
  return `${proto}://${host}${base}${clean === "/" ? "" : clean}`;
}

/**
 * resolvePublicSite for robots.txt / sitemap.xml: a host mapped in
 * CMS_SITE_HOSTS but not (yet) verified under the site's Domains still
 * resolves to its site, with that host as the public origin, exactly as the
 * middleware already serves its pages. Without this the crawler files told
 * every crawler (Google, Meta's URL checks) to stay off a live site.
 */
export function resolvePublicSiteForCrawlers(opts: { host?: string | null; siteParam?: string | null }): PublicSite | null {
  const direct = resolvePublicSite(opts);
  if (direct) return direct;
  const slug = envSiteSlugForHost(opts.host);
  if (!slug) return null;
  const viaSlug = resolvePublicSite({ siteParam: slug });
  if (!viaSlug) return null;
  return { ...viaSlug, primaryHost: viaSlug.site.primaryHost ?? normalizeHost(opts.host) ?? null };
}
