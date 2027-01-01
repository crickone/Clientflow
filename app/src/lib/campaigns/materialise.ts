import "server-only";

import { db, schema } from "@/lib/db";
import type { Campaign, CampaignAsset } from "@/lib/db/schema";

import { createSiteBlogPost, updateBlogMeta } from "@/lib/cms/blog";
import { getSitePhotos } from "@/lib/cms/sitePhotos";
import { topicWords } from "@/lib/cms/sitePhotosModel";
import { isGenericBlogTitle, parseBlogDraft } from "@/lib/blog/blogModel";
import { updateBlogContent } from "@/lib/blog/posts";

import { createCarousel, addSlide } from "@/lib/image/carousels";
import { enqueueCarouselGeneration } from "@/lib/image/carouselGeneration";
import { DEFAULT_CAROUSEL_SLOT, DEFAULT_SLOT } from "@/lib/image/slots";
import { getDesignSystem } from "@/lib/design/system";
import { queueSlideImages, type SlideImageJob } from "@/lib/image/autoImages";
import { isImageGenConfigured } from "@/lib/ai/image/falClient";
import { buildImagePrompt, defaultImageStyle, fallbackScene } from "@/lib/ai/image/prompt";
import { getBrandImageStyle } from "@/lib/settings";
import { getBusinessProfile } from "@/lib/businessProfile";

import { createCampaign as createEmailCampaign } from "@/lib/marketing/campaigns";
import { getSendingDomain } from "@/lib/marketing/domains";
import { marketingFromEmailForDomain } from "@/lib/marketing/senderAddress";
import { getEmailSenderForTenant } from "@/lib/email";
import { createAdCreative, enqueueImageAd } from "@/lib/ads/creatives";
import { parseBrief, type AdBrief, type AdGoal } from "@/lib/ads/adCopy";
import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";

import { parseSocialBody, parseEmailBody, type ParsedSocialBody } from "./assetBody";
import { parseMultiAdCopy } from "./assetPreviewModel";
import { buildCampaignLandingUrl } from "./landingUrl";
import { STATIC_ADS_PER_PRODUCT, adProductFromTitle } from "./plan";

/**
 * Materialise-on-approve (Campaign Engine Slice 1, Task 4): when the operator
 * approves a campaign asset, turn its drafted content into a REAL row in its
 * real home — a blog_posts / carousel_sets / email_campaigns record — as a
 * DRAFT (never published/sent), and hand back a `{externalKind, externalId}`
 * link for the asset to carry. Called by `approveCampaignAssetTool`
 * (@/lib/agents/tools.campaign.ts) BEFORE `approveAsset`; the result is
 * threaded straight into `approveAsset(assetId, result ?? undefined)`.
 *
 * Reuses EXISTING persistence exactly as-is — no new tables, no new
 * generation:
 *   - blog: @/lib/cms/blog's createSiteBlogPost + @/lib/blog/posts's
 *     updateBlogContent, the same two-call idiom tools.marketing.ts's
 *     saveBlogPostTool already uses.
 *   - social: @/lib/image/carousels's createCarousel/addSlide (the same
 *     persistence api/content-studio/carousels/[id]/generate/route.ts calls),
 *     then @/lib/image/autoImages's queueSlideImages so backgrounds (and the
 *     logo, already `showLogo:true` by carousel_sets' own DB default) land
 *     exactly like a manually-generated carousel's.
 *   - email: @/lib/marketing/campaigns's createCampaign (an email_campaigns
 *     DRAFT row) — the exact function the /campaigns composer's
 *     createCampaignAction calls, just invoked with a tenant-derived sender
 *     identity instead of an operator-typed one.
 *   - offer/landing_page/ad_copy/video_script: no external home — returns
 *     null, content stays on the campaign_assets row itself. landing_page
 *     (Slice 2) is deliberate, not a deferral: its home is a PUBLIC route
 *     that renders straight from the asset's own stored JSON body (see
 *     ./assetBody's parseLandingBody) — there's no separate table for it to
 *     materialise into.
 *
 * Robustness — approve must NEVER 500: `asset.body` for social/email is
 * parsed via ./assetBody's `parseSocialBody`/`parseEmailBody`, both total
 * (never throw); an unparseable body degrades to `null` (logged) rather than
 * blocking the approval. A second, outer try/catch below is a
 * belt-and-braces net around genuinely unexpected failures (a DB write
 * erroring, a lookup coming back empty) for every kind — same "log it and
 * approve without a materialised link" degradation, never a throw that could
 * surface as a 500 on the approve_campaign_asset tool call.
 *
 * tenantId is an explicit third parameter (the plan's interface sketch only
 * lists `(asset, campaign)`) — required for two things a plain ambient `db`
 * read can't cover: `queueSlideImages(tenantId, jobs)` captures the tenant
 * BEFORE detaching into a background continuation that outlives this
 * request (same reason the Content Studio generate route passes it), and
 * `getEmailSenderForTenant(tenantId)` reads the tenant's configured sender
 * identity explicitly rather than relying on ambient request state. The
 * caller (approveCampaignAssetTool) already has `ctx.tenantId` in hand.
 */

