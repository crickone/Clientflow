import "server-only";

import { slugify } from "@/lib/cms/blog";
import { generateAsset } from "@/lib/campaigns/generate";
import { materialiseAsset } from "@/lib/campaigns/materialise";
import { launchCampaign, type LaunchItem } from "@/lib/campaigns/launch";
import { pipelineForCampaign } from "@/lib/pipeline/pipelineRepo";
import { getCampaignBuildModel, campaignModelLabel } from "@/lib/campaigns/buildModel";
import { estimateCampaignTotalCents, formatCentsEur } from "@/lib/campaigns/costEstimate";
import {
  ASSET_ORDER,
  DEFAULT_ASSET_PLAN,
  addAssets,
  assetBlockedReason,
  buildCampaignAssetPlan,
  filterPlanForSites,
  getSiteAvailability,
  approveAsset,
  createCampaign,
  getAsset,
  getCampaign,
  isTerminalStatus,
  listAssets,
  listCampaigns,
  nextPendingAsset,
  setAssetDraft,
  setCampaignStatus,
} from "@/lib/campaigns/store";
import type { AssetDef, AssetKind, Campaign, CampaignAsset } from "@/lib/campaigns/store";
import { parseEmailBody, parseGooglePostBody, parseLandingBody, parseSocialBody } from "@/lib/campaigns/assetBody";
import { getCampaignScoreboard } from "@/lib/campaigns/scoreboardData";
import { campaignAdSpend } from "@/lib/campaigns/metaSpend";
import { campaignPageViews, computePanelMetrics } from "@/lib/campaigns/panelMetrics";
import { campaignFollowUpEmailsSent, getCampaignEmailMetrics } from "@/lib/campaigns/emailMetrics";
import { campaignLandingViewsAllTime } from "@/lib/dashboard/metrics/marketingQueries";
import { fenceUntrusted, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";

/**
 * Marketing-agent tools (Campaign Engine Slice 1, Tasks 3-4): the five tools
 * that drive the per-artifact campaign-kit build loop — plan a kit from a
 * brief, persist it, draft each asset one at a time, approve each one
 * (materialising it into its real home along the way), and launch once every
 * asset is approved. Wraps the EXISTING generation dispatch (`generateAsset`,
 * @/lib/campaigns/generate — itself reusing draftBlogPost/
 * generateCarouselSlides/draftCampaignEmail plus the new offer/ad_copy/
 * video_script prompts), the materialise-on-approve dispatch
 * (`materialiseAsset`, @/lib/campaigns/materialise — turns an approved
 * blog/social/email asset into a real blog_posts/carousel_sets/
 * email_campaigns DRAFT row), and the EXISTING campaign store
 * (`@/lib/campaigns/store`) — no new infrastructure here. Registered into
 * the central tool registry by `@/lib/assistant/tools` (TOOLS/executeTool/
 * WRITE_TOOLS/summarizeToolAction), exactly like tools.marketing.ts.
 *
 * `ToolContext`/`ToolResult` come from `@/lib/agents/toolKit` — the single
 * source shared by every tool file, including `@/lib/assistant/tools` itself
 * (which used to be this file's canonical copy, back when each tool file
 * carried its own structurally-identical duplicate to dodge a circular
 * import; see toolKit.ts's header for the full history). Re-exported below
 * so any existing external import of `ToolContext`/`ToolResult` from THIS
 * file keeps working unchanged.
 *
 * No local `tdb`/`resolveSite` helper (unlike tools.marketing.ts): every
 * `@/lib/campaigns/store` function reads/writes through the ambient,
 * request-scoped `db` proxy (@/lib/db) rather than an explicit per-tenant
 * connection — the same choice `@/lib/marketing/campaigns.ts` and
 * `@/lib/image/carousels.ts` make — and campaigns have no `site_id` (they're
 * tenant-wide, not per-site), so there's no resolveSite-style
 * disambiguation step to mirror. `ctx.tenantId` is still used below, as the
 * meter context's tenantId for AI spend accounting. Safe because every call
 * site that invokes executeTool for a tenant's tools (/api/assistant/chat,
 * /api/assistant/execute, /api/agents/[key]/chat) always wraps the call in
 * runWithTenant(ctx.tenantId, ...) first, so the ambient tenant is
 * guaranteed to equal ctx.tenantId. Tests must reproduce that wrapping (see
 * tools.campaign.test.ts).
 *
 * READ vs WRITE — one deliberate nuance vs. every other tool file: unlike
 * draft_blog_post/draft_carousel (which return a draft with NO persistence
 * at all), `draft_campaign_asset` DOES write a row (setAssetDraft moves the
 * asset's status "pending" -> "drafted") and is still classified as a READ
 * (absent from WRITE_TOOLS in @/lib/assistant/tools). That's intentional,
 * per the plan's Task 3 global constraint ("reads never persist beyond
 * drafted"): a "drafted" campaign_assets row never leaves the campaign's own
 * building state and has no external/public exposure — the real
 * write-approval gate is `approve_campaign_asset`, which promotes it.
 * `plan_campaign` never persists anything at all (transient in-memory
 * objects only, discarded after the call).
 *
 * Metering: every model-calling tool below (`plan_campaign`,
 * `draft_campaign_asset`) passes `{ tenantId: ctx.tenantId, agentKey:
 * "marketing" }` into `generateAsset`, which forwards it verbatim into
 * whichever underlying generator/meteredCreate call it dispatches to — same
 * agentKey the rest of the Marketing agent's tools use, so the Agents page's
 * per-agent spend breakdown stays meaningful.
 */
export type { ToolContext, ToolResult };

const ASSET_KIND_SET = new Set<string>(ASSET_ORDER);

/** Human label for a materialised external record — used only to phrase approve_campaign_asset's result string. */
const EXTERNAL_KIND_LABEL: Record<NonNullable<CampaignAsset["externalKind"]>, string> = {
  blog_post: "blog post",
  carousel_set: "carousel",
  email_campaign: "email campaign",
  ad_creative: "static ad set (3 versions)",
};

/** Validate + coerce a model-supplied `assets` array into AssetDef[], or an error message. Unknown kinds are rejected rather than silently dropped or defaulted. */
function normalizeAssetDefs(raw: unknown[]): AssetDef[] | { error: string } {
  const out: AssetDef[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = (raw[i] ?? {}) as Record<string, unknown>;
    const kind = String(item.kind || "");
    if (!ASSET_KIND_SET.has(kind)) {
      return { error: `assets[${i}].kind "${kind}" must be one of: ${ASSET_ORDER.join(", ")}.` };
    }
    const title = String(item.title || "").trim() || kind;
    const sortOrderArg = Number(item.sortOrder);
    const sortOrder = Number.isFinite(sortOrderArg) ? sortOrderArg : i;
    out.push({ kind: kind as AssetKind, title, sortOrder });
  }
  return out;
}

// ─── Tool schemas (what the model sees) ──────────────────────────────────────

export const CAMPAIGN_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "plan_campaign",
    description:
      "Plan a new seasonal campaign kit from a brief: proposes a name/season/dates and GENERATES a real, house-rule-guarded core offer, plus the asset build plan (one offer, one landing page, one blog post, 3 social posts -- two carousels and one single image, say which in each title -- one dedicated Google Business Profile post for Search & Maps, 3 emails, 3 dedicated static ads PER product promoted in the campaign — separate from organic social posts — and one video script). Pass every distinct product/service/package in `products` so each gets its own 3 static ads. Returns ONLY a plan — it does NOT save anything. Show the plan to the operator for Approve/Go-again before calling create_campaign.",
    inputSchema: {
      type: "object",
      properties: {
        brief: {
          type: "string",
          description:
            "What the campaign should be about — the season/theme/goal and any specifics for the offer (e.g. 'a summer transformation offer for new leads, running to June 30th').",
        },
        name: { type: "string", description: "Campaign name, e.g. 'Summer Shape Up 2026'. If omitted, propose one." },
        season: { type: "string", description: "e.g. 'Summer 2026'. Optional." },
        startsOn: { type: "string", description: "YYYY-MM-DD. Optional." },
        endsOn: { type: "string", description: "YYYY-MM-DD. Optional." },
        products: {
          type: "array",
          items: { type: "string" },
          description:
            "Distinct products, services, or packages this campaign promotes (e.g. ['Hands-on massage', 'Hyperbaric oxygen', 'Infrared sauna']). Each product gets its own set of 3 dedicated static ads (never shared with organic social posts). Omit or pass one item for a single-offer campaign.",
        },
      },
      required: ["brief"],
    },
    category: "content",
    stepLabel: "Planning the campaign",
    run: (ctx, input) => planCampaignTool(ctx, input),
  }),
  defineTool({
    name: "create_campaign",
    description:
      "Persist a campaign and seed its asset plan. Call this ONLY after the operator has approved the plan from plan_campaign (or asked to trim it). The offer asset is saved as an immediate draft of the given offer text (ready for Approve/Go-again); every other asset starts pending, built one at a time via draft_campaign_asset.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Campaign name." },
        season: { type: "string", description: "Optional." },
        startsOn: { type: "string", description: "YYYY-MM-DD. Optional." },
        endsOn: { type: "string", description: "YYYY-MM-DD. Optional." },
        offer: { type: "string", description: "The approved offer text — normally plan_campaign's `offer` verbatim." },
        assets: {
          type: "array",
          description:
            "The asset plan to seed — normally plan_campaign's `assets` verbatim, or trimmed if the operator asked to drop some. Defaults to the standard 12-asset plan (offer, landing page, blog post, 3 social posts: two carousels + one single image, Google Business post, 3 emails, 3 static ads, video script) if omitted. A social asset whose title contains the word single is made as a single-image post; any other is a carousel. Each ad_copy asset generates 3 dedicated static ads in Content Studio on approval — put one ad_copy asset per product/service in multi-product campaigns (titled 'Static ads — <Product> (3 versions)').",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: [...ASSET_ORDER] },
              title: { type: "string" },
              sortOrder: { type: "integer", description: "Build order, 0-based. Defaults to the array position if omitted." },
            },
            required: ["kind", "title"],
          },
        },
      },
      required: ["name", "offer"],
    },
    category: "content",
    stepLabel: "Creating the campaign",
    write: { label: "Create campaign", summarize: ({ v, input }) => { const assetCount = Array.isArray(input.assets) ? input.assets.length : 0; return `Create campaign "${v("name") || "Untitled"}"${assetCount ? ` and ${assetCount} asset${assetCount === 1 ? "" : "s"}` : ""}`; } },
    run: (ctx, input) => createCampaignTool(ctx, input),
  }),
  // A read: it persists a "drafted" row, but never beyond that until
  // approve_campaign_asset.
  defineTool({
    name: "draft_campaign_asset",
    description:
      "Generate (or regenerate, with a tweak) ONE campaign asset's draft content — the next step in building a campaign kit one artifact at a time. Saves the draft to the asset, but this is NOT the operator's approval — show it in chat and only call approve_campaign_asset once they explicitly approve THAT asset.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer" },
        assetId: { type: "integer", description: "The asset's id — see the campaign's nextAsset from create_campaign/approve_campaign_asset." },
        tweak: { type: "string", description: "Optional one-line instruction to change this draft on a 'Go again' (e.g. 'make it punchier')." },
      },
      required: ["campaignId", "assetId"],
    },
    category: "content",
    stepLabel: "Drafting the next asset",
    run: (ctx, input) => draftCampaignAssetTool(ctx, input),
  }),
  defineTool({
    name: "approve_campaign_asset",
    description:
      "Approve a campaign asset's current draft. ONLY call this after the operator has explicitly approved what draft_campaign_asset showed them for THAT asset — never batch-approve, never approve without an explicit go-ahead. When every asset in the campaign is approved, the campaign becomes ready to launch.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer" },
        assetId: { type: "integer" },
        assetTitle: {
          type: "string",
          description: "Optional — this asset's title (e.g. from draft_campaign_asset's own result), purely so the operator sees a clear confirmation card.",
        },
        campaignName: { type: "string", description: "Optional — the campaign's name, purely for the confirmation card." },
      },
      required: ["campaignId", "assetId"],
    },
    category: "content",
    stepLabel: "Saving the asset",
    write: { label: "Approve campaign asset", summarize: ({ v }) => { const assetLabel = v("assetTitle") || `asset #${v("assetId") || "?"}`; return `Approve the ${assetLabel}${v("campaignName") ? ` for "${v("campaignName")}"` : ""}`; } },
    run: (ctx, input) => approveCampaignAssetTool(ctx, input),
  }),
  defineTool({
    name: "get_campaign",
    description:
      "Look up a campaign and every asset in it: its id, status, and what each asset says (offer text, landing page headline, email subjects, post captions), with each asset's id. Read only. Find it by id, or by name when you don't have the id (never ask the operator for an id). Use it to check drafts before proposing launch_campaign, or to pick a campaign back up.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer", description: "The campaign's id, if you have it." },
        name: { type: "string", description: "Or part of the campaign's name, if you don't have the id. Leave both out to list recent campaigns with their ids." },
      },
    },
    category: "content",
    stepLabel: "Checking the campaign",
    run: (ctx, input) => getCampaignTool(ctx, input),
  }),
  defineTool({
    name: "get_campaign_results",
    description:
      "How a campaign is doing, with the same figures its campaign page shows: page views, leads (enquiries on its board), sales, converts, cash collected, MRR (shown beside cash, never added in), ad spend (Meta, read from the ad account, plus other spend typed in by hand), CAC, ROAS (cash collected / ad spend), cost per lead, and its emails' sends, opens and clicks. Read only. Find it by id, or by name when you don't have the id.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer", description: "The campaign's id, if you have it." },
        name: { type: "string", description: "Or part of the campaign's name, if you don't have the id. Leave both out to list recent campaigns with their ids." },
      },
    },
    category: "content",
    stepLabel: "Reading the campaign results",
    run: (ctx, input) => getCampaignResultsTool(ctx, input),
  }),
  defineTool({
    name: "launch_campaign",
    description:
      "Launch a campaign once every asset is approved (status 'ready'). Only call this when the operator explicitly asks to launch/go live.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: { type: "integer" },
        campaignName: { type: "string", description: "Optional — the campaign's name, purely for the confirmation card." },
      },
      required: ["campaignId"],
    },
    category: "content",
    stepLabel: "Launching the campaign",
    write: { label: "Launch campaign", summarize: ({ v }) => `Launch ${v("campaignName") ? `"${v("campaignName")}"` : `campaign #${v("campaignId") || "?"}`}` },
    run: (ctx, input) => launchCampaignTool(ctx, input),
  }),
];

