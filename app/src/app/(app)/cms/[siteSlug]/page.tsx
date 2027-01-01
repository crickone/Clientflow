import { notFound, redirect } from "next/navigation";

import { requireAdminPage } from "@/lib/auth";
import { getSiteBySlug } from "@/lib/cms/sites";

export const dynamic = "force-dynamic";

/**
 * Site root redirects directly into the Visual Studio editor. All other site
 * tools (Pages & SEO, Blog, Media, Domains & tracking) live in the shared
 * `cms/[siteSlug]/layout.tsx` tab bar and Studio's `Manage site` panel.
 */
export default async function SiteDashboard(props: {
  params: Promise<{ siteSlug: string }>;
}) {
  const params = await props.params;
  await requireAdminPage();
  const site = await getSiteBySlug(params.siteSlug);
  if (!site) notFound();
  redirect(`/cms/${site.slug}/studio`);
}
