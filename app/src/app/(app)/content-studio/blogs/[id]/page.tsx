import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import Link from "next/link";
import { ExternalLink, Globe } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getBlogPost } from "@/lib/blog/posts";
import { findCampaignForExternalAsset } from "@/lib/campaigns/store";
import { attachBlogPostToSite } from "@/lib/cms/blog";
import { getSiteById, listSites } from "@/lib/cms/sites";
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
  const availableSites = isAdmin && !site ? await listSites() : [];
  const defaultSite = availableSites.find((s) => s.status === "live") ?? availableSites[0] ?? null;
  const linkedKit = findCampaignForExternalAsset("blog_post", post.id);

  async function sendToWebsiteAction(formData: FormData) {
    "use server";
    await requireAdminPage();
    const targetSiteId = Number(formData.get("siteId"));
    if (!Number.isInteger(targetSiteId) || targetSiteId <= 0) return;
    const targetSite = await getSiteById(targetSiteId);
    if (!targetSite) return;
    attachBlogPostToSite(id, targetSite.id);
    revalidatePath("/content-studio");
    revalidatePath(`/cms/${targetSite.slug}/blog`);
    redirect(`/cms/${targetSite.slug}/blog/${id}`);
  }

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
          ) : isAdmin && defaultSite ? (
            <form action={sendToWebsiteAction} style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {availableSites.length > 1 ? (
                <select
                  name="siteId"
                  defaultValue={defaultSite.id}
                  aria-label="Target website"
                  style={{
                    height: 36,
                    padding: "0 10px",
                    borderRadius: "var(--radius)",
                    border: "1px solid var(--hairline)",
                    background: "var(--bg)",
                    color: "var(--text-primary)",
                    fontSize: 13,
                  }}
                >
                  {availableSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input type="hidden" name="siteId" value={defaultSite.id} />
              )}
              <Button type="submit" variant="outline">
                <Globe size={14} />
                Publish to website
              </Button>
            </form>
          ) : undefined
        }
      />
      <BlogEditor initial={post} />
    </>
  );
}
