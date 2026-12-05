import { notFound } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  ExternalLink,
  Megaphone,
  MessageSquarePlus,
} from "lucide-react";

import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import {
  adProductFromTitle,
  buildVoucherStoreUrl,
  findApprovedLandingAsset,
  getCampaign,
  getCampaignLandingUrl,
  listAssets,
} from "@/lib/campaigns/store";
import type { CampaignAsset } from "@/lib/campaigns/store";
import { getCampaignBuildModel, campaignModelLabel } from "@/lib/campaigns/buildModel";
import { estimateCampaignTotalCents, formatCentsEur } from "@/lib/campaigns/costEstimate";
import { campaignUsesVoucherStore, getCampaignScoreboard } from "@/lib/campaigns/scoreboardData";
import { campaignPageViews } from "@/lib/campaigns/panelMetrics";
import { campaignLandingViewsAllTime } from "@/lib/dashboard/metrics/marketingQueries";
import { campaignAdSpend } from "@/lib/campaigns/metaSpend";
import { getBlogPost } from "@/lib/blog/posts";
import { isGenericBlogTitle, parseBlogDraft } from "@/lib/blog/blogModel";
import { getSiteById, listSites } from "@/lib/cms/sites";
import { renderMarkdown } from "@/lib/cms/markdown";
import { parseEmailBody, parseGooglePostBody, parseLandingBody, parseSocialBody } from "@/lib/campaigns/assetBody";
import { displayHost, parseMultiAdCopy, parseVideoScript } from "@/lib/campaigns/assetPreviewModel";
import { ctaWords, getAdCreative } from "@/lib/ads/creatives";
import { getGoogleBusinessConnection, isGoogleProfileConnected } from "@/lib/google/business";
import { getDesignSystem } from "@/lib/design/system";
import { getCarousel } from "@/lib/image/carousels";
import { renderFileUrl } from "@/lib/image/renderStore";
import { getCampaign as getEmailCampaign } from "@/lib/marketing/campaigns";
import { getEmailDesign } from "@/lib/marketing/emailDesignStore";
import { compileCampaignEmail } from "@/lib/marketing/emailRender";
import { lastScheduleError } from "@/lib/marketing/schedule";
import { listScheduledPosts } from "@/lib/social/schedule";
import { listAdCampaigns } from "@/lib/ads/service";
import {
  dublinDateIso,
  dublinTimeHm,
  formatDublinShort,
  type CampaignCalendarItem,
} from "@/lib/campaigns/calendarModel";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getChromeLogoSrc } from "@/lib/branding";
import { pipelineForCampaign } from "@/lib/pipeline/pipelineRepo";
import { formatDate } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { CopyAssetButton } from "@/components/campaigns/CopyAssetButton";
import { LaunchCampaignButton } from "@/components/campaigns/LaunchCampaignButton";
import { CompleteCampaignButton } from "@/components/campaigns/CompleteCampaignButton";
import {
  type CampaignAssetPreviewItem,
  type ProductSuggestion,
  type SocialSlidePreview,
  type StaticAdVersionPreview,
} from "@/components/campaigns/CampaignAssetList";
import { CampaignAssetsWorkspace } from "@/components/campaigns/CampaignAssetsWorkspace";
import { setCampaignAdSpendAction } from "../actions";
import { OfferPanel } from "@/components/campaigns/OfferPanel";
import { PriceVisibility } from "@/components/campaigns/PriceVisibility";
import { DeleteCampaignButton } from "@/components/campaigns/DeleteCampaignButton";
import { listCampaignOrders, listOffersForCampaign, offerTotals } from "@/lib/offers/store";
import { getOfferAccessKey } from "@/lib/offers/access";
import { getStripeConnection } from "@/lib/stripe/connection";
import { db } from "@/lib/db";
import { therapies } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const EXTERNAL_HOME_LABEL: Record<NonNullable<CampaignAsset["externalKind"]>, string> = {
  blog_post: "Edit blog post",
  carousel_set: "Open in Content Studio",
  email_campaign: "Edit & send email",
  ad_creative: "Edit static ads in Content Studio",
};

async function externalHref(asset: CampaignAsset): Promise<string | null> {
  if (asset.externalId == null || asset.externalKind == null) return null;
  switch (asset.externalKind) {
    case "blog_post": {
      const post = getBlogPost(asset.externalId);
      if (!post || post.siteId == null) return null;
      const site = await getSiteById(post.siteId);
      if (!site) return null;
      return `/cms/${site.slug}/blog/${post.id}`;
    }
    case "carousel_set":
      return `/content-studio/images/${asset.externalId}`;
    case "email_campaign":
      return `/campaigns/${asset.externalId}`;
    case "ad_creative":
      return `/content-studio/ads/${asset.externalId}`;
    default:
      return null;
  }
}

