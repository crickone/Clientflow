import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { CampaignAsset } from "@/lib/db/schema";

import { getBlogPost } from "@/lib/blog/posts";
import { setPublishState } from "@/lib/cms/blog";
import { getCampaign as getEmailCampaign } from "@/lib/marketing/campaigns";
import { isGoogleProfileConnected, postCampaignToGoogle } from "@/lib/google/business";
import { getAppBaseUrl } from "@/lib/appUrl";

import { parseGooglePostBody } from "./assetBody";
import {
  findApprovedLandingAsset,
  getCampaign,
  getCampaignLandingUrl,
  listAssets,
  setCampaignStatus,
  updateAssetBody,
} from "./store";

/**
 * Launch (Campaign Engine Slice 1, Task 5): the final step of the
 * build->approve->launch loop. Called by `launchCampaignTool`
 * (@/lib/agents/tools.campaign.ts) once a campaign is "ready" (every asset
 * approved). Walks every APPROVED asset that materialise-on-approve
 * (@/lib/campaigns/materialise) linked to a real external row and does the
 * kind-appropriate real-world thing, honestly:
 *
 *   - blog   -> PUBLISHES for real. The asset itself carries no siteId (a
 *     campaign_assets row has no site_id column — see schema.ts), so it's
 *     re-derived by reading the linked blog_posts row (`getBlogPost`, an
 *     UNSCOPED read — @/lib/blog/posts — which returns the post including
 *     its own siteId), then flipping it live via the real CMS publish path,
 *     `setPublishState(siteId, id, "published")` (@/lib/cms/blog) — the
 *     exact function the Pages editor's "Publish" button calls.
 *
 *   - email  -> Deliberately NEVER auto-sent. @/lib/marketing/send.ts DOES
 *     have a real, wired, throttled send engine (precheckCampaign +
 *     markCampaignSending + runCampaignSend) — it is not a case of "no
 *     scheduler exists". It's a case of "not safe to fire from here":
 *       1. A launched kit's email assets are a 3-part SEQUENCE (Announce /
 *          Proof / Last-chance) meant to go out at different points across
 *          the campaign's run (campaign.startsOn..endsOn), not all at once.
 *          runCampaignSend has no concept of "send later" (campaign_sends
 *          has no scheduled-dispatch reader anywhere in the codebase; the
 *          `scheduledAt` column on email_campaigns is written by nothing and
 *          read by nothing) — it is strictly "send the whole audience right
 *          now". Firing it 3x from one launch_campaign call would blast the
 *          entire contact list with all three emails back-to-back in one
 *          go, which is a product bug dressed up as a feature, not an
 *          honest "launch".
 *       2. It also has real preconditions launch_campaign has no business
 *          silently gating on — a verified sending domain, EMAIL_TOKEN_SECRET,
 *          a non-suspended tenant, and enough prepaid credit balance to
 *          cover the whole list. Those belong to the operator's own,
 *          deliberate "Send" click on /campaigns (which already has a cost
 *          preview + precheck UI for exactly this), not to a kit-launch
 *          side effect.
 *     So: the linked email_campaigns draft is left exactly as
 *     materialise.ts created it — untouched, including a possibly-blank
 *     fromEmail on a tenant that never configured Settings -> Email (the
 *     Task 4 carry-in) — and reported in `queued` with an honest label. No
 *     invented send/schedule call, per the brief's hard rule.
 *
 *   - social -> NEVER auto-posted (Meta App Review for publish permissions
 *     is still pending — a documented Slice-1 deferral). Reported in
 *     `queued` with a label that says so plainly.
 *
 *   - offer / landing_page / ad_copy / video_script, and any blog/social/
 *     email asset that never got a materialised link (e.g. a blog asset on
 *     a 0-or-2+-site tenant — materialiseAsset returns null, so
 *     externalKind/externalId stay null; Task 4 carry-in) -> skipped. Never
 *     crashes, never appears in either summary array. landing_page (Slice 2
 *     Task 1) never materialises to an external row by design (see
 *     materialise.ts), so it always lands here too — through this
 *     publish/queue/skip per-asset action it is always "skip".
 *
 *   - landing_page's live URL (Slice 2 Task 4) is surfaced SEPARATELY, after
 *     the per-asset loop above, straight from the campaign's own assets —
 *     not through launchActionFor/materialise at all (landing_page has
 *     nothing to materialise; the "live" state is the campaign's own status,
 *     already 'ready' by the time launchCampaign runs). When
 *     findApprovedLandingAsset (./plan, reused — the SAME gate the public
 *     `/site/<slug>/c/<campaignSlug>` route checks) finds an approved
 *     landing_page asset, its URL is resolved via `getCampaignLandingUrl`
 *     (./store — a thin wrapper around the pure, shared
 *     `buildCampaignLandingUrl`, ./landingUrl) and appended to `published` as
 *     an honest "landing page live at …" line. A tenant with no CMS site has
 *     no URL to report (`getCampaignLandingUrl` returns null) — omitted from
 *     the summary, never a crash; the launch itself still succeeds.
 *
 * Never claims a publish/send that didn't happen — see `launchActionFor`
 * (pure, DB-free, independently testable) for the per-kind action decision,
 * and each `publishBlog`/`queueEmail`/`queueSocial` below for the actual
 * (defensive — never-throwing) work. A single asset's unexpected failure is
 * logged and excluded from the summary rather than aborting the whole
 * launch (same "never 500 on an operator action" posture as materialise.ts).
 */

