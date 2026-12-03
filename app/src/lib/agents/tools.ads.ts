import "server-only";

import {
  addAdsToCampaign,
  addLibraryVideoAdToAdSet,
  createAdDraft,
  getAdCampaign,
  launchAdCampaign,
  linkMetaCampaign,
  listCampaignAdsLive,
  setAdSetsEndDate,
  setAdSetsOptimisation,
  setMetaStatus,
  listAdCampaigns,
  refreshAdInsights,
  searchAdCities,
  searchAdInterests,
  setAdCampaignStatus,
  setAdCampaignPlatforms,
  setAdSetBudget,
  setCampaignBudget,
  updateAdDraft,
} from "@/lib/ads/service";
import { libraryFilePath, listLibraryAssets } from "@/lib/image/library";
import { probe } from "@/lib/video/ffmpeg";
import { OBJECTIVES, PLATFORM_LABEL, PLATFORMS, conversionDefaultNote, platformsOf, totalDailyBudget, usesCampaignBudget, validateSpec, type AdSpec, type CampaignSpec, type Platforms } from "@/lib/ads/spec";
import { metaUncountedEvents } from "@/lib/facebook/capi";
import { listAdAccounts } from "@/lib/facebook/grants";
import { getAdsOverview } from "@/lib/ads/accountInsights";
import { offerPagesForAds, voucherStoreUrlForAds } from "@/lib/ads/pageData";
import { AD_GOALS, parseBrief, versionCount } from "@/lib/ads/adCopy";
import { createAdCreative, listAdCreatives, queueImageAd } from "@/lib/ads/creatives";
import { titleFrom } from "@/lib/content-studio/title";
import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";
import { listCarousels } from "@/lib/image/carousels";
import { fenceUntrusted, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { AD_SET_OPTIMISATIONS, AD_SET_OPTIMISATION_LABEL, cleanMetaIds, isAdSetOptimisation, type MetaLevel, type MetaStatusChange } from "@/lib/ads/controlsModel";
import { campaignIdForSpec } from "@/lib/ads/campaignLink";
import { getCampaign } from "@/lib/campaigns/store";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { formatDublin, parseWhen } from "@/lib/agents/tools.schedule";

/**
 * Adonis's ads tools (the ads manager, lib/ads). Reads run freely: listing
 * campaigns, searching audiences, pulling results. Every write goes through
 * the approval gate (each has a `write`): saving a draft, launching, pausing /
 * resuming / archiving, changing a budget, adding an ad to a campaign
 * (live ones included), adding a library video ad to any ad set by its Meta
 * id (add_video_ad_to_ad_set, Ads Manager campaigns too), changing where a campaign shows and linking a Meta
 * campaign to a marketing campaign (link_ad_campaign). Launching,
 * resuming, a budget change and an ad added to a live campaign spend the
 * business's money on its own ad account.
 */

const AD_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    creative: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["design", "library", "library_video"],
          description:
            "Where the picture comes from. 'library' = the business's own photos from the Content Studio photo library (list_ad_campaigns 'libraryPhotos'), used exactly as uploaded: one photo makes a single-image ad, 2-10 make a carousel. Use 'library' whenever the operator has uploaded their own ad images. 'library_video' = a video the business made and uploaded (list_ad_campaigns 'libraryVideos', or the video #id in an attachment line), run exactly as uploaded with format 'single'. 'design' (default) = a Content Studio ad design (designId).",
        },
        imageAssetIds: {
          type: "array",
          items: { type: "integer" },
          description: "For source 'library': the photo ids (list_ad_campaigns 'libraryPhotos'), in order, 1-10.",
        },
        videoAssetId: {
          type: "integer",
          description: "For source 'library_video': the video's id (list_ad_campaigns 'libraryVideos', or the number after 'video #' in the attachment line).",
        },
        designId: {
          type: "integer",
          description:
            "For source 'design': the picture: a version of a Content Studio AD (list_ad_campaigns 'ads', each version's designId, with format 'single' and that version's own texts and cta). Make one with create_ad when none fits. 'socialPosts' designs were written for organic posts (they can say things like 'link in bio') and are NOT ads: use one only if the operator explicitly asks.",
        },
        format: { type: "string", enum: ["single", "carousel"] },
        primaryText: { type: "string" },
        headline: { type: "string" },
        description: { type: "string" },
        cta: { type: "string", enum: ["LEARN_MORE", "BOOK_NOW", "SIGN_UP", "CONTACT_US", "GET_OFFER", "SHOP_NOW", "MESSAGE_PAGE", "APPLY_NOW", "SUBSCRIBE"] },
        linkUrl: { type: "string", description: "https link; required for traffic, awareness and engagement." },
      },
      required: ["format", "primaryText", "headline", "cta"],
    },
  },
  required: ["name", "creative"],
} as const;