export interface MaterialiseResult {
  externalKind: NonNullable<CampaignAsset["externalKind"]>;
  externalId: number;
}

/**
 * The tenant's one CMS site, or null if there isn't exactly one (no sites
 * yet, or more than one with nothing to disambiguate on — a campaign asset
 * has no siteId of its own to pick with). Mirrors the single-site
 * convenience `resolveSite` (@/lib/agents/tools.marketing) applies for the
 * agent's own blog tools, kept local here rather than imported so
 * lib/campaigns doesn't reach into lib/agents (the dependency runs the other
 * way everywhere else in this codebase). Reads via the ambient `db` — safe
 * because materialiseAsset only ever runs inside approve_campaign_asset's
 * executor, itself always called within `runWithTenant(ctx.tenantId, ...)`
 * (see tools.campaign.ts's header comment).
 */
function resolveSingleSiteId(): number | null {
  const rows = db.select({ id: schema.sites.id }).from(schema.sites).all();
  return rows.length === 1 ? rows[0].id : null;
}

function materialiseBlog(asset: CampaignAsset, campaign: Campaign): MaterialiseResult | null {
  const siteId = resolveSingleSiteId();
  if (siteId == null) {
    console.error(
      `[materialise] blog asset #${asset.id}: no single resolvable site (need exactly one) — approving without a materialised link.`,
    );
    return null;
  }

  const fallbackTitle = !isGenericBlogTitle(asset.title) ? asset.title : campaign.name;
  const parsed = parseBlogDraft(asset.body, fallbackTitle);
  const title = parsed.title || fallbackTitle;
  const body = parsed.body || asset.body;
  const wordCount = body.split(/\s+/).filter(Boolean).length;

  // Pick a real photograph from the business's own website matched to what the post is about.
  const coverImageUrl =
    getSitePhotos(db, siteId, topicWords(title, parsed.excerpt, campaign.name, campaign.offer, body.slice(0, 500)), 1)[0] ?? null;

  const post = createSiteBlogPost({
    siteId,
    title,
    inputMode: "prompt",
    prompt: null,
    tone: null,
    targetWords: wordCount || 700,
    sourceTherapyId: null,
    sourceVideoProjectId: null,
  });
  // createSiteBlogPost always defaults status:"generating" (designed for the
  // async-generation flow) — we already HAVE the content (this asset was
  // already drafted+approved), so flip it to "ready" immediately, same as
  // saveBlogPostTool does.
  updateBlogContent(post.id, {
    title,
    content: body,
    coverImageUrl,
    coverAspect: coverImageUrl ? "16/9" : null,
    status: "ready",
  });
  updateBlogMeta(siteId, post.id, {
    excerpt: parsed.excerpt || null,
    seoTitle: title,
    seoDescription: parsed.excerpt || null,
  });

  return { externalKind: "blog_post", externalId: post.id };
}