export interface LaunchItem {
  kind: CampaignAsset["kind"];
  title: string;
  where: string;
  /** The real row behind the item (an email_campaigns id, a carousel_sets id, a blog_posts id), so it can be scheduled. */
  externalId?: number | null;
}

export interface LaunchResult {
  published: LaunchItem[];
  queued: LaunchItem[];
}

/** Thrown by launchCampaign when the campaign isn't "ready" yet. launchCampaignTool guards this itself first (so its error reads naturally in chat) — this is the defense-in-depth backstop for any other caller. */
export class CampaignNotReadyError extends Error {
  constructor(status: string) {
    super(`Campaign is "${status}" — approve every asset first.`);
    this.name = "CampaignNotReadyError";
  }
}

export type LaunchAction = "publish" | "queue" | "skip";

/**
 * PURE — the launch action for ONE asset, decided only from its own
 * kind/status/external-link fields. No DB, no side effects: safe to unit
 * test without a database (see launch.test.ts). Only "approved" assets that
 * materialise-on-approve actually linked to a real external row are ever
 * eligible; everything else (not approved, or no externalKind/externalId)
 * is "skip" — covers both the by-design skips (offer/ad_copy/video_script)
 * and the tolerated no-link cases (Task 4 carry-in).
 */
export function launchActionFor(
  asset: Pick<CampaignAsset, "kind" | "status" | "externalKind" | "externalId">,
): LaunchAction {
  if (asset.status !== "approved") return "skip";
  if (asset.externalId == null || asset.externalKind == null) return "skip";

  switch (asset.kind) {
    case "blog":
      return "publish";
    case "email":
    case "social":
    case "ad_copy":
      return "queue";
    case "offer":
    case "landing_page":
    case "google_post":
    case "video_script":
      return "skip";
    default: {
      const exhaustive: never = asset.kind;
      void exhaustive;
      return "skip";
    }
  }
}

/** Publish one blog asset for real. Re-derives siteId from the linked blog_posts row (never trusts a siteId the asset doesn't have). Returns null (logged) rather than throwing on any inconsistency — the row vanished, or somehow has no siteId. */
function publishBlog(asset: CampaignAsset): LaunchItem | null {
  const post = getBlogPost(asset.externalId!);
  if (!post) {
    console.error(`[launch] blog asset #${asset.id}: linked blog_posts row ${asset.externalId} not found — skipping.`);
    return null;
  }
  if (post.siteId == null) {
    console.error(`[launch] blog asset #${asset.id}: blog post #${post.id} has no siteId — skipping.`);
    return null;
  }

  setPublishState(post.siteId, post.id, "published");

  const site = db.select({ name: schema.sites.name }).from(schema.sites).where(eq(schema.sites.id, post.siteId)).get();
  return {
    kind: "blog",
    title: asset.title,
    where: site ? `published to the live site (${site.name})` : "published to the live site",
  };
}