// ─── Executors ───────────────────────────────────────────────────────────────

/** A short, readable line of what an asset says, from its stored draft. */
function assetPreview(a: CampaignAsset): string {
  const raw = (a.body ?? "").trim();
  if (!raw) return "(not drafted yet)";
  if (a.kind === "landing_page") {
    const b = parseLandingBody(raw);
    if (b)
      return [
        `Headline: ${b.headline}`,
        b.subhead && `Subhead: ${b.subhead}`,
        b.benefits.length && `Benefits: ${b.benefits.map((x) => x.title).join("; ")}`,
        b.bullets.length && `Good to know: ${b.bullets.slice(0, 6).join("; ")}`,
        b.faqs.length && `Questions: ${b.faqs.map((x) => x.q).join("; ")}`,
      ]
        .filter(Boolean)
        .join(" / ");
  }
  if (a.kind === "email") {
    const b = parseEmailBody(raw);
    if (b) return `Subject: ${b.subject} / ${b.content.replace(/\s+/g, " ").slice(0, 400)}`;
  }
  if (a.kind === "social") {
    const b = parseSocialBody(raw);
    if (b) return `Caption: ${b.caption.replace(/\s+/g, " ").slice(0, 200)} / ${b.slides.length} slides`;
  }
  if (a.kind === "google_post") {
    const b = parseGooglePostBody(raw);
    if (b) {
      return `[Google ${b.topicType === "OFFER" ? "Offer" : "Update"}] ${b.title ? `${b.title} / ` : ""}${b.summary.replace(/\s+/g, " ").slice(0, 260)}${b.publishedUrl ? " (published)" : ""}`;
    }
  }
  return raw.replace(/\s+/g, " ").slice(0, 500);
}