function materialiseSocial(asset: CampaignAsset, campaign: Campaign, tenantId: number): MaterialiseResult | null {
  const parsed = parseSocialBody(asset.body);
  if (!parsed) {
    console.error(
      `[materialise] social asset #${asset.id}: body is not valid {caption,slides} JSON — approving without a materialised link.`,
    );
    return null;
  }

  const carousel = createCarousel({ name: `${campaign.name} — ${asset.title}` });

  // A tenant with a design system gets the same AI-DESIGNED post the Content
  // Studio's Generate button (and the agent's create_social_post) produces:
  // the approved copy goes in as the brief, verbatim, and the designed
  // pipeline lays it out and renders it in the background. Before this, a
  // campaign's social posts landed as template slides with AI backgrounds,
  // which is a different look from every other post the studio makes -- and
  // one with no server-side render, so the agent could not export it.
  //
  // Without a design system the designed path would only fall through to
  // re-writing the copy from the brief, so the template path below keeps
  // the approved copy exactly as it was approved.
  if (getDesignSystem()) {
    // One approved slide is a single-image post and lives in the studio's
    // single-image slot; more is a carousel. See socialFormatFromTitle.
    const slideCount = Math.min(10, Math.max(1, parsed.slides.length));
    enqueueCarouselGeneration({
      tenantId,
      carouselId: carousel.id,
      topic: approvedCopyBrief(parsed),
      slideCount,
      tone: null,
      slotKey: slideCount === 1 ? DEFAULT_SLOT : DEFAULT_CAROUSEL_SLOT,
      replaceExisting: false,
    });
    return { externalKind: "carousel_set", externalId: carousel.id };
  }

  // Same house-style + per-slide prompt logic as
  // api/content-studio/carousels/[id]/generate/route.ts, so a materialised
  // carousel's images look identical to a manually-generated one's. showLogo
  // needs no extra call — carousel_sets defaults it to true at insert time.
  const imageGen = isImageGenConfigured();
  const houseStyle = imageGen ? (getBrandImageStyle() ?? defaultImageStyle(getBusinessProfile())) : null;
  const jobs: SlideImageJob[] = [];

  for (let i = 0; i < parsed.slides.length; i++) {
    const slide = parsed.slides[i];
    const prompt = houseStyle
      ? buildImagePrompt({
          houseStyle,
          scene: slide.image || fallbackScene({ heading: slide.heading, body: slide.body }),
        })
      : null;
    const row = addSlide({
      carouselSetId: carousel.id,
      slotKey: "default",
      templateId: slide.template || "carousel-content",
      aspectRatio: "1:1",
      headingText: slide.heading,
      bodyText: slide.body,
      // Caption belongs to the carousel as a whole — store it on slide[0],
      // same convention the Content Studio generate route uses.
      caption: i === 0 ? parsed.caption : "",
      imagePrompt: prompt,
      imageStatus: prompt ? "generating" : null,
    });
    if (prompt) jobs.push({ slideId: row.id, prompt, aspectRatio: "1:1" });
  }

  if (jobs.length > 0) queueSlideImages(tenantId, jobs);

  return { externalKind: "carousel_set", externalId: carousel.id };
}

/**
 * The approved copy as a brief the designed pipeline can be handed. The
 * operator approved these exact words, so the brief says so: the model's job
 * is the layout, not a second draft.
 */
function approvedCopyBrief(parsed: ParsedSocialBody): string {
  const slides = parsed.slides
    .map((s, i) => {
      const lines = [`Slide ${i + 1}: ${s.heading}`];
      if (s.body.trim()) lines.push(s.body.trim());
      if (s.image.trim()) lines.push(`(photo idea: ${s.image.trim()})`);
      return lines.join("\n");
    })
    .join("\n\n");
  return [
    "Design this post from the copy below. The copy is already approved by the operator: keep every heading and body line word for word, in this order -- do not rewrite, shorten or add to it.",
    "",
    slides,
    "",
    `Caption (use exactly): ${parsed.caption}`,
  ].join("\n");
}

function materialiseEmail(asset: CampaignAsset, campaign: Campaign, tenantId: number): MaterialiseResult | null {
  const parsed = parseEmailBody(asset.body);
  if (!parsed) {
    console.error(
      `[materialise] email asset #${asset.id}: body is not valid {subject,content} JSON — approving without a materialised link.`,
    );
    return null;
  }

  const sender = getEmailSenderForTenant(tenantId);
  const domain = getSendingDomain(tenantId);
  const fromEmail = marketingFromEmailForDomain(sender.fromEmail, domain?.domain);
  const emailCampaign = createEmailCampaign({
    name: `${campaign.name} — ${asset.title}`,
    subject: parsed.subject,
    fromName: sender.fromName,
    fromEmail,
    bodyHtml: parsed.content,
  });

  return { externalKind: "email_campaign", externalId: emailCampaign.id };
}

function inferAdGoal(rawBody: string): AdGoal {
  const versions = parseMultiAdCopy(rawBody);
  const ctas = versions.map((v) => v.ctaLabel.toLowerCase()).join(" ");
  if (/\bsign\s+up\b|\bregister\b/.test(ctas)) return "leads";
  if (/\bmessage\b|\bwhatsapp\b/.test(ctas)) return "messages";
  if (/\blearn\s+more\b/.test(ctas) && !/\bbook\b|\boffer\b|\bshop\b/.test(ctas)) return "website";
  return "bookings";
}

function resolveCampaignHttpsLandingUrl(campaignSlug: string): string {
  const sites = db
    .select({
      slug: schema.sites.slug,
      primaryHost: schema.sites.primaryHost,
      status: schema.sites.status,
    })
    .from(schema.sites)
    .all();
  const url = buildCampaignLandingUrl(sites, campaignSlug);
  return url && /^https:\/\//i.test(url) ? url : "";
}

/**
 * Build a Content Studio image-ad brief (3 distinct static ad versions in 4:5,
 * 1:1, and 9:16) anchored on one product/offer from a campaign kit.
 */
