import type { Metadata } from "next";

import { resolvePublicSite } from "@/lib/cms/resolveHost";
import { siteRequestHost } from "@/lib/cms/requestHost";
import { siteIconLink } from "@/lib/cms/siteIcon";
import { buildSiteGlobalJsonLd, serializeJsonLd } from "@/lib/cms/siteSchema";

export const dynamic = "force-dynamic";

/**
 * Every page of a business's website carries that business's favicon, never
 * the platform's (lib/cms/siteIcon.ts). It replaces the root layout's icon
 * because a segment's `icons` overrides its parent's.
 */
export async function generateMetadata(props: { params: Promise<{ siteSlug: string }> }): Promise<Metadata> {
  const params = await props.params;
  const resolved = resolvePublicSite({ host: siteRequestHost(), siteParam: params.siteSlug });
  if (!resolved) return { icons: null };
  const href = siteIconLink(resolved);
  return { icons: { icon: href } };
}

export default async function SiteLayout(props: {
  params: Promise<{ siteSlug: string }>;
  children: React.ReactNode;
}) {
  const params = await props.params;
  const resolved = resolvePublicSite({ host: siteRequestHost(), siteParam: params.siteSlug });
  const schema = resolved ? buildSiteGlobalJsonLd(resolved.site.slug) : null;

  return (
    <>
      {schema && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }}
        />
      )}
      {props.children}
    </>
  );
}