/**
 * The campaign a tool call names: by id, else by part of its name. When the
 * name matches none or several (or neither is given), the recent campaigns
 * come back as the tool's result instead, so Adonis can pick one by id.
 */
function resolveCampaignId(input: Record<string, unknown>): number | ToolResult {
  const campaignId = Number(input.campaignId);
  if (campaignId) return campaignId;
  const name = String(input.name ?? "").trim().toLowerCase();
  const all = listCampaigns();
  const matches = name ? all.filter((c) => c.name.toLowerCase().includes(name)) : [];
  if (matches.length === 1) return matches[0].id;
  const shown = (matches.length ? matches : all).slice(0, 15);
  return {
    text: JSON.stringify({
      result: matches.length > 1 ? `${matches.length} campaigns match "${input.name}". Pick one by id.` : name ? `No campaign matches "${input.name}". These are the recent ones.` : "Recent campaigns.",
      campaigns: shown.map((c) => ({ id: c.id, name: c.name, status: c.status, startsOn: c.startsOn, endsOn: c.endsOn })),
    }),
  };
}

/** READ — a campaign and what each of its assets says, so Adonis can check its own drafts. */
export function getCampaignTool(_ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const resolved = resolveCampaignId(input);
  if (typeof resolved !== "number") return resolved;
  const campaignId = resolved;
  const campaign = getCampaign(campaignId);
  if (!campaign) return { text: JSON.stringify({ error: `No campaign with id ${campaignId}.` }) };
  const assets = listAssets(campaignId);
  return {
    text: JSON.stringify({
      campaign: { id: campaign.id, name: campaign.name, status: campaign.status, startsOn: campaign.startsOn, endsOn: campaign.endsOn, offer: campaign.offer },
      assets: assets.map((a) => ({ id: a.id, kind: a.kind, title: a.title, status: a.status, says: assetPreview(a) })),
    }),
  };
}

