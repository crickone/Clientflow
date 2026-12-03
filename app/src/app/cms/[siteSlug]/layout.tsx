import type { ReactNode } from "react";

import { getSiteBySlug } from "@/lib/cms/sites";
import { CmsSiteNav } from "@/components/cms/CmsSiteNav";

export const dynamic = "force-dynamic";

export default async function CmsSiteLayout(props: {
  params: Promise<{ siteSlug: string }>;
  children: ReactNode;
}) {
  const { siteSlug } = await props.params;
  const site = await getSiteBySlug(siteSlug);

  return (
    <div className="workspace-tabs-wrap">
      {site && <CmsSiteNav siteSlug={site.slug} siteName={site.name} />}
      {props.children}
    </div>
  );
}
