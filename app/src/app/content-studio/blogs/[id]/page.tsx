import { notFound } from "next/navigation";
import Link from "next/link";
import { ExternalLink } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { getCurrentMembership } from "@/lib/auth";
import { getBlogPost } from "@/lib/blog/posts";
import { findCampaignForExternalAsset } from "@/lib/campaigns/store";
import { getSiteById } from "@/lib/cms/sites";
import { BlogEditor } from "@/components/content-studio/BlogEditor";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

function modeCopy(mode: "prompt" | "therapy" | "video", serviceTerm: string): string {
  if (mode === "therapy") return `${serviceTerm} focus`;
  return mode === "video" ? "From video transcript" : "Topic prompt";
}

export default async function BlogDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const vocab = getVocab(getVenueType());
  const id = Number(params.id);
  const post = getBlogPost(id);
  if (!post) notFound();
  const isAdmin = getCurrentMembership()?.role === "admin";
  const site = post.siteId != null ? await getSiteById(post.siteId) : null;
  const linkedKit = findCampaignForExternalAsset("blog_post", post.id);

  return (
    <>
      <PageHeader
        back={linkedKit ? { href: `/marketing/campaigns/${linkedKit.id}`, label: linkedKit.name } : undefined}
        eyebrow={`Blog #${post.id} · ${modeCopy(post.inputMode, vocab.service)}`}
        title={post.title}
        subtitle={`Target ${post.targetWords} words`}
        actions={
          isAdmin && site ? (
            <Link href={`/cms/${site.slug}/blog/${post.id}`}>
              <Button variant="outline">
                <ExternalLink size={14} />
                Open in Website Blog
              </Button>
            </Link>
          ) : undefined
        }
      />
      <BlogEditor initial={post} />
    </>
  );
}