const eur = (cents: number | null): number | null => (cents === null ? null : Math.round(cents) / 100);

/**
 * READ — a campaign's results, the figures its page (/marketing/campaigns/[id])
 * and the campaigns list show, from the same functions: getCampaignScoreboard
 * (leads, sales, converts, cash, MRR, CAC, ROAS = cash / ad spend),
 * campaignAdSpend (Meta + other), campaignPageViews over landingViewsAllTime,
 * getCampaignEmailMetrics and campaignFollowUpEmailsSent. Fenced as
 * untrusted content like the other read tools: the campaign name is typed
 * by people and metaNote can carry Meta's own error text.
 */
export async function getCampaignResultsTool(_ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const resolved = resolveCampaignId(input);
  if (typeof resolved !== "number") return resolved;
  const campaign = getCampaign(resolved);
  if (!campaign) return { text: JSON.stringify({ error: `No campaign with id ${resolved}.` }) };

  const assets = listAssets(campaign.id);
  const buildCents = estimateCampaignTotalCents(assets, await getCampaignBuildModel());
  const [score, spend] = await Promise.all([getCampaignScoreboard(campaign, buildCents), campaignAdSpend(campaign)]);
  const pageViews = campaignPageViews({ tracked: campaignLandingViewsAllTime(campaign), legacy: campaign.landingViews });
  const derived = computePanelMetrics({
    leads: score.leads,
    sales: score.sales,
    adSpendCents: score.adSpendCents,
    upfrontCashCents: score.upfrontCashCents,
    landingViews: pageViews,
  });

  return {
    text: fenceUntrusted(JSON.stringify({
      campaign: { id: campaign.id, name: campaign.name, status: campaign.status, startsOn: campaign.startsOn, endsOn: campaign.endsOn },
      pageViews,
      leads: score.leads,
      sales: score.sales,
      converts: score.converts,
      conversionRatePct: score.conversionRatePct,
      cashCollectedEur: eur(score.upfrontCashCents),
      mrrEur: eur(score.mrrCents),
      adSpend: {
        totalEur: eur(spend.totalCents),
        metaEur: eur(spend.metaCents),
        metaAds: spend.metaAds,
        otherEur: eur(spend.otherCents),
        metaNote: spend.metaNote,
      },
      cacEur: eur(score.cacCents),
      roas: score.roas,
      paidForItself: score.cfaCovered,
      costPerLeadEur: eur(derived.costPerLeadCents),
      revenuePerSaleEur: eur(derived.revenuePerSaleCents),
      viewToLeadPct: derived.viewToLeadPct,
      email: getCampaignEmailMetrics(assets),
      followUpEmailsSent: campaignFollowUpEmailsSent(campaign),
      aiBuildCostEur: eur(buildCents),
      notes:
        "ROAS = cash collected / ad spend; null when there is no ad spend. MRR is shown beside cash and never added in. " +
        "Sales are paid offer orders plus won leads with no order. email is null until a campaign email has been sent.",
    })),
  };
}

