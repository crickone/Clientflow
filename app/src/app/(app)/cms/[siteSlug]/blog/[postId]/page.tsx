import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/PageHeader";
import { BlogPostEditor } from "@/components/cms/BlogPostEditor";
import { requireAdminPage } from "@/lib/auth";
import { findCampaignForExternalAsset } from "@/lib/campaigns/store";
import { getSiteBySlug } from "@/lib/cms/sites";
import { getSiteBlogPost } from "@/lib/cms/blog";

export const dynamic = "force-dynamic";

export default async function EditPostPage(
  props: {
    params: Promise<{ siteSlug: string; postId: string }>;
  }
) {
  const params = await props.params;
  await requireAdminPage();
  const site = await getSiteBySlug(params.siteSlug);
  if (!site) notFound();
  const post = getSiteBlogPost(site.id, Number(params.postId));
  if (!post) notFound();

  const siteBaseUrl = site.primaryHost
    ? `https://${site.primaryHost}`
    : `/site/${site.slug}`;
  const linkedKit = findCampaignForExternalAsset("blog_post", post.id);

  return (
    <div className="app-page">
      <PageHeader
        back={
          linkedKit
            ? { href: `/marketing/campaigns/${linkedKit.id}`, label: linkedKit.name }
            : { href: `/cms/${site.slug}/blog`, label: "Blog" }
        }
        eyebrow={`Website · ${site.name} · Blog`}
        title={post.title || "Edit post"}
        actions={
          linkedKit ? (
            <Link
              href={`/cms/${site.slug}/blog`}
              style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}
            >
              All blog posts
            </Link>
          ) : undefined
        }
      />
      <BlogPostEditor
        siteSlug={site.slug}
        siteBaseUrl={siteBaseUrl}
        post={{
          id: post.id,
          title: post.title,
          slug: post.slug ?? "",
          excerpt: post.excerpt ?? "",
          content: post.content ?? "",
          seoTitle: post.seoTitle ?? "",
          seoDescription: post.seoDescription ?? "",
          coverImageUrl: post.coverImageUrl ?? null,
          coverAspect: post.coverAspect ?? null,
          coverPosition: post.coverPosition ?? null,
          status: post.status,
          publishState: post.publishState,
          scheduledFor: post.scheduledFor ? post.scheduledFor.toISOString() : null,
          error: post.error ?? null,
        }}
      />
    </div>
  );
}