const SPEC_SCHEMA = {
  type: "object",
  description:
    "The whole campaign plan. One campaign, one or more ad sets (each with its own dates and audience, and its own daily budget unless the campaign has a campaignBudget), each holding one or more ads.",
  properties: {
    name: { type: "string" },
    objective: { type: "string", enum: [...OBJECTIVES] },
    messageDestination: { type: "string", enum: ["messenger", "instagram"], description: "For objective 'messages': which inbox the ad opens." },
    conversionEvent: {
      type: "string",
      enum: ["PURCHASE", "INITIATED_CHECKOUT", "CONTENT_VIEW"],
      description:
        "For objective 'sales' (ads to an offer page OR the business's online gift voucher store at /vouchers, measured by the Pixel): what Meta optimises for. PURCHASE once the page sells a few a week; INITIATED_CHECKOUT or CONTENT_VIEW give Meta more to learn from while sales are few. Every ad's linkUrl must be an offer page (list_ad_campaigns 'offerPages') or the business's voucher store (list_ad_campaigns 'voucherStoreUrl'). 'website_leads' always optimises for Lead. Leave it out to get the business default: CONTENT_VIEW while Meta is not counting the business's checkout or purchase events (list_ad_campaigns 'metaNotCounting', with 'conversionNote' to tell the operator), else PURCHASE. Meta does not allow changing it once the ad sets are published, so agree it before launch.",
    },
    campaignBudget: {
      type: "number",
      description:
        "One daily budget for the whole campaign (major units, per day) that Meta shares across the ad sets. When set, leave each ad set's dailyBudget at 0. Omit it to give each ad set its own dailyBudget.",
    },
    platforms: {
      type: "string",
      enum: [...PLATFORMS],
      description: "Where the ads show: 'both' (default; Meta places them across Facebook and Instagram), 'facebook' (Facebook only) or 'instagram' (Instagram only).",
    },
    leadForm: {
      type: "object",
      description: "Required for objective 'leads': the instant form.",
      properties: {
        name: { type: "string" },
        headline: { type: "string", description: "One-line intro at the top of the form." },
        fields: { type: "array", items: { type: "string", enum: ["FULL_NAME", "EMAIL", "PHONE"] } },
        privacyPolicyUrl: { type: "string", description: "The business's privacy policy, https." },
        thankYouUrl: { type: "string", description: "The business's website, https." },
      },
      required: ["name", "headline", "fields", "privacyPolicyUrl", "thankYouUrl"],
    },
    adSets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          dailyBudget: { type: "number", description: "Major units of the ad account's currency per day, 1-1000. Leave at 0 when the campaign has a campaignBudget." },
          startAt: { type: "string", description: "ISO datetime, optional (default: at launch)." },
          endAt: { type: "string", description: "ISO datetime, optional (default: until paused)." },
          audience: {
            type: "object",
            properties: {
              locations: {
                type: "array",
                description: "Cities with a radius (key from search_ad_audience type 'city') or whole countries.",
                items: {
                  type: "object",
                  properties: {
                    kind: { type: "string", enum: ["city", "country"] },
                    key: { type: "string" },
                    code: { type: "string", description: "Country code, e.g. IE." },
                    name: { type: "string" },
                    radiusKm: { type: "number" },
                  },
                  required: ["kind", "name"],
                },
              },
              ageMin: { type: "integer" },
              ageMax: { type: "integer" },
              genders: { type: "array", items: { type: "string", enum: ["male", "female"] } },
              interests: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } },
              advantageAudience: {
                type: "boolean",
                description: "Advantage+ audience lets Meta reach beyond the ages and interests set. Default false: these are local businesses that want their area and age range kept strict. True only if the operator asks for it.",
              },
              retarget: {
                type: "string",
                enum: ["viewed_offer", "started_checkout"],
                description: "Retargeting (uses the Pixel): only people who viewed an offer, or started a checkout, in the last 30 days and did not buy. Omit for everyone in the locations. Needs a few hundred such visitors before Meta will deliver.",
              },
              excludeClients: { type: "boolean", description: "Leave out the business's existing clients (uploaded to Meta hashed). Good for offers meant for new customers." },
            },
            required: ["locations", "ageMin", "ageMax", "genders", "interests", "advantageAudience"],
          },
          ads: {
            type: "array",
            items: AD_SCHEMA as unknown as Record<string, unknown>,
          },
        },
        required: ["name", "audience", "ads"],
      },
    },
  },
  required: ["name", "objective", "adSets"],
} as const;