/**
 * READ — plans a campaign kit from a brief: proposes name/season/dates and
 * GENERATES a real offer via generateAsset's "offer" branch (which reads the
 * tenant's Marketing Brain + venue voice through getBusinessContext(), and
 * restates the house-rules clause in its own prompt — see
 * @/lib/campaigns/prompts). The operator's brief rides in as `tweak`:
 * generateAsset's last parameter is exactly "extra instruction for this
 * draft", which is what a brief is at plan time (there's no saved offer yet
 * for it to riff on). Performs NO persistence — nothing is saved until
 * create_campaign.
 */
export async function planCampaignTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const brief = String(input.brief || "").trim();
  if (!brief) return { text: JSON.stringify({ error: "brief is required." }) };

  const name = input.name != null ? String(input.name).trim() : "";
  const season = input.season != null ? String(input.season).trim() : "";
  const startsOn = input.startsOn != null ? String(input.startsOn).trim() : "";
  const endsOn = input.endsOn != null ? String(input.endsOn).trim() : "";
  const draftName = name || "New campaign";

  // Transient (never persisted) Campaign/CampaignAsset shapes — just enough
  // for generateAsset's "offer" branch, which only reads asset.title and
  // campaign.{name,season,startsOn,endsOn,offer} (see prompts.ts's
  // campaignContextLines). Every other field is a placeholder that branch
  // never touches.
  const now = new Date();
  const transientCampaign: Campaign = {
    offerAccessKey: null,
    id: 0,
    name: draftName,
    slug: "",
    season: season || null,
    startsOn: startsOn || null,
    endsOn: endsOn || null,
    offer: "",
    adSpendCents: 0,
    landingViews: 0,
    status: "building",
    createdAt: now,
    updatedAt: now,
  };
  const transientOfferAsset: CampaignAsset = {
    id: 0,
    campaignId: 0,
    kind: "offer",
    title: "Offer",
    body: "",
    sortOrder: 0,
    status: "pending",
    externalKind: null,
    externalId: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const { body: offer } = await generateAsset(
      transientOfferAsset,
      transientCampaign,
      { tenantId: ctx.tenantId, agentKey: "marketing" },
      brief,
    );

    // Cost estimate (Campaign Engine Slice 4, Task 4) — purely informational,
    // never gates the plan: the tenant's chosen build model (buildModel.ts)
    // priced against the standard 11-asset plan via the pure estimator
    // (costEstimate.ts). Surfaced both as structured fields (estimateCents/
    // modelLabel, for any future UI consumer of this tool result) and folded
    // into `result`'s own text, since that's the one line the model reliably
    // relays to the operator when it shows the plan.
    // Some assets are pages on one of the tenant's websites, so a tenant
    // with no site cannot have them. Drop them from the PROPOSED plan rather
    // than letting the operator approve a kit containing an artifact that
    // would be built, approved and then quietly have nowhere to live.
    const products = Array.isArray(input.products)
      ? input.products.map((p) => String(p ?? "").trim()).filter(Boolean)
      : [];
    const basePlan = buildCampaignAssetPlan(products);
    const { assets: plannedAssets, dropped } = filterPlanForSites(
      basePlan,
      await getSiteAvailability(),
    );
    const droppedLine = dropped.length
      ? ` Left out of this plan: ${dropped.map((d) => `${d.title} — ${d.reason}`).join(" ")} Tell the operator this plainly; do not offer to build them anyway.`
      : "";

    const buildModel = await getCampaignBuildModel();
    const modelLabel = campaignModelLabel(buildModel);
    const estimateCents = estimateCampaignTotalCents(plannedAssets, buildModel);
    const estimateLine = `Estimated build cost for the full kit of ${plannedAssets.length} assets: about ${formatCentsEur(estimateCents)} (fewer assets cost less) — writing every asset on ${modelLabel} plus designing the social posts (a designed carousel is roughly EUR1, a single image roughly EUR0.35) and dedicated static ad sets (roughly EUR1.40 per product for 3 static ads in 3 sizes); redoing a post or asset adds to it. Your own replies in this chat are metered separately (roughly 10-15c each). Quote this figure and that breakdown; never call it the whole cost.`;

    return {
      text: JSON.stringify({
        result: `Plan prepared — nothing has been saved. Show it to the operator; once they approve (trimming \`assets\` first if they want fewer), call create_campaign with this exact shape. ${estimateLine}${droppedLine}`,
        name: draftName,
        season: season || null,
        startsOn: startsOn || null,
        endsOn: endsOn || null,
        offer,
        assets: plannedAssets,
        dropped,
        estimateCents,
        modelLabel,
      }),
    };
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Failed to plan the campaign." }) };
  }
}

