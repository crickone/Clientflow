
import { resolvePublicSiteForCrawlers as resolvePublicSite, siteUrl } from "@/lib/cms/resolveHost";
import { listPublishedPagesForSitemap } from "@/lib/cms/pages";
import { listPublishedPosts } from "@/lib/cms/blog";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { runWithTenant } from "@/lib/db/tenant";
import { getStoreSettings, storeFlagOn } from "@/lib/vouchers/store";

export const dynamic = "force-dynamic";

/**
 * Per-host sitemap. Resolves the site from the request Host (production) or the
 * ?site=<slug> dev fallback, and lists its published pages + blog posts using
 * the site's canonical (primary) host for <loc>.
 */
export async function GET(req: Request) {
  const host = siteRequestHost();
  const url = new URL(req.url);
  const resolved = resolvePublicSite({
    host,
    siteParam: url.searchParams.get("site"),
  });
  if (!resolved) {
    return new Response("Site not found", { status: 404 });
  }

  const pages = listPublishedPagesForSitemap(resolved.db, resolved.site.id);
  const posts = listPublishedPosts(resolved.db, resolved.site.id);

  const urls: { loc: string; lastmod?: string }[] = [];
  for (const p of pages) {
    if (!p.showInSitemap) continue;
    urls.push({
      loc: siteUrl(resolved, p.path, host),
      lastmod: new Date(p.updatedAt).toISOString(),
    });
  }
  for (const post of posts) {
    urls.push({
      loc: siteUrl(resolved, `/blog/${post.slug}`, host),
      lastmod: new Date(post.updatedAt).toISOString(),
    });
  }

  // Include the built-in online voucher store when enabled (it is a static route,
  // not a CMS page row, unless the site already publishes its own /vouchers page).
  const hasCmsVouchersPage = pages.some((p) => p.path === "/vouchers");
  if (!hasCmsVouchersPage && storeFlagOn(resolved.tenantId)) {
    const enabled = runWithTenant(resolved.tenantId, () => getStoreSettings().enabled);
    if (enabled) {
      urls.push({ loc: siteUrl(resolved, "/vouchers", host) });
    }
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls
      .map(
        (u) =>
          `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`,
      )
      .join("\n") +
    `\n</urlset>\n`;

  return new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