export const ADS_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "list_ad_campaigns",
    description:
      "List the business's Facebook/Instagram ad campaigns (status, daily budget, spend and results), the connected ad accounts, the Content Studio ad designs, the business's own photo library (libraryPhotos, usable directly as ad images with creative.source 'library'), its own videos (libraryVideos: finished videos the operator uploaded or attached in the chat, usable directly as video ads with creative.source 'library_video' or add_video_ad_to_ad_set), and offerPages: campaign pages a Sales ad can link to. Every offerPage is live now with working Buy buttons (a 'ready' campaign's page is public); the campaign does not need launching first.",
    inputSchema: { type: "object", properties: {} },
    category: "ads",
    stepLabel: "Checking the ad campaigns",
    run: (ctx) => listAdCampaignsTool(ctx),
  }),
  defineTool({
    name: "search_ad_audience",
    description: "Look up Meta targeting ids: interests (e.g. 'yoga') or towns/cities (e.g. 'Clonmel') to use in an ad set's audience.",
    inputSchema: {
      type: "object",
      properties: { type: { type: "string", enum: ["interest", "city"] }, query: { type: "string" } },
      required: ["type", "query"],
    },
    category: "ads",
    stepLabel: "Searching the audience",
    run: (ctx, input) => searchAdAudienceTool(ctx, input),
  }),
  defineTool({
    name: "get_ad_account_performance",
    description:
      "Every campaign on the business's ad account with Meta's numbers for a period, INCLUDING campaigns made in Meta Ads Manager: spend, people reached, impressions, link clicks, click rate, results (leads, conversations, link clicks... by objective) and cost per result, plus account totals. Use this for 'how are my ads doing'.",
    inputSchema: {
      type: "object",
      properties: { range: { type: "string", enum: ["7d", "30d", "this_month", "last_month", "max"], description: "Default 30d." } },
    },
    category: "ads",
    stepLabel: "Checking the ads",
    run: (ctx, input) => getAdAccountPerformanceTool(ctx, input),
  }),
  defineTool({
    name: "get_ad_results",
    description: "Pull a launched ad campaign's latest spend and results from Meta (spend, results, cost per result, reach, per ad set).",
    inputSchema: { type: "object", properties: { campaignId: { type: "integer" } }, required: ["campaignId"] },
    category: "ads",
    stepLabel: "Reading the ad results",
    run: (ctx, input) => getAdResultsTool(ctx, input),
  }),
  defineTool({
    name: "draft_ad_campaign",
    description:
      "Save an ad campaign plan as a DRAFT in the ads manager (nothing goes to Meta and nothing spends). Pass campaignId to replace an existing draft. Show the operator the plan (objective, audience, daily budget, ad copy) before calling. House rules for ad copy: no money-back guarantees, no free consults, no prices, no made-up claims.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer", description: "An existing draft to replace; omit for a new one." },
        adAccountId: { type: "string", description: "act_... from list_ad_campaigns; defaults to the first connected ad account." },
        marketingCampaignId: {
          type: "integer",
          description:
            "The marketing campaign (id from get_campaign) these ads are part of. Optional: set automatically when every ad links to one campaign's page. Pass it for lead-form ads, so their leads go on that campaign's board and their spend shows on its page. Pass null to clear a saved link.",
        },
        spec: SPEC_SCHEMA as unknown as Record<string, unknown>,
      },
      required: ["spec"],
    },
    category: "ads",
    write: { label: "Save ad campaign draft", summarize: ({ v, input }) => { const spec = (input.spec ?? {}) as { name?: string; objective?: string; platforms?: string; adSets?: Array<{ dailyBudget?: number }>; campaignBudget?: number | null }; const total = Number(spec.campaignBudget) > 0 ? Number(spec.campaignBudget) : (spec.adSets ?? []).reduce((s, a) => s + (Number(a.dailyBudget) || 0), 0); const where = spec.platforms === "facebook" ? ", Facebook only" : spec.platforms === "instagram" ? ", Instagram only" : spec.objective ? ", Facebook and Instagram" : ""; return `Save the ad campaign draft ${spec.name ? `"${spec.name}"` : v("campaignId") ? `#${v("campaignId")}` : "(untitled)"}${spec.objective ? ` (${spec.objective})` : ""}${where}${total ? `, ${total} a day once launched` : ""}`; } },
    run: (ctx, input) => draftAdCampaignTool(ctx, input),
  }),
  defineTool({
    name: "launch_ad_campaign",
    description:
      "Launch a draft ad campaign on Meta, on the platforms its plan names (Facebook and Instagram, Facebook only, or Instagram only). It goes live immediately and spends up to its total daily budget from the business's ad account. Only when the operator has explicitly asked to launch it.",
    inputSchema: { type: "object", properties: { campaignId: { type: "integer" } }, required: ["campaignId"] },
    category: "ads",
    write: { label: "Launch ad campaign", summarize: ({ v }) => `Launch ad campaign #${v("campaignId") || "?"} on Meta (starts spending)`, chatOnly: true },
    run: (ctx, input) => launchAdCampaignTool(ctx, input),
  }),
  defineTool({
    name: "set_ad_campaign_status",
    description: "Pause, resume or archive a launched ad campaign. Resuming starts spending again.",
    inputSchema: {
      type: "object",
      properties: { campaignId: { type: "integer" }, status: { type: "string", enum: ["active", "paused", "archived"] } },
      required: ["campaignId", "status"],
    },
    category: "ads",
    write: { label: "Change ad campaign status", summarize: ({ v }) => `${v("status") === "active" ? "Resume (starts spending)" : v("status") === "archived" ? "Archive" : "Pause"} ad campaign #${v("campaignId") || "?"}` },
    run: (ctx, input) => setAdCampaignStatusTool(ctx, input),
  }),
  defineTool({
    name: "create_ad",
    description:
      "Make a NEW image ad in Content Studio, the same as Content Studio > New ad: 1 to 5 versions (default 3) with different angles, each with its own main text, headline and button, designed in the brand's style in a feed size and a Stories/Reels size. For 'four variations' make ONE ad with versions 4, not two ads. Runs in the background for a few minutes. Do NOT ask the operator to check back: when it finishes, this chat resumes by itself with a message saying it is ready, and you then show the versions by proposing draft_ad_campaign or add_ad_to_campaign (the approval card previews each ad). Costs AI usage. Same copy house rules: no money-back guarantees, no free consults, no prices, no made-up claims.",
    inputSchema: {
      type: "object",
      properties: {
        offer: { type: "string", description: "What the ad is for, in a sentence or two: the service, offer or event, and anything it must say." },
        audience: { type: "string", description: "Who it is for, in plain words. Optional." },
        goal: { type: "string", enum: [...AD_GOALS], description: "bookings, leads (instant form), messages, website or awareness. Sets the button." },
        linkUrl: { type: "string", description: "https link the button opens, for bookings or website goals. Optional." },
        versions: { type: "integer", description: "How many versions, 1 to 5. Default 3." },
      },
      required: ["offer", "goal"],
    },
    category: "ads",
    write: { label: "Make a new ad", summarize: ({ v }) => `Make a new image ad in Content Studio${v("versions") ? ` with ${v("versions")} versions` : ""}${v("goal") ? ` (${v("goal")})` : ""}${v("offer") ? `: ${String(v("offer")).slice(0, 80)}` : ""}` },
    run: (ctx, input) => createAdTool(ctx, input),
  }),
  defineTool({
    name: "add_ad_to_campaign",
    description:
      "Add one ad to an ad set of an existing AdonisAgent campaign (campaignId from list_ad_campaigns): an image ad, or a video ad from the library (creative.source 'library_video' with videoAssetId). For a campaign made in Meta Ads Manager use add_video_ad_to_ad_set instead. On a draft it joins the plan. On a LIVE or paused campaign it is created on Meta straight away inside that ad set and, once Meta approves it, shows and spends from that ad set's existing budget. Show the operator the ad (design, texts, button) first. Same copy house rules as draft_ad_campaign.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer" },
        adSetIndex: { type: "integer", description: "0-based, in the order list_ad_campaigns shows. Default 0." },
        ad: AD_SCHEMA as unknown as Record<string, unknown>,
      },
      required: ["campaignId", "ad"],
    },
    category: "ads",
    write: { label: "Add an ad to a campaign", summarize: ({ v, input }) => { const ad = (input.ad ?? {}) as { name?: string }; return `Add the ad ${ad.name ? `"${ad.name}"` : "(unnamed)"} to ad set ${Number(v("adSetIndex") || 0) + 1} of ad campaign #${v("campaignId") || "?"} (on a live campaign it runs once Meta approves it)`; }, chatOnly: true },
    run: (ctx, input) => addAdToCampaignTool(ctx, input),
  }),
  // A library video into any ad set by Meta id (Ads Manager campaigns too):
  // live at once, spends once Meta approves it.
  defineTool({
    name: "add_video_ad_to_ad_set",
    description:
      "Add a video ad, using a video from the business's library (libraryVideos, or the video #id in an attachment line), to an ad set by its Meta id. Works for ANY campaign on the business's ad account, including ones made in Meta Ads Manager (get the ad set and ad ids from list_campaign_ads). For 'like the existing ones', pass copyFromAdId: an ad in the same campaign whose link, button (its instant form or Messenger destination too), main text, headline, description, url tags and Pixel tracking are copied, with the video swapped in. Any of primaryText, headline, description, linkUrl or cta given replaces the copied one. The ad is created on Meta straight away and, once Meta approves it, shows and spends from that ad set's existing budget. Meta takes a few minutes to process a large video; that waiting is done for you. For several ad sets (e.g. one per gender), call it once per ad set.",
    inputSchema: {
      type: "object",
      properties: {
        adSetId: { type: "string", description: "The Meta ad set id (list_campaign_ads metaAdSetId)." },
        videoAssetId: { type: "integer", description: "The library video id." },
        name: { type: "string", description: "The new ad's name, e.g. 'Black Friday video'." },
        copyFromAdId: { type: "string", description: "Meta id of an ad in the same campaign to copy the link, button, texts and tracking from (list_campaign_ads metaAdId)." },
        primaryText: { type: "string" },
        headline: { type: "string" },
        description: { type: "string" },
        linkUrl: { type: "string", description: "https link the button opens." },
        cta: { type: "string", enum: ["LEARN_MORE", "BOOK_NOW", "SIGN_UP", "CONTACT_US", "GET_OFFER", "SHOP_NOW", "MESSAGE_PAGE", "APPLY_NOW", "SUBSCRIBE"] },
        adSetName: { type: "string", description: "The ad set's name, for the approval card." },
        copyFromAdName: { type: "string", description: "The copied ad's name, for the approval card." },
        videoName: { type: "string", description: "The video's name, for the approval card." },
      },
      required: ["adSetId", "videoAssetId", "name"],
    },
    category: "ads",
    write: { label: "Add a video ad", summarize: ({ v }) => { const set = v("adSetName") ? `"${v("adSetName")}"` : `#${v("adSetId") || "?"}`; const from = v("copyFromAdName") ? `"${v("copyFromAdName")}"` : v("copyFromAdId") ? `#${v("copyFromAdId")}` : ""; return `Add video ad ${v("name") ? `"${v("name")}"` : "(unnamed)"} to ad set ${set}${from ? ` (copies link, button and text from ${from})` : ""}; it runs once Meta approves it and spends from that ad set's budget`; }, chatOnly: true },
    run: (ctx, input) => addVideoAdToAdSetTool(ctx, input),
  }),
  defineTool({
    name: "set_ad_placements",
    description:
      "Change where a campaign's ads show: 'both' (Facebook and Instagram), 'facebook' (Facebook only) or 'instagram' (Instagram only). Works on drafts and on live or paused campaigns (every ad set is updated on Meta).",
    inputSchema: {
      type: "object",
      properties: { campaignId: { type: "integer" }, platforms: { type: "string", enum: [...PLATFORMS] } },
      required: ["campaignId", "platforms"],
    },
    category: "ads",
    write: { label: "Change where ads show", summarize: ({ v }) => `Show ad campaign #${v("campaignId") || "?"} on ${v("platforms") === "facebook" ? "Facebook only" : v("platforms") === "instagram" ? "Instagram only" : v("platforms") === "both" ? "Facebook and Instagram" : "?"}` },
    run: (ctx, input) => setAdPlacementsTool(ctx, input),
  }),
  defineTool({
    name: "list_campaign_ads",
    description:
      "Every ad set and every single ad in one campaign, live from Meta: Meta ids, names, status (running, paused, in review, rejected), daily budgets, start and end dates, and each ad's lifetime spend, impressions, link clicks and results. Works for AdonisAgent campaigns (campaignId) and for campaigns made in Meta Ads Manager (metaCampaignId, from get_ad_account_performance). Call it before changing single ads or ad sets, to get their ids.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer", description: "An AdonisAgent campaign id (list_ad_campaigns)." },
        metaCampaignId: { type: "string", description: "A Meta campaign id, for a campaign made in Meta Ads Manager." },
      },
    },
    category: "ads",
    run: (ctx, input) => listCampaignAdsTool(ctx, input),
  }),
  defineTool({
    name: "set_ads_status",
    description:
      "Pause, resume or delete single ads, whole ad sets, or campaigns on Meta, by their Meta ids from list_campaign_ads (or get_ad_account_performance for campaigns). Works on any campaign on the business's ad account, including ones made in Meta Ads Manager. Several ids of the same level go in one call, so the operator approves once. Resuming starts spending again. Deleting cannot be undone on Meta; prefer paused unless the operator asks to delete. In an AdonisAgent campaign a deleted ad or ad set also leaves the saved plan.",
    inputSchema: {
      type: "object",
      properties: {
        level: { type: "string", enum: ["ad", "ad_set", "campaign"] },
        ids: { type: "array", items: { type: "string" }, description: "Meta ids, all of the same level, at most 50." },
        status: { type: "string", enum: ["active", "paused", "deleted"] },
        names: { type: "array", items: { type: "string" }, description: "The same objects' names, in the same order, for the approval card." },
      },
      required: ["level", "ids", "status"],
    },
    category: "ads",
    write: { label: "Change ads on Meta", summarize: ({ v, input }) => { const ids = Array.isArray(input.ids) ? input.ids : []; const names = Array.isArray(input.names) ? input.names.map(String).filter(Boolean) : []; const level = v("level"); const noun = level === "ad_set" ? "ad set" : level === "campaign" ? "campaign" : "ad"; const n = ids.length; const verb = v("status") === "active" ? "Resume (starts spending)" : v("status") === "deleted" ? "Delete (cannot be undone)" : "Pause"; const list = names.length ? `: ${names.slice(0, 6).map((x: string) => `"${x}"`).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}` : ""; return `${verb} ${n} ${noun}${n === 1 ? "" : "s"} on Meta${list}`; } },
    run: (ctx, input) => setAdsStatusTool(ctx, input),
  }),
  defineTool({
    name: "set_ad_end_date",
    description:
      "Move the end date of one or more ad sets on Meta (Meta ids from list_campaign_ads), e.g. to run a sale longer. The date must be in the future. This changes only the ads; a sale's offer dates on the campaign page are separate.",
    inputSchema: {
      type: "object",
      properties: {
        adSetIds: { type: "array", items: { type: "string" } },
        endAt: { type: "string", description: "ISO date and time with offset, e.g. 2026-12-07T23:59:00+00:00 (Irish time)." },
        names: { type: "array", items: { type: "string" }, description: "The ad sets' names, same order, for the approval card." },
      },
      required: ["adSetIds", "endAt"],
    },
    category: "ads",
    write: { label: "Change ad end date", summarize: ({ v, input }) => { const n = Array.isArray(input.adSetIds) ? input.adSetIds.length : 0; const names = Array.isArray(input.names) ? input.names.map(String).filter(Boolean) : []; const when = parseWhen(v("endAt")); return `End ${n} ad set${n === 1 ? "" : "s"}${names.length ? ` (${names.slice(0, 4).map((x: string) => `"${x}"`).join(", ")}${names.length > 4 ? " and more" : ""})` : ""} on ${when ? formatDublin(when.getTime()) : v("endAt") || "?"}`; } },
    run: (ctx, input) => setAdEndDateTool(ctx, input),
  }),
  defineTool({
    name: "set_ad_set_conversion_event",
    description:
      "Change what one or more UNPUBLISHED ad sets optimise for on Meta (Meta ids from list_campaign_ads). Meta does not allow it on an ad set that is published (active, paused, or has ever delivered): the tool refuses those before calling Meta, and the way forward is new ad sets with the same ads, optimising for the new event, saved as a draft (draft_ad_campaign). Pixel events (view_content, initiate_checkout, purchase, lead, complete_registration, add_to_cart) keep the ad set's Pixel and settings and change only the event. landing_page_views and link_clicks change the optimisation goal; Meta allows those for some campaign objectives only and may refuse them on a Sales campaign. Budgets and ads are not changed; Meta's delivery re-learns. Works for any campaign on the business's ad account, including ones made in Meta Ads Manager.",
    inputSchema: {
      type: "object",
      properties: {
        adSetIds: { type: "array", items: { type: "string" }, description: "Meta ad set ids, at most 50." },
        event: { type: "string", enum: [...AD_SET_OPTIMISATIONS] },
        names: { type: "array", items: { type: "string" }, description: "The ad sets' names, same order, for the approval card." },
      },
      required: ["adSetIds", "event"],
    },
    category: "ads",
    write: { label: "Change what ad sets optimise for", summarize: ({ v, input }) => { const n = Array.isArray(input.adSetIds) ? input.adSetIds.length : 0; const names = Array.isArray(input.names) ? input.names.map(String).filter(Boolean) : []; const ev = String(v("event") || ""); const to = isAdSetOptimisation(ev) ? AD_SET_OPTIMISATION_LABEL[ev] : ev || "?"; const list = names.length ? `: ${names.slice(0, 6).map((x: string) => `"${x}"`).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""}` : ""; return `Change what ${n} ad set${n === 1 ? "" : "s"} optimise${n === 1 ? "s" : ""} for to ${to}${list} (Meta re-learns; budgets and ads unchanged)`; } },
    run: (ctx, input) => setAdSetConversionEventTool(ctx, input),
  }),
  defineTool({
    name: "link_ad_campaign",
    description:
      "Make a Meta campaign part of a marketing campaign, so its lead-form leads land on that campaign's board and its ad spend counts on the campaign page. Works for any campaign on the business's ad account, launched here or made in Meta Ads Manager (Meta ids from list_campaign_ads or get_ad_account_performance; marketing campaign ids from get_campaign). Pass campaignId to link, or unlink true to unlink (exactly one of them). It applies to leads that come in after it is saved. Changes nothing on Meta.",
    inputSchema: {
      type: "object",
      properties: {
        metaCampaignId: { type: "string", description: "The Meta campaign id." },
        campaignId: { type: "integer", description: "The marketing campaign id to link to. Leave out when unlinking." },
        unlink: { type: "boolean", description: "True to unlink the Meta campaign from its marketing campaign. Do not pass campaignId with it." },
        metaCampaignName: { type: "string", description: "The Meta campaign's name, for the approval card." },
        campaignName: { type: "string", description: "The marketing campaign's name, for the approval card." },
      },
      required: ["metaCampaignId"],
    },
    category: "ads",
    write: { label: "Link Meta campaign to a campaign", summarize: ({ v, input }) => { const meta = v("metaCampaignName") ? `"${v("metaCampaignName")}"` : `#${v("metaCampaignId") || "?"}`; const camp = v("campaignName") ? `"${v("campaignName")}"` : `campaign #${v("campaignId") || "?"}`; return input.unlink === true || input.campaignId === null ? `Unlink Meta campaign ${meta} from its campaign` : `Link Meta campaign ${meta} to ${camp} so its leads and spend show there`; } },
    run: (ctx, input) => linkAdCampaignTool(ctx, input),
  }),
  defineTool({
    name: "set_ad_budget",
    description: "Change a daily budget on a launched campaign. For a campaign with its own ad set budgets, it changes one ad set's budget (adSetIndex is 0-based, in the order list_ad_campaigns shows). When list_ad_campaigns shows a campaignBudget, the whole campaign shares that one budget: this changes the campaign budget and adSetIndex is ignored (pass 0).",
    inputSchema: {
      type: "object",
      properties: { campaignId: { type: "integer" }, adSetIndex: { type: "integer" }, dailyBudget: { type: "number" } },
      required: ["campaignId", "adSetIndex", "dailyBudget"],
    },
    category: "ads",
    write: { label: "Change ad budget", summarize: ({ v }) => `Set ad set ${Number(v("adSetIndex") || 0) + 1} of ad campaign #${v("campaignId") || "?"} to ${v("dailyBudget") || "?"} a day` },
    run: (ctx, input) => setAdBudgetTool(ctx, input),
  }),
];