/** WRITE — persist a campaign + its asset plan. Call ONLY after the operator has approved plan_campaign's output. */
export async function createCampaignTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const name = String(input.name || "").trim();
  if (!name) return { text: JSON.stringify({ error: "name is required." }) };

  // `offer` is schema-required (steers the model to always pass the
  // already-approved plan's offer) but not runtime-fatal if somehow blank:
  // the campaign row still has its own DB default (""), it's just that the
  // offer asset below is left "pending" instead of pre-seeded — there's
  // nothing to seed it with.
  const offer = input.offer != null ? String(input.offer).trim() : "";
  const season = input.season != null ? String(input.season).trim() || null : null;
  const startsOn = input.startsOn != null ? String(input.startsOn).trim() || null : null;
  const endsOn = input.endsOn != null ? String(input.endsOn).trim() || null : null;

  let assetDefs: AssetDef[] = DEFAULT_ASSET_PLAN;
  if (Array.isArray(input.assets) && input.assets.length > 0) {
    const normalized = normalizeAssetDefs(input.assets);
    if (!Array.isArray(normalized)) return { text: JSON.stringify({ error: normalized.error }) };
    assetDefs = normalized;
  }

  // The same gate plan_campaign applies, enforced again here because the plan
  // is only a suggestion: the model can pass its own `assets` array. Seeding
  // an asset that can never be built would be worse than dropping it, because
  // a campaign only becomes ready once EVERY asset is approved — one
  // permanently unbuildable asset would leave the campaign unlaunchable with
  // nothing to show for it.
  const { assets: buildable, dropped } = filterPlanForSites(assetDefs, await getSiteAvailability());
  if (buildable.length === 0) {
    return {
      text: JSON.stringify({
        error: `Nothing in this campaign can be built: ${dropped.map((d) => d.reason).join(" ")}`,
      }),
    };
  }
  assetDefs = buildable;

  // Deterministic, no random/timestamp suffix. A slug another campaign
  // already has is numbered (-2, -3, ...) by createCampaign; the reply reads
  // the slug back from the created row.
  const slug = slugify(name) || "campaign";

  const campaign = createCampaign({ name, slug, season, startsOn, endsOn, offer });
  const assets = addAssets(campaign.id, assetDefs);
  const droppedLine = dropped.length
    ? ` Not included: ${dropped.map((d) => `${d.title} — ${d.reason}`).join(" ")} Say so plainly rather than letting the operator assume it was built.`
    : "";

  // Pre-seed the offer asset (kind "offer") with the already-generated,
  // already-shown offer text, moving it straight to "drafted" — so its first
  // card in chat is Approve/Go-again like every other asset, instead of
  // forcing a redundant regeneration of an offer the operator already saw
  // and approved at the plan step.
  if (offer) {
    const offerAsset = assets.find((a) => a.kind === "offer");
    if (offerAsset) setAssetDraft(offerAsset.id, { title: offerAsset.title || "Offer", body: offer });
  }

  const freshAssets = listAssets(campaign.id);
  const nextAsset = nextPendingAsset(freshAssets);

  return {
    text: JSON.stringify({
      result: `Created campaign "${name}" with ${assets.length} asset${assets.length === 1 ? "" : "s"}.${droppedLine}`,
      campaignId: campaign.id,
      slug: campaign.slug,
      dropped,
      nextAsset,
    }),
  };
}

/**
 * READ — generate (or regenerate, with `tweak`) ONE asset's draft content and
 * save it (status -> "drafted"). See this file's header comment for why this
 * DOES persist a row yet is still a READ, not a WRITE_TOOLS entry.
 */