export function buildAdBriefForAsset(
  asset: Pick<CampaignAsset, "title" | "body">,
  campaign: Pick<Campaign, "name" | "slug" | "offer" | "startsOn" | "endsOn">,
  landingUrl?: string | null,
): AdBrief {
  const product = adProductFromTitle(asset.title);
  const parsed = parseMultiAdCopy(asset.body, product || campaign.name);
  const angles = parsed
    .map((p) => p.angle || p.hook || p.headline)
    .filter((s): s is string => Boolean(s && s.trim()))
    .slice(0, STATIC_ADS_PER_PRODUCT);

  const parts: string[] = [];
  if (product) parts.push(`Product: ${product}.`);
  const coreOffer = (campaign.offer || "").trim() || campaign.name;
  parts.push(coreOffer);
  if (angles.length > 0) parts.push(`Angles: ${angles.join("; ")}.`);

  const link = landingUrl && /^https:\/\//i.test(landingUrl) ? landingUrl : "";
  return parseBrief({
    offer: parts.join(" ").slice(0, 600),
    audience: "",
    goal: inferAdGoal(asset.body),
    linkUrl: link,
    versions: STATIC_ADS_PER_PRODUCT,
  });
}

export type StaticAdStartResult =
  | { ok: true; externalKind: "ad_creative"; externalId: number }
  | { ok: false; error: string };

/**
 * Create a dedicated Content Studio static ad set (3 distinct ad versions in
 * 4:5, 1:1, and 9:16 — completely separate from organic social posts) and
 * enqueue background generation for a campaign's `ad_copy` asset.
 */
export function startStaticAdsForAsset(
  asset: Pick<CampaignAsset, "id" | "title" | "body">,
  campaign: Pick<Campaign, "name" | "slug" | "offer" | "startsOn" | "endsOn">,
  tenantId: number,
): StaticAdStartResult {
  if (!getDesignSystem()) {
    return {
      ok: false,
      error: "Static ads are designed in your brand's style. Pick a design direction first in Settings > Design direction.",
    };
  }
  try {
    assertAiAllowed(tenantId);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof AiCapError ? err.message : "AI is not available right now.",
    };
  }

  const product = adProductFromTitle(asset.title);
  const linkUrl = resolveCampaignHttpsLandingUrl(campaign.slug);
  const brief = buildAdBriefForAsset(asset, campaign, linkUrl);
  const name = product
    ? `${campaign.name} — ${product} (static ads)`
    : `${campaign.name} — Static ads`;

  const creative = createAdCreative({ name, kind: "image", brief });
  enqueueImageAd(tenantId, creative.id);
  return { ok: true, externalKind: "ad_creative", externalId: creative.id };
}

function materialiseAd(asset: CampaignAsset, campaign: Campaign, tenantId: number): MaterialiseResult | null {
  const started = startStaticAdsForAsset(asset, campaign, tenantId);
  if (!started.ok) {
    console.error(
      `[materialise] ad_copy asset #${asset.id}: ${started.error} — approving without a materialised static ad creative.`,
    );
    return null;
  }
  return { externalKind: started.externalKind, externalId: started.externalId };
}

/**
 * Materialise ONE approved campaign asset into its real home. Returns null
 * (no external link — content stays on the asset row) for offer/landing_page/
 * ad_copy/video_script by design, or for blog/social/email when
 * materialisation couldn't safely proceed (unparseable body, no resolvable
 * site, or any other unexpected failure) — every failure path logs and
 * returns null rather than throwing, so the caller's approve can always
 * proceed.
 */
export function materialiseAsset(asset: CampaignAsset, campaign: Campaign, tenantId: number): MaterialiseResult | null {
  // Already materialised (e.g. a redraft-then-reapprove path) — never create a
  // second real record or re-spend image money; return the existing link.
  if (asset.externalId != null && asset.externalKind != null) {
    return { externalKind: asset.externalKind, externalId: asset.externalId };
  }

  try {
    switch (asset.kind) {
      case "blog":
        return materialiseBlog(asset, campaign);
      case "social":
        return materialiseSocial(asset, campaign, tenantId);
      case "email":
        return materialiseEmail(asset, campaign, tenantId);
      case "ad_copy":
        return materialiseAd(asset, campaign, tenantId);
      case "offer":
      case "landing_page":
      case "google_post":
      case "video_script":
        return null;
      default: {
        const exhaustive: never = asset.kind;
        console.error(`[materialise] unknown asset kind "${exhaustive as string}" on asset #${asset.id} — no materialisation.`);
        return null;
      }
    }
  } catch (err) {
    console.error(`[materialise] asset #${asset.id} (${asset.kind}) failed unexpectedly — approving without a materialised link:`, err);
    return null;
  }
}