const err = (e: unknown): ToolResult => ({ text: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) });

/** READ */
export async function listAdCampaignsTool(ctx: ToolContext): Promise<ToolResult> {
  const campaigns = listAdCampaigns().map((c) => ({
    id: c.id,
    name: c.name,
    objective: c.objective,
    status: c.status,
    showsOn: PLATFORM_LABEL[platformsOf(c.spec)],
    adAccountId: c.adAccountId,
    dailyBudget: totalDailyBudget(c.spec),
    campaignBudget: usesCampaignBudget(c.spec) ? c.spec.campaignBudget : null,
    adSets: c.spec.adSets.map((s, i) => ({ index: i, name: s.name, dailyBudget: usesCampaignBudget(c.spec) ? null : s.dailyBudget, ads: s.ads.length })),
    results: c.insights ? { spend: c.insights.spend, results: c.insights.results, label: c.insights.resultLabel, costPerResult: c.insights.costPerResult } : null,
    error: c.error,
    partOfMarketingCampaignId: c.marketingCampaignId,
  }));
  const adAccounts = listAdAccounts(ctx.tenantId).map((a) => ({ adAccountId: a.adAccountId, name: a.name, currency: a.currency, active: a.accountStatus === 1 }));
  // Content Studio ads: made for ads (ad copy, a real button, feed + Stories sizes).
  const adCreatives = listAdCreatives().filter((a) => a.kind === "image");
  const adVersionIds = new Set(adCreatives.flatMap((a) => a.versions.map((v) => v.designId)));
  const ads = adCreatives.slice(0, 20).map((a) => ({
    adId: a.id,
    name: a.name,
    goal: a.brief.goal,
    state: a.status === "writing" ? `being made (${a.stage ?? "working"})` : a.status === "failed" ? `failed: ${a.error ?? "unknown"}` : "ready",
    versions: a.versions.map((v) => ({
      designId: v.designId,
      version: v.variant,
      angle: v.copy?.angle ?? "",
      primaryText: v.copy?.primaryText ?? "",
      headline: v.copy?.headline ?? "",
      description: v.copy?.description ?? "",
      cta: v.copy?.cta ?? "LEARN_MORE",
    })),
  }));
  // Everything else is a social post design: written for organic posts, not ads.
  const socialPosts = listCarousels({ includeAdVersions: true })
    .filter((c) => c.generationStatus == null && c.slideCount > 0 && !adVersionIds.has(c.id))
    .slice(0, 30)
    .map((c) => ({ designId: c.id, name: c.name, images: c.slideCount }));
  // Campaign pages with an offer and the online gift voucher store (/vouchers): where a Sales ad leads.
  const offerPages = await offerPagesForAds().catch(() => []);
  const voucherStoreUrl = await voucherStoreUrlForAds(ctx.tenantId).catch(() => null);
  // The business's own photos (e.g. finished ad images they uploaded): usable as-is with creative.source "library".
  const libraryPhotos = listLibraryAssets()
    .filter((a: { kind?: string | null }) => a.kind !== "video" && a.kind !== "file")
    .slice(0, 40)
    .map((a: { id: number; originalName?: string | null; label?: string | null }) => ({ id: a.id, name: a.label || a.originalName || `Photo ${a.id}` }));
  // The business's own finished videos: usable as-is with creative.source "library_video" or add_video_ad_to_ad_set.
  const libraryVideos = await libraryVideosForAds();
  // Website events Meta's own counts show none of (the daily check): new
  // Sales ad sets default to View content while checkouts or purchases are
  // among them.
  const metaNotCounting = metaUncountedEvents(ctx.tenantId);
  const conversionNote = conversionDefaultNote("sales", metaNotCounting);
  return { text: fenceUntrusted(JSON.stringify({ adAccounts, campaigns, ads, socialPosts, libraryPhotos, libraryVideos, offerPages, voucherStoreUrl, metaNotCounting, conversionNote })) };
}