export async function draftCampaignAssetTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const campaignId = Number(input.campaignId);
  const assetId = Number(input.assetId);
  if (!campaignId) return { text: JSON.stringify({ error: "campaignId is required." }) };
  if (!assetId) return { text: JSON.stringify({ error: "assetId is required." }) };

  const campaign = getCampaign(campaignId);
  if (!campaign) return { text: JSON.stringify({ error: `No campaign with id ${campaignId}.` }) };
  if (isTerminalStatus(campaign.status)) {
    return { text: JSON.stringify({ error: `Campaign "${campaign.name}" is ${campaign.status} — no further changes.` }) };
  }

  const asset = getAsset(assetId);
  if (!asset) return { text: JSON.stringify({ error: `No asset with id ${assetId}.` }) };
  if (asset.campaignId !== campaignId) {
    return { text: JSON.stringify({ error: `Asset ${assetId} does not belong to campaign ${campaignId}.` }) };
  }
  if (asset.status === "approved") {
    return {
      text: JSON.stringify({
        error: `"${asset.title}" is already approved and can't be regenerated. Edit it in its home (the blog/social/email draft it was saved to), or start a fresh campaign.`,
      }),
    };
  }

  // Refuse rather than generate something that cannot exist. This catches
  // assets seeded before the tenant's sites changed, and campaigns created
  // before this gate existed — the plan and create steps stop new ones, but
  // an asset already sitting in the database would otherwise still be drafted,
  // approved, and reported as done with nowhere to live.
  const blocked = assetBlockedReason(asset.kind, await getSiteAvailability());
  if (blocked) {
    return {
      text: JSON.stringify({
        error: `"${asset.title}" cannot be built: ${blocked}`,
        remedy: "site_required",
      }),
    };
  }

  const tweak = input.tweak != null ? String(input.tweak).trim() || undefined : undefined;

  try {
    const draft = await generateAsset(asset, campaign, { tenantId: ctx.tenantId, agentKey: "marketing" }, tweak);
    setAssetDraft(asset.id, draft);

    return {
      text: JSON.stringify({
        result: `Draft prepared for "${draft.title}" — this is NOT approved yet. Show it to the operator and only call approve_campaign_asset once they approve it (or call draft_campaign_asset again with a tweak for "Go again").`,
        campaignId,
        assetId: asset.id,
        kind: asset.kind,
        title: draft.title,
        body: draft.body,
      }),
    };
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Failed to draft this asset." }) };
  }
}

/**
 * WRITE — approve an asset's current draft. Before flipping status, tries to
 * materialise it into its real home (blog_posts / carousel_sets /
 * email_campaigns, as a DRAFT — see @/lib/campaigns/materialise) and records
 * the link via approveAsset's optional externalKind/externalId; offer/
 * ad_copy/video_script have no external home and stay on the asset itself.
 * materialiseAsset never throws (it logs and returns null on any failure —
 * an unparseable stored body, an unresolvable site, an unexpected DB error),
 * so a materialisation hiccup never blocks the approval itself. When every
 * asset in the campaign is approved, the campaign moves to "ready".
 */
export function approveCampaignAssetTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const campaignId = Number(input.campaignId);
  const assetId = Number(input.assetId);
  if (!campaignId) return { text: JSON.stringify({ error: "campaignId is required." }) };
  if (!assetId) return { text: JSON.stringify({ error: "assetId is required." }) };

  const campaign = getCampaign(campaignId);
  if (!campaign) return { text: JSON.stringify({ error: `No campaign with id ${campaignId}.` }) };
  if (isTerminalStatus(campaign.status)) {
    return { text: JSON.stringify({ error: `Campaign "${campaign.name}" is ${campaign.status} — no further changes.` }) };
  }

  const asset = getAsset(assetId);
  if (!asset) return { text: JSON.stringify({ error: `No asset with id ${assetId}.` }) };
  if (asset.campaignId !== campaignId) {
    return { text: JSON.stringify({ error: `Asset ${assetId} does not belong to campaign ${campaignId}.` }) };
  }
  if (asset.status === "pending") {
    return { text: JSON.stringify({ error: `"${asset.title}" hasn't been drafted yet — call draft_campaign_asset first.` }) };
  }

  // Idempotent: never re-materialise an already-approved asset (would duplicate
  // the real record + re-spend AI money on image generation).
  if (asset.status === "approved") {
    // `remaining` is already the FULL CampaignAsset row (same nextPendingAsset
    // call the normal path below uses) — return it verbatim rather than
    // reshaping it down to {id,kind,title}. Task 6 review caught that the
    // earlier narrowed version made this the ONE path where `nextAsset`
    // doesn't match the normal path's shape, forcing every client-side
    // consumer to treat sortOrder/status as possibly-absent. Returning the
    // same shape both paths return removes that footgun at the source (the
    // chat UI's progress-strip model still tolerates a narrow nextAsset
    // defensively — see campaignProgress.ts — but no longer needs to for
    // THIS path).
    const remaining = nextPendingAsset(listAssets(campaignId));
    return {
      text: JSON.stringify({
        result: `"${asset.title}" is already approved — no changes made.`,
        campaignId,
        assetId: asset.id,
        approved: true,
        alreadyApproved: true,
        externalKind: asset.externalKind ?? null,
        externalId: asset.externalId ?? null,
        nextAsset: remaining,
        campaignStatus: campaign.status,
      }),
    };
  }

  const materialised = materialiseAsset(asset, campaign, ctx.tenantId);
  approveAsset(asset.id, materialised ?? undefined);

  const assets = listAssets(campaignId);
  const nextAsset = nextPendingAsset(assets);
  if (!nextAsset) setCampaignStatus(campaignId, "ready");

  const campaignStatus = nextAsset ? campaign.status : "ready";
  const savedNote = materialised ? ` Saved as a draft ${EXTERNAL_KIND_LABEL[materialised.externalKind]}.` : "";

  return {
    text: JSON.stringify({
      result: nextAsset
        ? `Approved "${asset.title}".${savedNote} Next up: "${nextAsset.title}".`
        : `Approved "${asset.title}".${savedNote} Every asset in "${campaign.name}" is now approved. The campaign is ready to launch.`,
      campaignId,
      assetId: asset.id,
      approved: true,
      externalKind: materialised?.externalKind ?? null,
      externalId: materialised?.externalId ?? null,
      nextAsset,
      campaignStatus,
    }),
  };
}