/**
 * Report one email asset as queued — never sends (see this file's header
 * comment for why). Confirms the linked email_campaigns row still exists so
 * the label stays honest (e.g. an operator who deleted or already manually
 * sent it from /campaigns before clicking Launch); a vanished row is
 * skipped entirely rather than claiming a draft that no longer exists.
 */
function queueEmail(asset: CampaignAsset): LaunchItem | null {
  const record = getEmailCampaign(asset.externalId!);
  if (!record) {
    console.error(`[launch] email asset #${asset.id}: linked email_campaigns row ${asset.externalId} not found — skipping.`);
    return null;
  }
  const where =
    record.status === "draft"
      ? "email draft ready to send in Email campaigns"
      : `email campaign is "${record.status}" in Email campaigns`;
  return { kind: "email", title: asset.title, where, externalId: record.id };
}

/** Report one social asset as queued for manual posting — no DB round-trip needed (nothing about a carousel_sets row can invalidate this label). */
function queueSocial(asset: CampaignAsset): LaunchItem {
  return {
    kind: "social",
    title: asset.title,
    where: "designed in Content Studio, ready to schedule (schedule_social_post)",
    externalId: asset.externalId,
  };
}

/** Report one static-ad set (3 versions per product) as ready in Content Studio — never spends ad budget automatically on launch. */
function queueAdCreative(asset: CampaignAsset): LaunchItem {
  return {
    kind: "ad_copy",
    title: asset.title,
    where: "3 static ads designed in Content Studio, ready to launch in Ads",
    externalId: asset.externalId,
  };
}

/**
 * Resolve a clinic photo URL stored on a Google Business post (`/sites/...` or
 * `https://...`) into a publicly fetchable HTTPS URL for Google's servers.
 */
