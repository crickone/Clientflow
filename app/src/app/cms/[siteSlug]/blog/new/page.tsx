import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/PageHeader";
import { NewPostForm } from "@/components/cms/NewPostForm";
import { requireAdminPage } from "@/lib/auth";
import { getSiteBySlug } from "@/lib/cms/sites";

export const dynamic = "force-dynamic";

export default async function NewPostPage(
  props: {
    params: Promise<{ siteSlug: string }>;
  }
) {
  const params = await props.params;
  await requireAdminPage();
  const site = await getSiteBySlug(params.siteSlug);
  if (!site) notFound();
  return (
    <div className="app-page">
      <PageHeader
        back={{ href: `/cms/${site.slug}/blog`, label: "Blog" }}
        eyebrow={`Website · ${site.name}`}
        title="New post"
        subtitle="Draft a post you can edit, optimise and publish."
      />
      <NewPostForm siteSlug={site.slug} />
    </div>
  );
}