/** Newest first; duration (seconds) when the file can be read here. */
async function libraryVideosForAds(): Promise<Array<{ id: number; name: string; durationSeconds: number | null; width: number | null; height: number | null; sizeMb: number }>> {
  const videos = listLibraryAssets().filter((a: { kind?: string | null }) => a.kind === "video").slice(0, 20);
  // At most three ffprobe runs at once.
  const durationsOf = await mapLimit(videos, 3, (a) => videoDuration(a.filename));
  return videos.map((a, i) => ({
    id: a.id,
    name: a.label || a.originalName || `Video ${a.id}`,
    durationSeconds: durationsOf[i],
    width: a.width ?? null,
    height: a.height ?? null,
    sizeMb: Math.round((a.sizeBytes / 1024 / 1024) * 10) / 10,
  }));
}

/** `fn` over `items` with at most `limit` running at once, results in order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Library files never change, so a duration read once is kept for the process. */
const durations = new Map<string, number | null>();
async function videoDuration(filename: string): Promise<number | null> {
  if (durations.has(filename)) return durations.get(filename)!;
  let d: number | null = null;
  try {
    // ffprobe reads only the header; 15 seconds is plenty, and a stuck run is not waited on.
    const p = await Promise.race([
      probe(libraryFilePath(filename)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ffprobe timed out")), 15_000).unref()),
    ]);
    d = p.durationSeconds > 0 ? Math.round(p.durationSeconds * 10) / 10 : null;
  } catch {
    d = null;
  }
  durations.set(filename, d);
  return d;
}

/** READ */
export async function searchAdAudienceTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const q = String(input.query ?? "");
    const data = input.type === "city" ? await searchAdCities(q) : await searchAdInterests(q);
    return { text: fenceUntrusted(JSON.stringify(data)) };
  } catch (e) {
    return err(e);
  }
}