function resolvePublicGoogleImageUrl(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  const clean = imageUrl.trim();
  if (!clean) return null;
  if (/^https:\/\//i.test(clean)) return clean;
  if (clean.startsWith("/")) {
    const base = getAppBaseUrl();
    if (/^https:\/\//i.test(base)) return `${base}${clean}`;
  }
  return null;
}

/**
 * Publish one campaign Google Business Profile post to Google Search & Maps
 * and record `publishedUrl` + `publishedAt` back onto the asset JSON body.
 */
export async function publishGooglePostAsset(
  asset: CampaignAsset,
  campaign: { slug: string; startsOn: string | null; endsOn: string | null },
  tenantId: number,
): Promise<{ ok: true; publishedUrl: string } | { ok: false; error: string }> {
  const parsed = parseGooglePostBody(asset.body);
  if (!parsed) return { ok: false, error: "Google Business post copy could not be read." };
  if (!isGoogleProfileConnected(tenantId)) {
    return {
      ok: false,
      error: "Connect Google Business Profile first (Settings > Integrations > Google).",
    };
  }
  const landingUrl = await getCampaignLandingUrl(campaign.slug).catch(() => null);
  const ctaUrl = landingUrl && /^https:\/\//i.test(landingUrl) ? landingUrl : null;
  const imageUrl = resolvePublicGoogleImageUrl(parsed.imageUrl);

  try {
    const ref = await postCampaignToGoogle(tenantId, {
      topicType: parsed.topicType,
      title: parsed.title,
      summary: parsed.summary,
      ctaType: parsed.ctaType,
      ctaUrl,
      imageUrl,
      startsOn: campaign.startsOn,
      endsOn: campaign.endsOn,
      terms: parsed.terms || null,
    });
    const updated = {
      ...parsed,
      publishedUrl: ref,
      publishedAt: new Date().toISOString(),
    };
    updateAssetBody(asset.id, JSON.stringify(updated));
    return { ok: true, publishedUrl: ref };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not publish to Google Business Profile.",
    };
  }
}

/**
 * Launch a "ready" campaign: publish what can honestly publish (blog, Google
 * Business Profile post when connected), queue what can't yet (email, social,
 * static ads), surface the live landing page's URL (if the campaign has an
 * approved one) and skip the rest, then flip the campaign to "active".
 */
export async function launchCampaign(campaignId: number, tenantId?: number): Promise<LaunchResult> {
  const campaign = getCampaign(campaignId);
  if (!campaign) throw new Error(`No campaign with id ${campaignId}.`);
  if (campaign.status !== "ready") throw new CampaignNotReadyError(campaign.status);

  const published: LaunchItem[] = [];
  const queued: LaunchItem[] = [];

  const assets = listAssets(campaignId);

  for (const asset of assets) {
    const action = launchActionFor(asset);
    if (action === "skip") continue;

    try {
      if (action === "publish") {
        // Only "blog" resolves to "publish" today (see launchActionFor).
        const item = publishBlog(asset);
        if (item) published.push(item);
      } else {
        const item =
          asset.kind === "email"
            ? queueEmail(asset)
            : asset.kind === "ad_copy"
              ? queueAdCreative(asset)
              : queueSocial(asset);
        if (item) queued.push(item);
      }
    } catch (err) {
      console.error(`[launch] asset #${asset.id} (${asset.kind}) failed unexpectedly — leaving it out of the summary:`, err);
    }
  }

  // Landing page (Slice 2 Task 4): never goes through launchActionFor above
  // (always "skip" there — see this file's header comment) because it never
  // materialises to an external row. Surfaced here directly instead, once,
  // from the campaign's own assets: reuse the SAME render gate the public
  // route checks (findApprovedLandingAsset — campaign.status is already
  // "ready" here, one of the two statuses that gate allows) so this summary
  // line only ever appears when a visitor hitting the URL would actually see
  // the page. Never lets a landing-URL resolution hiccup fail the launch —
  // the rest of the campaign already published/queued for real above.
  const landingAsset = findApprovedLandingAsset(campaign.status, assets);
  if (landingAsset) {
    try {
      const url = await getCampaignLandingUrl(campaign.slug);
      if (url) {
        published.push({ kind: "landing_page", title: landingAsset.title, where: `landing page live at ${url}` });
      } else {
        // No site to host it on. This used to be omitted from the summary
        // on the grounds that there was no honest URL to report — but the
        // silence read as success, and the operator was told the campaign
        // was live while its landing page had nowhere to exist. Saying so is
        // the honest version of having nothing to say.
        published.push({
          kind: "landing_page",
          title: landingAsset.title,
          where:
            "NOT live — this business has no website in the system, so there is nowhere to host the landing page. Add one under CMS, Sites, then relaunch.",
        });
      }
    } catch (err) {
      console.error(`[launch] campaign #${campaignId}: failed to resolve the landing page URL — omitting it from the summary:`, err);
    }
  }

  // Dedicated Google Business Profile post: publish directly to Google Search
  // & Maps when GBP is connected, otherwise report honestly in `queued` so the
  // operator can connect Google and publish with one click from the campaign hub.
  for (const gp of assets) {
    if (gp.kind !== "google_post" || gp.status !== "approved") continue;
    const parsed = parseGooglePostBody(gp.body);
    if (!parsed) continue;
    if (parsed.publishedUrl) {
      published.push({
        kind: "google_post",
        title: gp.title,
        where: "published on Google Business Profile",
      });
      continue;
    }
    if (tenantId != null && isGoogleProfileConnected(tenantId)) {
      const res = await publishGooglePostAsset(gp, campaign, tenantId);
      if (res.ok) {
        published.push({
          kind: "google_post",
          title: gp.title,
          where: "published to Google Business Profile",
        });
      } else {
        console.error(`[launch] google_post asset #${gp.id} failed to publish:`, res.error);
        queued.push({
          kind: "google_post",
          title: gp.title,
          where: `saved on the campaign page — Google publish failed (${res.error})`,
        });
      }
    } else {
      queued.push({
        kind: "google_post",
        title: gp.title,
        where: "ready to publish from the campaign page (connect Google Business Profile in Settings > Integrations > Google)",
      });
    }
  }

  setCampaignStatus(campaignId, "active");

  return { published, queued };
}