/**
 * WRITE — launch a campaign once every asset is approved (status "ready").
 * Delegates the actual per-asset work to @/lib/campaigns/launch's
 * `launchCampaign` — blog publishes for real (siteId re-derived from the
 * linked blog_posts row), email/social are queued for the operator rather
 * than auto-sent/auto-posted (see that module's header comment for exactly
 * why) — then flips the campaign to "active". The result text reports
 * ONLY what `launchCampaign` actually reports back: never claims a
 * publish/send that didn't happen.
 */
/**
 * A first-cut timetable for what launch queued, in Irish local time:
 * announce on the start date, proof half-way, last chance two days before
 * the end; posts spread across the window at midday. Dates the campaign
 * does not have fall back to tomorrow onwards. Suggestions only -- the
 * operator approves each one when the agent schedules it.
 */
function suggestSchedule(
  campaign: Campaign,
  queued: LaunchItem[],
): { emails: { emailCampaignId: number; title: string; when: string }[]; posts: { postId: number; title: string; when: string }[] } {
  const day = 86_400_000;
  const startOf = (iso: string | null | undefined, fallbackOffsetDays: number): number => {
    const d = iso ? new Date(`${iso}T00:00:00`) : null;
    return d && Number.isFinite(d.getTime()) ? d.getTime() : Date.now() + fallbackOffsetDays * day;
  };
  const start = Math.max(startOf(campaign.startsOn, 1), Date.now() + day);
  const end = Math.max(startOf(campaign.endsOn, 15), start + 3 * day);
  const local = (ms: number, hour: number) => {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}T${String(hour).padStart(2, "0")}:00`;
  };
  const emails = queued.filter((q) => q.kind === "email" && q.externalId != null);
  const posts = queued.filter((q) => q.kind === "social" && q.externalId != null);
  const emailTimes = [start, start + Math.floor((end - start) / 2), end - 2 * day];
  const postTimes = posts.map((_, i) => start + Math.floor(((end - start) * (i + 1)) / (posts.length + 1)));
  return {
    emails: emails.map((e, i) => ({ emailCampaignId: e.externalId!, title: e.title, when: local(emailTimes[Math.min(i, emailTimes.length - 1)], 9) })),
    posts: posts.map((p, i) => ({ postId: p.externalId!, title: p.title, when: local(postTimes[i], 12) })),
  };
}

export async function launchCampaignTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const campaignId = Number(input.campaignId);
  if (!campaignId) return { text: JSON.stringify({ error: "campaignId is required." }) };

  const campaign = getCampaign(campaignId);
  if (!campaign) return { text: JSON.stringify({ error: `No campaign with id ${campaignId}.` }) };
  if (campaign.status !== "ready") {
    return {
      text: JSON.stringify({
        error: `"${campaign.name}" isn't ready to launch yet (status: ${campaign.status}) — approve every asset first.`,
      }),
    };
  }

  try {
    const { published, queued } = await launchCampaign(campaignId, ctx.tenantId);

    const parts: string[] = [];
    if (published.length) {
      parts.push(`${published.length} published (${published.map((p) => p.title).join(", ")})`);
    }
    if (queued.length) {
      parts.push(`${queued.length} queued for manual follow-up (${queued.map((q) => q.title).join(", ")})`);
    }
    const summary = parts.length > 0 ? parts.join("; ") : "nothing to publish or queue (no asset had a materialised link)";

    return {
      text: JSON.stringify({
        result: `Launched "${campaign.name}": ${summary}.`,
        campaignId,
        status: "active",
        published,
        queued,
        // The next step, spelled out: every queued email and post carries
        // its id, and a proposed time for each. The operator approves the
        // times; each schedule call is its own approval card.
        suggestedSchedule: suggestSchedule(campaign, queued),
        pipeline: pipelineForCampaign(campaignId) ? `/leads?pipeline=${pipelineForCampaign(campaignId)!.id}` : null,
        next: "Show the suggested dates and times. When the operator approves them (or gives their own), call schedule_email_campaign for each email and schedule_social_post for each post. The nurture sequence for sign-ups is on by default (Automations > Campaign sign-up).",
      }),
    };
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Failed to launch this campaign." }) };
  }
}