/** READ — Meta's numbers for every campaign on the ad account (lib/ads/accountInsights). */
export async function getAdAccountPerformanceTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const overview = await getAdsOverview(ctx.tenantId, typeof input.range === "string" ? input.range : null);
    if (!overview) return { text: JSON.stringify({ error: "No ad account is connected and chosen. Settings > Integrations > Facebook." }) };
    return {
      text: JSON.stringify({
        period: overview.range.label,
        accounts: overview.accounts.map((a) => ({
          name: a.name,
          currency: a.currency,
          error: a.error,
          totals: a.totals,
          leads: a.leads,
          costPerLead: a.costPerLead,
          conversations: a.conversations,
          salesFromAds: a.sales,
          revenueFromAds: a.revenue,
          returnOnAdSpend: a.returnOnSpend,
          pausedOrEndedWithNoSpend: a.quiet,
          campaigns: a.campaigns.map((c) => ({
            name: c.name,
            status: c.state,
            builtInAdonisAgent: c.builtHere,
            spend: c.numbers.spend,
            results: c.results,
            resultLabel: c.resultLabel,
            costPerResult: c.costPerResult,
            reach: c.numbers.reach,
            impressions: c.numbers.impressions,
            linkClicks: c.numbers.linkClicks,
            clickRatePct: c.numbers.ctr,
            sales: c.ours.sales,
            revenue: c.ours.revenue,
            returnOnSpend: c.ours.returnOnSpend,
            enquiriesFromThisCampaign: c.ours.leads,
          })),
        })),
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** READ (a Meta read; it only refreshes the cached numbers) */
export async function getAdResultsTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const c = await refreshAdInsights(Number(input.campaignId));
    return { text: JSON.stringify({ name: c.name, status: c.status, results: c.insights }) };
  } catch (e) {
    return err(e);
  }
}

/** WRITE — save a draft (no Meta call, no spend). */
export function draftAdCampaignTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  try {
    const spec = input.spec as CampaignSpec;
    const adAccountId = typeof input.adAccountId === "string" && input.adAccountId ? input.adAccountId : listAdAccounts(ctx.tenantId)[0]?.adAccountId;
    if (!adAccountId) return { text: JSON.stringify({ error: "No ad account is connected. Connect Facebook and tick the ad account in Settings > Integrations > Facebook." }) };
    // Part of a marketing campaign: the one named; null clears the link; key omitted, the one every ad links to (else the saved link stays).
    const marketingCampaignId =
      input.marketingCampaignId === null
        ? null
        : input.marketingCampaignId !== undefined && input.marketingCampaignId !== ""
          ? Number(input.marketingCampaignId)
          : campaignIdForSpec(spec);
    const row = input.campaignId
      ? updateAdDraft(Number(input.campaignId), { adAccountId, spec, marketingCampaignId })
      : createAdDraft({ adAccountId, spec, createdBy: "Adonis", marketingCampaignId });
    const problems = validateSpec(row.spec);
    const partOf = row.marketingCampaignId != null ? getCampaign(row.marketingCampaignId) : null;
    // The business default filled in an event the plan left out: say why.
    const defaulted = !spec.conversionEvent && row.spec.conversionEvent === "CONTENT_VIEW" ? conversionDefaultNote(row.spec.objective, metaUncountedEvents(ctx.tenantId)) : null;
    return {
      text: JSON.stringify({
        result: `Draft saved as ad campaign #${row.id}.`,
        ...(defaulted ? { optimisesFor: "View content", why: defaulted } : {}),
        partOfCampaign: partOf ? { id: partOf.id, name: partOf.name } : null,
        reviewUrl: `/marketing/ads/${row.id}`,
        stillToFix: problems,
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** WRITE — spends money. */
export async function launchAdCampaignTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const c = await launchAdCampaign(Number(input.campaignId));
    return { text: JSON.stringify({ result: `"${c.name}" is live (${PLATFORM_LABEL[platformsOf(c.spec)]}).`, url: `/marketing/ads/${c.id}` }) };
  } catch (e) {
    return err(e);
  }
}

/** WRITE */
export async function setAdCampaignStatusTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const status = input.status;
  if (status !== "active" && status !== "paused" && status !== "archived") return { text: JSON.stringify({ error: "status must be active, paused or archived." }) };
  try {
    const c = await setAdCampaignStatus(Number(input.campaignId), status);
    return { text: JSON.stringify({ result: `"${c.name}" is now ${status === "active" ? "running" : status}.` }) };
  } catch (e) {
    return err(e);
  }
}

/** WRITE — can raise spend. */
export async function setAdBudgetTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const campaignId = Number(input.campaignId);
    const existing = getAdCampaign(campaignId);
    const c = existing && usesCampaignBudget(existing.spec)
      ? await setCampaignBudget(campaignId, Number(input.dailyBudget))
      : await setAdSetBudget(campaignId, Number(input.adSetIndex), Number(input.dailyBudget));
    return { text: JSON.stringify({ result: `Budget updated on "${c.name}".` }) };
  } catch (e) {
    return err(e);
  }
}

