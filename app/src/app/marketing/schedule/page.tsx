import { and, asc, eq, sql } from "drizzle-orm";

import { PageHeader } from "@/components/layout/PageHeader";
import { MarketingPlanTabs } from "@/components/marketing/MarketingPlanTabs";
import { ScheduleBoard } from "@/components/marketing/ScheduleBoard";
import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { isGoogleProfileConnected } from "@/lib/google/business";
import { listCarousels } from "@/lib/image/carousels";
import { listScheduledEmailCampaigns } from "@/lib/marketing/schedule";
import { isMetaConnected } from "@/lib/social/publisher";
import { listScheduledPosts, postableRenders } from "@/lib/social/schedule";

export const dynamic = "force-dynamic";

/**
 * Everything booked for a time, in one place: scheduled social posts (Facebook,
 * Instagram, Google Business Profile), scheduled email blasts, scheduled
 * website blog posts, scheduled WhatsApp broadcasts, and the nurture queue.
 */
export default async function SchedulePage() {
  await requireAdminPage();
  const tenantId = getCurrentMembership()!.tenant.id;

  const posts = listScheduledPosts({ includeDone: true })
    .filter((p, i, all) => p.status === "scheduled" || p.status === "posting" || i >= all.length - 10)
    .map((p) => ({
      id: p.id,
      designId: p.carouselSetId,
      designName: p.designName,
      channels: p.channels,
      scheduledFor: p.scheduledFor,
      status: p.status,
      note: p.error,
      slideCount: p.slideCount,
    }));

  const emails = listScheduledEmailCampaigns().map((c) => ({
    id: c.id,
    name: c.name,
    subject: c.subject,
    scheduledAt: c.scheduledAt,
  }));

  const siteSlugById = new Map(
    db.select({ id: schema.sites.id, slug: schema.sites.slug }).from(schema.sites).all().map((s) => [s.id, s.slug]),
  );
  const blogs = db
    .select({
      id: schema.blogPosts.id,
      siteId: schema.blogPosts.siteId,
      title: schema.blogPosts.title,
      scheduledFor: schema.blogPosts.scheduledFor,
    })
    .from(schema.blogPosts)
    .where(eq(schema.blogPosts.publishState, "scheduled"))
    .orderBy(asc(schema.blogPosts.scheduledFor))
    .all()
    .map((b) => ({
      id: b.id,
      title: b.title,
      href:
        b.siteId != null && siteSlugById.has(b.siteId)
          ? `/cms/${siteSlugById.get(b.siteId)}/blog/${b.id}`
          : `/content-studio/blogs/${b.id}`,
      scheduledFor: b.scheduledFor ? b.scheduledFor.getTime() : null,
    }));

  const whatsapp = db
    .select({
      id: schema.whatsappBroadcasts.id,
      name: schema.whatsappBroadcasts.name,
      sendAt: schema.whatsappBroadcasts.sendAt,
    })
    .from(schema.whatsappBroadcasts)
    .where(eq(schema.whatsappBroadcasts.status, "scheduled"))
    .orderBy(asc(schema.whatsappBroadcasts.sendAt))
    .all()
    .map((w) => ({
      id: w.id,
      name: w.name,
      sendAt: w.sendAt ?? null,
    }));

  const designs = listCarousels()
    .filter((c) => c.generationStatus == null && c.slideCount > 0 && postableRenders(c.id).filenames.length > 0)
    .map((c) => ({ id: c.id, name: c.name }));

  const nurtureQueued =
    db
      .select({ n: sql<number>`count(*)` })
      .from(schema.automationQueue)
      .where(and(eq(schema.automationQueue.status, "queued"), eq(schema.automationQueue.kind, "message")))
      .get()?.n ?? 0;

  return (
    <div className="workspace-tabs-wrap">
      <MarketingPlanTabs />
      <div className="app-page">
        <PageHeader
          eyebrow="Marketing"
          title="Publishing schedule"
          subtitle="Social posts, email blasts, website blog posts, and WhatsApp broadcasts booked for a time."
        />
        <ScheduleBoard
          posts={posts}
          emails={emails}
          blogs={blogs}
          whatsapp={whatsapp}
          designs={designs}
          postingConnected={isMetaConnected(tenantId)}
          googleConnected={isGoogleProfileConnected(tenantId)}
          nurtureQueued={nurtureQueued}
        />
      </div>
    </div>
  );
}