export default async function CampaignDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  await requireAdminPage();
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();

  const campaign = getCampaign(id);
  if (!campaign) notFound();

  const assets = listAssets(id);
  const hrefs = await Promise.all(assets.map((a) => externalHref(a)));
  const approvedCount = assets.filter((a) => a.status === "approved").length;

  // Cost estimate (Campaign Engine Slice 4, Task 4) — an informational recap,
  // not a live figure: by the time a campaign reaches this hub its assets are
  // already built, so this just answers "what did/would this kit roughly
  // cost", priced off the SAME tenant build-model + pure estimator
  // plan_campaign's own estimate uses (tools.campaign.ts). Degrades to
  // €0.00 for a 0-asset campaign (estimateCampaignBuildCents sums an empty
  // array to 0) — never crashes; the render below omits the stat entirely in
  // that case rather than show a meaningless €0.00.
  const buildModel = await getCampaignBuildModel();
  const modelLabel = campaignModelLabel(buildModel);
  const estimateCents = estimateCampaignTotalCents(assets, buildModel);

  // Scoreboard (Campaign Engine Slice 5, Task 4) — CFA/CAC/ROAS for this
  // campaign's OWN attributed leads/converts, against the ad spend recorded
  // below. Passes estimateCents straight in as the scoreboard's aiBuildCents
  // rather than letting getCampaignScoreboard recompute it, so the "AI build
  // cost" figure shown in the scoreboard can never disagree with the "Est.
  // build cost" line above — same model, same estimate, one call.
  const [scoreboard, spend] = await Promise.all([getCampaignScoreboard(campaign, estimateCents), campaignAdSpend(campaign)]);
  // Gated on converts, not on roas/cfaCovered directly: gatherCampaignRevenue
  // reports upfrontCashCents=0 when there are no converts yet, so if
  // ad spend is already set the plain roas/cfaCovered math below would render
  // a misleading "short of covering" message for a campaign that simply hasn't had
  // time to convert anyone — the empty state (below, in the render) replaces
  // that with a neutral "no conversions yet" instead.
  const hasConverts = scoreboard.converts > 0;
  const heroColor =
    scoreboard.roas === null ? "var(--text-secondary)" : scoreboard.cfaCovered ? "#4ade80" : "#f87171"; // same green/red inks as Badge's tone palette
  const heroText =
    scoreboard.roas === null
      ? "Add ad spend to see if this campaign paid for itself."
      : scoreboard.cfaCovered
        ? `Self-funded — front-end sales covered the ${formatCentsEur(scoreboard.adSpendCents)} ad spend (${scoreboard.roas.toFixed(1)}×)`
        : `${formatCentsEur(scoreboard.adSpendCents - scoreboard.upfrontCashCents)} short of covering the ${formatCentsEur(scoreboard.adSpendCents)} ad spend`;

  // Landing page (Slice 2 Task 4): reuses the SAME gate the public
  // `/site/<slug>/c/<campaignSlug>` route checks (findApprovedLandingAsset —
  // an approved landing_page asset AND campaign.status ready/active) so this
  // block only ever offers a link that actually resolves. landingUrl is null
  // when the tenant has no CMS site yet (getCampaignLandingUrl, via the
  // shared buildCampaignLandingUrl — the SAME helper launch.ts's summary
  // line uses, so the two can't disagree) — signupCount is computed
  // unconditionally (cheap, and well-defined regardless of the gate) but
  // only ever displayed alongside the gated block below.
  const landingAsset = findApprovedLandingAsset(campaign.status, assets);
  const landingUrl = landingAsset ? await getCampaignLandingUrl(campaign.slug) : null;
  const tenantId = getCurrentMembership()!.tenant.id;
  const sites = await listSites();
  const repSite = sites.find((s) => s.status === "live") ?? sites[0] ?? null;
  const usesVoucherStore = campaignUsesVoucherStore(campaign.id);
  const voucherStoreUrl = usesVoucherStore ? buildVoucherStoreUrl(sites) : null;
  const hasAnyLandingBody = assets.some((a) => a.kind === "landing_page" && a.body.trim().length > 0);
  const landingPreviewUrl = repSite && hasAnyLandingBody ? `/site/${repSite.slug}/c/${campaign.slug}?preview=1` : null;
  const headerLiveUrl = usesVoucherStore
    ? voucherStoreUrl || landingUrl || landingPreviewUrl
    : campaign.status === "active" && landingUrl
      ? landingUrl
      : landingPreviewUrl || landingUrl;

  const profile = getBusinessProfile();
  const logoUrl = getChromeLogoSrc();
  const brandContext = {
    businessName: profile.businessName || "Your Business",
    instagramHandle: null as string | null,
    logoUrl,
  };

  const socialDataByAssetId = new Map<number, { caption: string; slides: SocialSlidePreview[] }>();
  for (const asset of assets) {
    if (asset.kind !== "social" || asset.status === "pending") continue;
    const parsed = parseSocialBody(asset.body);
    const carousel = asset.externalKind === "carousel_set" && asset.externalId != null ? getCarousel(asset.externalId) : null;
    const slides: SocialSlidePreview[] = [];
    if (carousel && carousel.slides.length > 0) {
      const firstSlot = carousel.slides[0]!.slotKey;
      const slotSlides = carousel.slides.filter((s) => s.slotKey === firstSlot);
      slotSlides.forEach((s, idx) => {
        const file = s.renderFilename || s.snapshotFilename;
        const imageUrl = file ? renderFileUrl(file) : null;
        const fallbackSlide = parsed?.slides[idx];
        slides.push({
          index: idx,
          imageUrl,
          heading: s.headingText?.trim() || fallbackSlide?.heading || "",
          body: s.bodyText?.trim() || fallbackSlide?.body || "",
        });
      });
      const caption = slotSlides[0]?.caption?.trim() || parsed?.caption || "";
      socialDataByAssetId.set(asset.id, { caption, slides });
    } else if (parsed) {
      parsed.slides.forEach((s, idx) => {
        slides.push({ index: idx, imageUrl: null, heading: s.heading, body: s.body });
      });
      socialDataByAssetId.set(asset.id, { caption: parsed.caption, slides });
    }
  }

  const allScheduledSocial = listScheduledPosts({ includeDone: true }).filter((p) => p.status !== "cancelled");
  const socialScheduleByCarouselId = new Map<number, typeof allScheduledSocial>();
  for (const sp of allScheduledSocial) {
    const arr = socialScheduleByCarouselId.get(sp.carouselSetId) ?? [];
    arr.push(sp);
    socialScheduleByCarouselId.set(sp.carouselSetId, arr);
  }
  const matchedScheduledPostIds = new Set<number>();
  const calendarItems: CampaignCalendarItem[] = [];

  const assetItems: CampaignAssetPreviewItem[] = await Promise.all(
    assets.map(async (asset, i): Promise<CampaignAssetPreviewItem> => {
      const editHref = hrefs[i];
      const editLabel = asset.externalKind ? EXTERNAL_HOME_LABEL[asset.externalKind] : null;
      const base: CampaignAssetPreviewItem = {
        id: asset.id,
        kind: asset.kind,
        title: asset.title,
        status: asset.status,
        rawBody: asset.body,
        editHref,
        editLabel,
      };
      if (asset.status === "pending" || !asset.body.trim()) return base;

      if (asset.kind === "landing_page") {
        return {
          ...base,
          landing: {
            sitePreviewUrl: landingPreviewUrl,
            publicUrl: landingUrl,
            parsed: parseLandingBody(asset.body),
          },
        };
      }

      if (asset.kind === "blog") {
        const post = asset.externalKind === "blog_post" && asset.externalId != null ? getBlogPost(asset.externalId) : null;
        const postSite = post?.siteId != null ? await getSiteById(post.siteId) : repSite;
        const sitePreviewUrl = post && postSite && post.slug ? `/site/${postSite.slug}/blog/${post.slug}?preview=1` : null;
        const publicUrl =
          post && postSite && post.slug
            ? postSite.primaryHost
              ? `https://${postSite.primaryHost}/blog/${post.slug}`
              : `/site/${postSite.slug}/blog/${post.slug}`
            : null;
        const markdown = post?.content?.trim() || asset.body;
        const parsed = parseBlogDraft(markdown, post?.title || asset.title);
        const displayTitle = post && !isGenericBlogTitle(post.title) ? post.title : parsed.title;
        const displayTagline = post?.excerpt?.trim() || parsed.excerpt || "";
        const articleMd = [
          `# ${displayTitle}`,
          displayTagline ? `*${displayTagline}*` : "",
          parsed.body || markdown,
        ]
          .filter(Boolean)
          .join("\n\n");
        const resolvedTitle = isGenericBlogTitle(base.title) ? displayTitle : base.title;
        const blogWhenMs =
          post?.publishState === "published"
            ? (post.publishedAt?.getTime() ?? null)
            : post?.publishState === "scheduled"
              ? (post.scheduledFor?.getTime() ?? null)
              : null;
        const blogStatus: CampaignCalendarItem["status"] =
          post?.publishState === "published"
            ? "live"
            : post?.publishState === "scheduled" && blogWhenMs != null
              ? "scheduled"
              : "unscheduled";
        calendarItems.push({
          key: `asset-${asset.id}`,
          assetId: asset.id,
          kind: "blog",
          title: resolvedTitle,
          subtitle: "Blog post",
          status: blogStatus,
          whenMs: blogWhenMs,
          dateIso: blogWhenMs != null ? dublinDateIso(blogWhenMs) : null,
          timeLabel: blogWhenMs != null ? dublinTimeHm(blogWhenMs) : null,
          channels: [],
          error: null,
          schedulable: Boolean(post && post.siteId != null && post.publishState !== "published"),
          scheduledPostId: null,
          externalId: post?.id ?? null,
          siteId: post?.siteId ?? null,
          preview: {
            bodyText: displayTagline || parsed.body.slice(0, 320),
            editHref,
            editLabel,
            publicUrl,
          },
        });
        return {
          ...base,
          title: resolvedTitle,
          scheduleBadge:
            blogStatus === "scheduled" && blogWhenMs != null
              ? { label: formatDublinShort(blogWhenMs), tone: "info" }
              : blogStatus === "live" && blogWhenMs != null
                ? { label: `Live ${dublinDateIso(blogWhenMs)}`, tone: "success" }
                : null,
          blog: {
            sitePreviewUrl,
            publicUrl,
            publishState: post?.publishState ?? null,
            articleHtml: renderMarkdown(articleMd),
            postTitle: displayTitle,
          },
        };
      }

      if (asset.kind === "social") {
        const social = socialDataByAssetId.get(asset.id) ?? { caption: "", slides: [] };
        const bookings = asset.externalKind === "carousel_set" && asset.externalId != null
          ? (socialScheduleByCarouselId.get(asset.externalId) ?? [])
          : [];
        const slideImages = social.slides
          .map((s) => s.imageUrl)
          .filter((u): u is string => Boolean(u));
        if (bookings.length > 0) {
          for (const b of bookings) {
            matchedScheduledPostIds.add(b.id);
            const whenMs = b.status === "posted" ? (b.postedAt ?? b.scheduledFor) : b.scheduledFor;
            const status: CampaignCalendarItem["status"] =
              b.status === "posted"
                ? "live"
                : b.status === "failed"
                  ? "failed"
                  : "scheduled";
            calendarItems.push({
              key: `social-${asset.id}-${b.id}`,
              assetId: asset.id,
              kind: "social",
              title: asset.title,
              subtitle: `Social · ${b.channels.join(", ")}`,
              status,
              whenMs,
              dateIso: dublinDateIso(whenMs),
              timeLabel: dublinTimeHm(whenMs),
              channels: b.channels,
              error: b.error,
              schedulable: b.status === "scheduled",
              scheduledPostId: b.id,
              externalId: asset.externalId,
              siteId: null,
              preview: {
                bodyText: social.caption.slice(0, 420),
                slideImages,
                editHref,
                editLabel,
              },
            });
          }
        } else {
          calendarItems.push({
            key: `asset-${asset.id}`,
            assetId: asset.id,
            kind: "social",
            title: asset.title,
            subtitle: "Social post",
            status: "unscheduled",
            whenMs: null,
            dateIso: null,
            timeLabel: null,
            channels: ["facebook", "instagram"],
            error: null,
            schedulable: Boolean(asset.externalKind === "carousel_set" && asset.externalId != null),
            scheduledPostId: null,
            externalId: asset.externalId,
            siteId: null,
            preview: {
              bodyText: social.caption.slice(0, 420),
              slideImages,
              editHref,
              editLabel,
            },
          });
        }
        const primaryBooking = bookings.find((b) => b.status === "scheduled") ?? bookings[bookings.length - 1] ?? null;
        return {
          ...base,
          scheduleBadge: primaryBooking
            ? primaryBooking.status === "posted"
              ? { label: `Posted ${formatDublinShort(primaryBooking.postedAt ?? primaryBooking.scheduledFor)}`, tone: "success" }
              : primaryBooking.status === "failed"
                ? { label: "Post failed", tone: "danger" }
                : { label: formatDublinShort(primaryBooking.scheduledFor), tone: "info" }
            : null,
          social,
        };
      }

      if (asset.kind === "google_post") {
        const parsed = parseGooglePostBody(asset.body);
        const ctaUrl = landingUrl && /^https:\/\//i.test(landingUrl) ? landingUrl : profile.website || null;
        const pubMs = parsed?.publishedAt ? Date.parse(parsed.publishedAt) : NaN;
        if (parsed && Number.isFinite(pubMs)) {
          calendarItems.push({
            key: `asset-${asset.id}`,
            assetId: asset.id,
            kind: "google_post",
            title: parsed.title || asset.title,
            subtitle: "Google Business Profile",
            status: "live",
            whenMs: pubMs,
            dateIso: dublinDateIso(pubMs),
            timeLabel: dublinTimeHm(pubMs),
            channels: ["google"],
            error: null,
            schedulable: false,
            scheduledPostId: null,
            externalId: null,
            siteId: null,
            preview: {
              bodyText: parsed.summary.slice(0, 420),
              slideImages: parsed.imageUrl ? [parsed.imageUrl] : undefined,
              editHref,
              editLabel,
              publicUrl: parsed.publishedUrl,
            },
          });
        }
        return {
          ...base,
          scheduleBadge: Number.isFinite(pubMs) ? { label: `Posted ${formatDublinShort(pubMs)}`, tone: "success" } : null,
          googlePost: parsed
            ? {
                topicType: parsed.topicType,
                title: parsed.title,
                summary: parsed.summary,
                ctaType: parsed.ctaType,
                imageUrl: parsed.imageUrl,
                terms: parsed.terms,
                startsOn: campaign.startsOn,
                endsOn: campaign.endsOn,
                ctaUrl,
                publishedUrl: parsed.publishedUrl,
                publishedAt: parsed.publishedAt,
              }
            : null,
        };
      }

      if (asset.kind === "email") {
        const linkedEmail = asset.externalKind === "email_campaign" && asset.externalId != null ? getEmailCampaign(asset.externalId) : null;
        const parsed = parseEmailBody(asset.body);
        const subject = linkedEmail?.subject?.trim() || parsed?.subject || asset.title;
        const plainText = linkedEmail?.bodyHtml?.trim() || parsed?.content || asset.body;
        const fromName = linkedEmail?.fromName?.trim() || brandContext.businessName;
        const fromEmail = linkedEmail?.fromEmail?.trim() || profile.email || "";
        const savedDesign = linkedEmail ? getEmailDesign(linkedEmail.id) : null;
        const compiled = compileCampaignEmail({
          tenantId,
          baseUrl: null,
          subject,
          preheader: linkedEmail?.preheader ?? null,
          plainBody: plainText,
          design: savedDesign,
          unsubscribeUrl: "#unsubscribe",
        });
        const renderedHtml = compiled.html;
        const emailErr = linkedEmail ? lastScheduleError(linkedEmail) : null;
        const emailWhenMs =
          linkedEmail?.status === "sent"
            ? (linkedEmail.sentAt ?? linkedEmail.scheduledAt)
            : linkedEmail?.status === "scheduled"
              ? linkedEmail.scheduledAt
              : null;
        const emailStatus: CampaignCalendarItem["status"] =
          linkedEmail?.status === "sent"
            ? "live"
            : linkedEmail?.status === "scheduled" && emailWhenMs != null
              ? "scheduled"
              : emailErr
                ? "failed"
                : "unscheduled";
        calendarItems.push({
          key: `asset-${asset.id}`,
          assetId: asset.id,
          kind: "email",
          title: asset.title,
          subtitle: "Email broadcast",
          status: emailStatus,
          whenMs: emailWhenMs,
          dateIso: emailWhenMs != null ? dublinDateIso(emailWhenMs) : null,
          timeLabel: emailWhenMs != null ? dublinTimeHm(emailWhenMs) : null,
          channels: [],
          error: emailErr,
          schedulable: Boolean(linkedEmail && (linkedEmail.status === "draft" || linkedEmail.status === "scheduled")),
          scheduledPostId: null,
          externalId: linkedEmail?.id ?? null,
          siteId: null,
          preview: {
            subject,
            bodyText: plainText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 420),
            editHref,
            editLabel,
          },
        });
        return {
          ...base,
          scheduleBadge:
            emailStatus === "scheduled" && emailWhenMs != null
              ? { label: formatDublinShort(emailWhenMs), tone: "info" }
              : emailStatus === "live" && emailWhenMs != null
                ? { label: `Sent ${formatDublinShort(emailWhenMs)}`, tone: "success" }
                : emailStatus === "failed"
                  ? { label: "Send paused", tone: "danger" }
                  : null,
          email: {
            fromName,
            fromEmail,
            subject,
            plainText,
            renderedHtml,
            emailStatus: linkedEmail?.status ?? null,
            isDesigned: compiled.isDesigned,
            canDesign: Boolean(linkedEmail && (linkedEmail.status === "draft" || linkedEmail.status === "scheduled")),
          },
        };
      }

      if (asset.kind === "ad_copy") {
        const creative = asset.externalKind === "ad_creative" && asset.externalId != null ? getAdCreative(asset.externalId) : null;
        const product = adProductFromTitle(asset.title);
        const versions: StaticAdVersionPreview[] = (creative?.versions ?? []).map((v) => {
          const feedFile = v.images["4:5"]?.renderFilename ?? null;
          const squareFile = v.images["1:1"]?.renderFilename ?? null;
          const tallFile = v.images["9:16"]?.renderFilename ?? null;
          return {
            designId: v.designId,
            variant: v.variant,
            angle: v.copy?.angle ?? "",
            hook: v.copy?.hook ?? "",
            support: v.copy?.support ?? "",
            primaryText: v.copy?.primaryText ?? "",
            headline: v.copy?.headline ?? product ?? campaign.name,
            description: v.copy?.description ?? "",
            ctaLabel: v.copy ? ctaWords(v.copy.cta) : "Learn more",
            images: {
              "4:5": feedFile ? renderFileUrl(feedFile) : null,
              "1:1": squareFile ? renderFileUrl(squareFile) : null,
              "9:16": tallFile ? renderFileUrl(tallFile) : null,
            },
          };
        });
        return {
          ...base,
          ad: {
            product,
            parsedVersions: parseMultiAdCopy(asset.body, product || campaign.name),
            linkHost: displayHost(landingUrl || (repSite?.primaryHost ? `https://${repSite.primaryHost}` : null)),
            creative: creative
              ? {
                  id: creative.id,
                  status: creative.status,
                  stage: creative.stage,
                  error: creative.error,
                  versions,
                }
              : null,
          },
        };
      }

      if (asset.kind === "video_script") {
        return {
          ...base,
          script: {
            scenes: parseVideoScript(asset.body),
          },
        };
      }

      return base;
    }),
  );

  // Include any extra scheduled social posts tagged with this campaignId that
  // were not already attached to a kit asset row.
  for (const sp of allScheduledSocial) {
    if (sp.campaignId !== campaign.id || matchedScheduledPostIds.has(sp.id)) continue;
    const whenMs = sp.status === "posted" ? (sp.postedAt ?? sp.scheduledFor) : sp.scheduledFor;
    const extraCarousel = getCarousel(sp.carouselSetId);
    const extraSlides = extraCarousel?.slides ?? [];
    const firstSlot = extraSlides[0]?.slotKey;
    const slotSlides = firstSlot ? extraSlides.filter((s) => s.slotKey === firstSlot) : extraSlides;
    const extraImages = slotSlides
      .map((s) => s.renderFilename || s.snapshotFilename)
      .filter((f): f is string => Boolean(f))
      .map((f) => renderFileUrl(f));
    const extraCaption = slotSlides[0]?.caption?.trim() || "";
    calendarItems.push({
      key: `social-extra-${sp.id}`,
      assetId: null,
      kind: "social",
      title: sp.designName,
      subtitle: `Social · ${sp.channels.join(", ")}`,
      status: sp.status === "posted" ? "live" : sp.status === "failed" ? "failed" : "scheduled",
      whenMs,
      dateIso: dublinDateIso(whenMs),
      timeLabel: dublinTimeHm(whenMs),
      channels: sp.channels,
      error: sp.error,
      schedulable: sp.status === "scheduled",
      scheduledPostId: sp.id,
      externalId: sp.carouselSetId,
      siteId: null,
      preview: {
        bodyText: extraCaption || `${sp.slideCount} slide${sp.slideCount === 1 ? "" : "s"} scheduled for ${sp.channels.join(", ")}.`,
        slideImages: extraImages,
        editHref: `/content-studio/images/${sp.carouselSetId}`,
        editLabel: "Open in Content Studio",
      },
    });
  }

  // Include linked Meta ad campaign start/end milestones on the calendar.
  const linkedAds = listAdCampaigns().filter((a) => a.marketingCampaignId === campaign.id && a.status !== "archived");
  for (const adCamp of linkedAds) {
    const startMs =
      adCamp.spec.adSets
        .map((s) => (s.startAt ? Date.parse(s.startAt) : NaN))
        .filter(Number.isFinite)
        .sort((a, b) => a - b)[0] ??
      adCamp.launchedAt ??
      null;
    const endMs =
      adCamp.spec.adSets
        .map((s) => (s.endAt ? Date.parse(s.endAt) : NaN))
        .filter(Number.isFinite)
        .sort((a, b) => b - a)[0] ?? null;
    const dailyEur =
      adCamp.spec.campaignBudget && adCamp.spec.campaignBudget > 0
        ? adCamp.spec.campaignBudget
        : adCamp.spec.adSets.reduce((sum, s) => sum + (s.dailyBudget || 0), 0);
    const totalAds = adCamp.spec.adSets.reduce((sum, s) => sum + s.ads.length, 0);
    const adSetNames = adCamp.spec.adSets.map((s) => s.name).join(", ");
    const adDetailText = [
      `Objective: ${adCamp.objective} (${adCamp.status})`,
      dailyEur > 0 ? `Daily budget: €${dailyEur}/day` : null,
      `Ad sets (${adCamp.spec.adSets.length}): ${adSetNames}`,
      `Ads: ${totalAds} creative${totalAds === 1 ? "" : "s"}`,
    ]
      .filter(Boolean)
      .join("\n");
    if (startMs != null) {
      calendarItems.push({
        key: `ads-start-${adCamp.id}`,
        assetId: null,
        kind: "ads",
        title: `Ads start: ${adCamp.name}`,
        subtitle: `Meta ads · ${adCamp.objective}`,
        status: adCamp.status === "active" ? "live" : "scheduled",
        whenMs: startMs,
        dateIso: dublinDateIso(startMs),
        timeLabel: dublinTimeHm(startMs),
        channels: [],
        error: adCamp.error,
        schedulable: false,
        scheduledPostId: null,
        externalId: adCamp.id,
        siteId: null,
        preview: {
          bodyText: adDetailText,
          editHref: `/marketing/ads/${adCamp.id}`,
          editLabel: "Open Meta ads campaign",
        },
      });
    }
    if (endMs != null) {
      calendarItems.push({
        key: `ads-end-${adCamp.id}`,
        assetId: null,
        kind: "ads",
        title: `Ads stop: ${adCamp.name}`,
        subtitle: `Meta ads · ${adCamp.objective}`,
        status: adCamp.status === "active" ? "scheduled" : "draft",
        whenMs: endMs,
        dateIso: dublinDateIso(endMs),
        timeLabel: dublinTimeHm(endMs),
        channels: [],
        error: null,
        schedulable: false,
        scheduledPostId: null,
        externalId: adCamp.id,
        siteId: null,
        preview: {
          bodyText: `Scheduled stop date for "${adCamp.name}".\n\n${adDetailText}`,
          editHref: `/marketing/ads/${adCamp.id}`,
          editLabel: "Open Meta ads campaign",
        },
      });
    }
  }
  // Same figure as the scoreboard's Leads (its own board, D4).
  const signupCount = scoreboard.leads;
  // The campaign's own board (one per campaign, created with it).
  const pipeline = pipelineForCampaign(campaign.id);

  const campaignOffers = listOffersForCampaign(campaign.id);
  const campaignOrders = listCampaignOrders(campaign.id);
  const accessKey = getOfferAccessKey(campaign.id);
  const services = db
    .select({ id: therapies.id, name: therapies.name, priceEur: therapies.defaultPriceEur })
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .all()
    .sort((a, b) => a.name.localeCompare(b.name));
  const stripeConnected = getStripeConnection(getCurrentMembership()!.tenant.id) !== null;
  const hasDesignSystem = getDesignSystem() !== null;
  const googleConnected = isGoogleProfileConnected(tenantId);
  const googleLocationTitle = getGoogleBusinessConnection(tenantId)?.locationTitle ?? null;
  const hasGooglePost = assets.some((a) => a.kind === "google_post");

  // Products/services eligible for generating a dedicated 3-static-ad set on this campaign.
  const coveredAdProducts = new Set(
    assets
      .filter((a) => a.kind === "ad_copy")
      .map((a) => adProductFromTitle(a.title)?.toLowerCase())
      .filter((p): p is string => Boolean(p)),
  );
  const seenSuggested = new Set<string>();
  const productSuggestions: ProductSuggestion[] = [];
  for (const offer of campaignOffers) {
    const clean = offer.title.trim();
    const key = clean.toLowerCase();
    if (!clean || seenSuggested.has(key)) continue;
    seenSuggested.add(key);
    productSuggestions.push({ name: clean, source: "offer", hasAds: coveredAdProducts.has(key) });
  }
  for (const svc of services) {
    const clean = svc.name.trim();
    const key = clean.toLowerCase();
    if (!clean || seenSuggested.has(key)) continue;
    seenSuggested.add(key);
    productSuggestions.push({ name: clean, source: "service", hasAds: coveredAdProducts.has(key) });
  }

  const dateRange =
    campaign.startsOn || campaign.endsOn
      ? `${campaign.startsOn ?? "?"} → ${campaign.endsOn ?? "?"}`
      : null;
  const subtitle = [campaign.season, dateRange].filter(Boolean).join(" · ") || undefined;

  const statusLabel = campaign.status.charAt(0).toUpperCase() + campaign.status.slice(1);

  return (
    <div className="app-page ch">
      <Link href="/marketing/campaigns" className="ch-back">
        <ArrowLeft size={14} /> Campaigns
      </Link>
      <PageHeader
        eyebrow={[campaign.season, statusLabel].filter(Boolean).join(" · ")}
        title={campaign.name}
        subtitle={niceRange(campaign.startsOn, campaign.endsOn) ?? undefined}
        actions={
          <>
            {headerLiveUrl && (
              <a href={headerLiveUrl} target="_blank" rel="noreferrer">
                <Button variant="secondary">
                  <ExternalLink size={15} />{" "}
                  {usesVoucherStore ? "View voucher store" : campaign.status === "active" ? "View live page" : "Preview page"}
                </Button>
              </a>
            )}
            {campaign.status === "building" && (
              <Link href="/adonis">
                <Button variant="secondary">
                  <MessageSquarePlus size={15} /> Continue building
                </Button>
              </Link>
            )}
            {campaign.status === "ready" && <LaunchCampaignButton campaignId={campaign.id} campaignName={campaign.name} />}
            {campaign.status === "active" && <CompleteCampaignButton campaignId={campaign.id} campaignName={campaign.name} />}
          </>
        }
      />

      <div className="ch-kpis">
        <Card className="ch-kpi">
          <CardLabel>Assets approved</CardLabel>
          <CardValue>
            {approvedCount}
            <span className="ch-kpi-of">/{assets.length}</span>
          </CardValue>
        </Card>
        <Card className="ch-kpi">
          <CardLabel>Page views</CardLabel>
          <CardValue>{campaignPageViews({ tracked: campaignLandingViewsAllTime(campaign), legacy: campaign.landingViews })}</CardValue>
        </Card>
        <Card className="ch-kpi">
          <CardLabel>Enquiries</CardLabel>
          <CardValue>{signupCount}</CardValue>
        </Card>
        <Card className="ch-kpi">
          <CardLabel>Sales</CardLabel>
          <CardValue>
            {scoreboard.sales}
            <span className="ch-kpi-of"> · {formatCentsEur(scoreboard.upfrontCashCents)}</span>
          </CardValue>
        </Card>
      </div>

      <div className="ch-grid">
        <div className="ch-main">
          <Card className="ch-card">
            {usesVoucherStore && campaignOffers.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <span className="ch-label">Sell online</span>
                <p className="ch-note" style={{ margin: 0 }}>
                  This campaign sends buyers directly to your online gift voucher store.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
                  <Link href="/vouchers">
                    <Button variant="secondary" size="sm">
                      View gift vouchers
                    </Button>
                  </Link>
                  <Link href="/vouchers/store">
                    <Button variant="secondary" size="sm">
                      Voucher store settings
                    </Button>
                  </Link>
                </div>
              </div>
            ) : (
              <OfferPanel
                campaignId={campaign.id}
                offers={campaignOffers.map((offer) => ({
                  id: offer.id,
                  title: offer.title,
                  description: offer.description,
                  priceCents: offer.priceCents,
                  compareAtCents: offer.compareAtCents,
                  items: offer.items.map((i) => ({ therapyId: i.therapyId, sessions: i.sessions })),
                  quantityLimit: offer.quantityLimit,
                  saleStartsAt: offer.saleStartsAt,
                  saleEndsAt: offer.saleEndsAt,
                  useByDate: offer.useByDate,
                  useWithinDays: offer.useWithinDays,
                  terms: offer.terms,
                  isActive: offer.isActive,
                  state: offer.state,
                  sold: offer.sold,
                  left: offer.left,
                  revenueCents: offerTotals(offer.id).revenueCents,
                }))}
                orders={campaignOrders.map((o) => ({ id: o.id, createdAt: o.paidAt ?? o.createdAt, name: o.name, email: o.email, phone: o.phone, amountCents: o.amountCents, refundedCents: o.refundedCents, status: o.status, clientId: o.clientId, offerTitle: o.offerTitle }))}
                services={services}
                stripeConnected={stripeConnected}
                landingUrl={landingUrl}
              />
            )}
          </Card>

          {assets.length === 0 ? (
            <section aria-labelledby="ch-assets-h">
              <div className="ch-section-head">
                <h2 id="ch-assets-h" className="ch-h">
                  What Adonis made
                </h2>
                <span className="ch-muted">
                  {approvedCount} of {assets.length} approved
                </span>
              </div>
              <EmptyState
                icon={<Megaphone size={32} strokeWidth={1.4} />}
                title="No assets yet"
                message="Adonis hasn't drafted anything for this campaign yet. Head to Adonis and continue the conversation to generate the kit."
                action={
                  <Link href="/adonis">
                    <Button variant="secondary">
                      <MessageSquarePlus size={15} /> Continue building
                    </Button>
                  </Link>
                }
              />
            </section>
          ) : (
            <CampaignAssetsWorkspace
              campaignId={campaign.id}
              startsOn={campaign.startsOn}
              endsOn={campaign.endsOn}
              approvedCount={approvedCount}
              totalCount={assets.length}
              items={assetItems}
              calendarItems={calendarItems}
              brand={brandContext}
              hasDesignSystem={hasDesignSystem}
              productSuggestions={productSuggestions}
              googleConnected={googleConnected}
              googleLocationTitle={googleLocationTitle}
              hasGooglePost={hasGooglePost}
            />
          )}
        </div>

        <aside className="ch-side">
          {(usesVoucherStore || landingAsset) && (
            <Card className="ch-card">
              <span className="ch-label">{usesVoucherStore ? "Sales page" : "Landing page"}</span>
              {usesVoucherStore && voucherStoreUrl ? (
                <>
                  <a className="ch-url" href={voucherStoreUrl} target="_blank" rel="noreferrer">
                    {voucherStoreUrl.replace(/^https?:\/\//, "")}
                  </a>
                  <div className="ch-row">
                    <Link href="/vouchers/store" className="ch-link">
                      Store settings
                    </Link>
                    <CopyAssetButton text={voucherStoreUrl} />
                    {pipeline && (
                      <Link href={`/leads?pipeline=${pipeline.id}`} className="ch-link">
                        Enquiries pipeline
                      </Link>
                    )}
                  </div>
                  {landingUrl && (
                    <p className="ch-note" style={{ marginTop: 10, marginBottom: 0 }}>
                      Campaign overview page:{" "}
                      <a href={landingUrl} target="_blank" rel="noreferrer" className="ch-link">
                        /c/{campaign.slug}
                      </a>
                    </p>
                  )}
                </>
              ) : landingUrl ? (
                <>
                  <a className="ch-url" href={landingUrl} target="_blank" rel="noreferrer">
                    {landingUrl.replace(/^https?:\/\//, "")}
                  </a>
                  <div className="ch-row">
                    {landingPreviewUrl && (
                      <a href={landingPreviewUrl} target="_blank" rel="noreferrer" className="ch-link">
                        Open preview
                      </a>
                    )}
                    <CopyAssetButton text={landingUrl} />
                    {pipeline && (
                      <Link href={`/leads?pipeline=${pipeline.id}`} className="ch-link">
                        Enquiries pipeline
                      </Link>
                    )}
                  </div>
                  {campaignOffers.length > 0 && <PriceVisibility campaignId={campaign.id} landingUrl={landingUrl} accessKey={accessKey} />}
                </>
              ) : (
                <p className="ch-note">
                  Add a website under{" "}
                  <Link href="/cms" className="ch-link">
                    Website
                  </Link>{" "}
                  to publish the landing page.
                </p>
              )}
            </Card>
          )}

          <Card className="ch-card">
            <span className="ch-label">The offer</span>
            {campaign.offer ? (
              <details className="ch-offer">
                <summary>
                  <span className="ch-offer-text">{campaign.offer}</span>
                  <span className="ch-link ch-offer-more">Read all</span>
                </summary>
              </details>
            ) : (
              <p className="ch-note">Not set yet.</p>
            )}
          </Card>

          <Card className="ch-card">
            <span className="ch-label">Scoreboard</span>
            {hasConverts ? <p className="ch-score-hero" style={{ color: heroColor }}>{heroText}</p> : <p className="ch-note">No sales or sign-ups converted yet.</p>}
            <div className="ch-score">
              <div>
                <CardLabel>Leads</CardLabel>
                <CardValue style={{ fontSize: 20 }}>{scoreboard.leads}</CardValue>
              </div>
              {hasConverts && (
                <>
                  <div>
                    <CardLabel>Converts</CardLabel>
                    <CardValue style={{ fontSize: 20 }}>{scoreboard.converts}</CardValue>
                  </div>
                  <div>
                    <CardLabel>CAC</CardLabel>
                    <CardValue style={{ fontSize: 20 }}>{scoreboard.cacCents === null ? "—" : formatCentsEur(scoreboard.cacCents)}</CardValue>
                  </div>
                  <div>
                    <CardLabel>ROAS</CardLabel>
                    <CardValue style={{ fontSize: 20 }}>{scoreboard.roas === null ? "—" : `${scoreboard.roas.toFixed(1)}×`}</CardValue>
                  </div>
                </>
              )}
            </div>
            {/* Admin-only by construction: requireAdminPage() above; the action re-checks too. */}
            <form action={setCampaignAdSpendAction} className="ch-spend">
              <input type="hidden" name="campaignId" value={campaign.id} />
              <label>
                <span>Other ad spend (not on Meta)</span>
                <span className="ch-spend-field">
                  €
                  <input type="number" name="adSpend" step="0.01" min="0" defaultValue={(campaign.adSpendCents / 100).toFixed(2)} />
                </span>
              </label>
              <Button type="submit" size="sm" variant="secondary">
                Save
              </Button>
            </form>
            <p className="ch-note">
              {spend.metaNote
                ? `Meta ad spend: ${spend.metaNote}`
                : spend.metaAds > 0
                  ? `Meta ad spend ${formatCentsEur(spend.metaCents)} from ${spend.metaAds} ad${spend.metaAds === 1 ? "" : "s"} linking to this campaign's page, read from your ad account.`
                  : "No Meta ads link to this campaign's page yet."}
            </p>
            <p className="ch-note">
              AI build cost about {formatCentsEur(estimateCents)} on {modelLabel} · created {formatDate(campaign.createdAt)}
            </p>
          </Card>
          <DeleteCampaignButton campaignId={campaign.id} campaignName={campaign.name} />
        </aside>
      </div>
    </div>
  );
}

function niceRange(start: string | null, end: string | null): string | null {
  const fmt = (iso: string, year: boolean) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: year ? "numeric" : undefined, timeZone: "UTC" });
  if (start && end) return `${fmt(start, start.slice(0, 4) !== end.slice(0, 4))} – ${fmt(end, true)}`;
  if (start) return `From ${fmt(start, true)}`;
  if (end) return `Until ${fmt(end, true)}`;
  return null;
}