/** WRITE — on a live campaign this spends from the ad set's budget once Meta approves the ad. */
export async function addAdToCampaignTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const ad = input.ad as AdSpec | undefined;
    if (!ad || typeof ad !== "object" || !ad.creative) return { text: JSON.stringify({ error: "ad is required (name and creative)." }) };
    const adSetIndex = input.adSetIndex === undefined ? 0 : Number(input.adSetIndex);
    const c = await addAdsToCampaign(Number(input.campaignId), adSetIndex, [{ ...ad, creative: { source: "design", ...ad.creative } }]);
    const live = c.status === "active" || c.status === "paused";
    return {
      text: JSON.stringify({
        result: live
          ? `Added to "${c.spec.adSets[adSetIndex]?.name}" in "${c.name}". Meta reviews new ads before they run, usually within a few hours.`
          : `Added to the draft "${c.name}". Nothing runs until it is launched.`,
        url: `/marketing/ads/${c.id}`,
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** WRITE: a new ad in a live ad set spends from that ad set's budget once Meta approves it. */
export async function addVideoAdToAdSetTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  try {
    const r = await addLibraryVideoAdToAdSet({
      adSetId: String(input.adSetId ?? ""),
      videoAssetId: Number(input.videoAssetId),
      name: String(input.name ?? ""),
      copyFromAdId: str(input.copyFromAdId),
      primaryText: str(input.primaryText),
      headline: str(input.headline),
      description: str(input.description),
      linkUrl: str(input.linkUrl),
      cta: str(input.cta),
    });
    if (r.alreadyThere) {
      return {
        text: JSON.stringify({
          result: `An ad named "${String(input.name ?? "").trim()}" is already in "${r.adSetName}", so nothing new was made. To add another, give it a different name.`,
          metaAdId: r.adId,
          metaAdSetId: r.adSetId,
        }),
      };
    }
    return {
      text: JSON.stringify({
        result: `Video ad "${String(input.name ?? "").trim()}" added to "${r.adSetName}"${r.copiedFrom ? ` with the link, button and text of "${r.copiedFrom.name}"` : ""}. Meta reviews new ads before they run, usually within a few hours.`,
        metaAdId: r.adId,
        metaAdSetId: r.adSetId,
        ...(r.adonisCampaignId ? { url: `/marketing/ads/${r.adonisCampaignId}` } : {}),
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** WRITE */
export async function setAdPlacementsTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const platforms = input.platforms as Platforms;
  if (!(PLATFORMS as readonly string[]).includes(platforms)) return { text: JSON.stringify({ error: "platforms must be both, facebook or instagram." }) };
  try {
    const c = await setAdCampaignPlatforms(Number(input.campaignId), platforms);
    return { text: JSON.stringify({ result: `"${c.name}" now shows on ${PLATFORM_LABEL[platforms]}.` }) };
  } catch (e) {
    return err(e);
  }
}

/** WRITE — spends AI usage; makes a Content Studio image ad in the background. */
export function createAdTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const offer = String(input.offer ?? "").trim();
  if (offer.length < 3) return { text: JSON.stringify({ error: "Say what the ad is for (offer)." }) };
  const goal = String(input.goal ?? "");
  if (!(AD_GOALS as readonly string[]).includes(goal)) return { text: JSON.stringify({ error: `goal must be one of ${AD_GOALS.join(", ")}.` }) };
  const linkUrl = String(input.linkUrl ?? "").trim();
  if (linkUrl && !/^https:\/\//i.test(linkUrl)) return { text: JSON.stringify({ error: "linkUrl must start with https://" }) };
  try {
    assertAiAllowed(ctx.tenantId);
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof AiCapError ? e.message : "AI is not available right now." }) };
  }
  const brief = parseBrief({ offer, audience: input.audience ?? "", goal, linkUrl, ...(input.versions !== undefined ? { versions: input.versions } : {}) });
  const row = createAdCreative({ name: titleFrom(brief.offer, 80) || "New ad", kind: "image", brief });
  queueImageAd(ctx.tenantId, row.id);
  return {
    text: JSON.stringify({
      result: `Making the ad in Content Studio: ${versionCount(brief)} versions, each with its own copy and button. It takes a few minutes. This chat picks up by itself when it is ready and shows you the ads to approve.`,
      adId: row.id,
      url: `/content-studio/ads/${row.id}`,
    }),
  };
}

/** READ (a Meta read): every ad set and ad in one campaign, live. */
export async function listCampaignAdsTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  try {
    const campaignId = input.campaignId === undefined || input.campaignId === null || input.campaignId === "" ? undefined : Number(input.campaignId);
    const metaCampaignId = typeof input.metaCampaignId === "string" ? input.metaCampaignId : undefined;
    const live = await listCampaignAdsLive({ campaignId, metaCampaignId });
    return { text: fenceUntrusted(JSON.stringify(live)) };
  } catch (e) {
    return err(e);
  }
}

const LEVELS: readonly MetaLevel[] = ["ad", "ad_set", "campaign"];
const CHANGES: readonly MetaStatusChange[] = ["active", "paused", "deleted"];

/** WRITE: resuming spends money; deleting cannot be undone on Meta. */
export async function setAdsStatusTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const level = input.level as MetaLevel;
  const status = input.status as MetaStatusChange;
  if (!LEVELS.includes(level)) return { text: JSON.stringify({ error: "level must be ad, ad_set or campaign." }) };
  if (!CHANGES.includes(status)) return { text: JSON.stringify({ error: "status must be active, paused or deleted." }) };
  const ids = cleanMetaIds(input.ids);
  if (!ids.ok) return { text: JSON.stringify({ error: ids.error }) };
  try {
    const r = await setMetaStatus(level, ids.ids, status);
    const verb = status === "active" ? "resumed" : status;
    return {
      text: JSON.stringify({
        result: `${r.done.length} ${verb}${r.failed.length ? `, ${r.failed.length} not changed` : ""}.`,
        changed: r.done,
        notChanged: r.failed,
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** WRITE: a later end date keeps ads spending for longer. */
export async function setAdEndDateTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const ids = cleanMetaIds(input.adSetIds);
  if (!ids.ok) return { text: JSON.stringify({ error: ids.error }) };
  try {
    const r = await setAdSetsEndDate(ids.ids, String(input.endAt ?? ""));
    return {
      text: JSON.stringify({
        result: `End date set to ${r.endsAt} on ${r.done.length} ad set${r.done.length === 1 ? "" : "s"}${r.failed.length ? `, ${r.failed.length} not changed` : ""}.`,
        changed: r.done,
        notChanged: r.failed,
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** WRITE: Meta re-learns delivery for the ad sets; budgets and ads are unchanged. */
export async function setAdSetConversionEventTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  if (!isAdSetOptimisation(input.event)) return { text: JSON.stringify({ error: `event must be one of: ${AD_SET_OPTIMISATIONS.join(", ")}.` }) };
  const ids = cleanMetaIds(input.adSetIds);
  if (!ids.ok) return { text: JSON.stringify({ error: ids.error }) };
  try {
    const r = await setAdSetsOptimisation(ids.ids, input.event);
    const to = AD_SET_OPTIMISATION_LABEL[input.event];
    return {
      text: JSON.stringify({
        result: `${r.done.length} ad set${r.done.length === 1 ? "" : "s"} now optimise for ${to}${r.failed.length ? `, ${r.failed.length} not changed` : ""}. Meta re-learns delivery.`,
        changed: r.done.map((d) => ({ ...d, change: `from ${d.from} to ${d.to}` })),
        notChanged: r.failed,
      }),
    };
  } catch (e) {
    return err(e);
  }
}

/** WRITE: changes which campaign page a Meta campaign's leads and spend count on. Nothing on Meta. */
export async function linkAdCampaignTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  // Exactly one of: a valid integer campaignId, or unlink true. campaignId null counts as unlink (a pending draft may carry it).
  const raw = input.campaignId;
  const unlinking = input.unlink === true || raw === null;
  const hasId = raw !== undefined && raw !== null && raw !== "";
  if (unlinking && hasId) return { text: JSON.stringify({ error: "Pass either campaignId to link or unlink true to unlink, not both." }) };
  if (!unlinking && !hasId) return { text: JSON.stringify({ error: "Pass campaignId to link the Meta campaign, or unlink true to unlink it." }) };
  const campaignId = unlinking ? null : Number(raw);
  if (campaignId !== null && !Number.isInteger(campaignId)) return { text: JSON.stringify({ error: "campaignId must be a marketing campaign id." }) };
  try {
    const r = await linkMetaCampaign(String(input.metaCampaignId ?? ""), campaignId);
    return {
      text: JSON.stringify({
        result: r.campaign
          ? `Meta campaign "${r.name}" is part of "${r.campaign.name}". Its new lead-form leads go on that campaign's board and its ad spend counts there.`
          : `Meta campaign "${r.name}" is no longer part of a campaign. New leads from it are not put on a campaign board.`,
        metaCampaignId: r.metaCampaignId,
        campaign: r.campaign,
      }),
    };
  } catch (e) {
    return err(e);
  }
}
