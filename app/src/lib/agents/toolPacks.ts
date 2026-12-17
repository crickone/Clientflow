import type Anthropic from "@anthropic-ai/sdk";

/**
 * Deferred specialist tool packs for the Adonis agent loop (`runAgentTurn`).
 *
 * Adonis carries 120+ tools (~30,300 serialized tokens). Sending every Meta Ads,
 * Campaign Kit, Website CMS, Video Editor, and Coaching schema on Turn 1 wastes
 * ~19,500 tokens on every routine booking/client/money question AND crowds the
 * tool list for cheaper models (DeepSeek, Qwen, Kimi).
 *
 * How this works:
 * - Core everyday tools (Map, Clients, Appointments, Classes, Memberships,
 *   Money, Messaging, Leads, General, Skills, Research) are ALWAYS sent on
 *   Turn 1 (~10.8k tokens).
 * - Five heavy specialist packs (`ads`, `campaigns`, `website`, `video_sandbox`,
 *   `coaching`) are deferred by default, UNLESS the conversation text already
 *   signals relevance (zero extra round-trip when keywords match!).
 * - One tiny read-only meta-tool (`enable_tool_pack`) lets the model unlock any
 *   remaining deferred pack mid-turn if needed; `runAgentTurn` appends those
 *   schemas to the active tool list (strictly drawn from the caller's already
 *   authorised `tools` array, so disabled/gated tools can NEVER leak in).
 *
 * Pure module — zero DB or server-only imports so it is trivially unit-tested.
 */

export type ToolPackKey = "ads" | "campaigns" | "website" | "video_sandbox" | "coaching";

export interface ToolPackSpec {
  key: ToolPackKey;
  label: string;
  summary: string;
  toolNames: ReadonlySet<string>;
  /** Matched against user/assistant conversation text to pre-load on Turn 1. */
  matchRe: RegExp;
}

export const ENABLE_TOOL_PACK_NAME = "enable_tool_pack";

export const TOOL_PACKS: readonly ToolPackSpec[] = [
  {
    key: "ads",
    label: "Ads, Reviews & Social Metrics",
    summary: "Meta/Facebook/Instagram ad campaigns, budgets, audiences, ad creatives, offers on sale, Google Business metrics/reviews, social reach, competitor intelligence.",
    toolNames: new Set([
      "list_ad_campaigns",
      "search_ad_audience",
      "get_ad_account_performance",
      "get_ad_results",
      "draft_ad_campaign",
      "launch_ad_campaign",
      "set_ad_campaign_status",
      "create_ad",
      "add_ad_to_campaign",
      "add_video_ad_to_ad_set",
      "set_ad_placements",
      "list_campaign_ads",
      "set_ads_status",
      "set_ad_end_date",
      "set_ad_set_conversion_event",
      "link_ad_campaign",
      "set_ad_budget",
      "list_campaign_offers",
      "set_offer_sale_dates",
      "set_offers_on_sale",
      "get_google_metrics",
      "list_google_reviews",
      "reply_to_google_review",
      "get_social_metrics",
      "list_competitor_intelligence",
    ]),
    matchRe:
      /\b(ads?|meta|facebook|fb|instagram|ig|roas|ctr|cpc|cpm|pixel|audience|boost|ad\s?set|creative|reach|impressions?|google\s+(review|metric|business|gbp|profile)|reviews?|competitor|social\s+(stats?|metrics?|numbers?)|sale\s+dates?|on\s+sale|discount)\b/i,
  },
  {
    key: "campaigns",
    label: "Campaign Kits, Social Posts & Blog",
    summary: "Plan/build/launch multi-asset Campaign Kits, draft/publish blog posts, carousels, social posts, and schedule email/social/blog publishing.",
    toolNames: new Set([
      "list_blog_posts",
      "draft_blog_post",
      "save_blog_post",
      "publish_blog_post",
      "draft_carousel",
      "plan_campaign",
      "create_campaign",
      "draft_campaign_asset",
      "approve_campaign_asset",
      "get_campaign",
      "get_campaign_results",
      "launch_campaign",
      "create_social_post",
      "list_social_posts",
      "export_social_posts",
      "schedule_social_post",
      "publish_social_post",
      "schedule_email_campaign",
      "schedule_blog_post",
      "cancel_scheduled_item",
      "list_schedule",
    ]),
    matchRe:
      /\b(campaign|blog|article|carousel|social\s+post|post\s+ideas?|content\s+studio|schedule\s+(post|email|blog)|scheduled|newsletter|broadcast|bulk\s+email|launch\s+campaign|publish\s+(post|blog)|caption|graphic|flyer|poster|promo|promotion|seasonal|christmas|black\s+friday|easter|mother'?s\s+day)\b/i,
  },
  {
    key: "website",
    label: "Website CMS & Landing Pages",
    summary: "List, read, edit text, replace images, create, and publish pages on the business website.",
    toolNames: new Set([
      "list_website_pages",
      "read_website_page",
      "list_website_images",
      "edit_website_text",
      "replace_website_image",
      "create_website_page",
      "publish_website_page",
    ]),
    matchRe: /\b(website|web\s?page|homepage|home\s+page|landing\s?page|cms|hero\s+image|site\s+page|seo\s+page|update\s+the\s+site|on\s+the\s+site)\b/i,
  },
  {
    key: "video_sandbox",
    label: "Video Editor & Sandbox Studio",
    summary: "Manage Content Studio video projects, studio B-roll library, AI video edits, MP4 renders, and isolated E2B cloud sandbox jobs (FFmpeg, Remotion, HyperFrames, Playwright, Python).",
    toolNames: new Set([
      "list_video_projects",
      "get_video_project",
      "list_video_library_clips",
      "create_video_project",
      "edit_video_project",
      "replan_video_project",
      "render_video_project",
      "run_sandbox_task",
    ]),
    matchRe:
      /\b(video|videos|reel|reels|b-?roll|clip|clips|cut|render|mp4|ffmpeg|remotion|hyperframes|motion\s+graphic|sandbox|microvm|playwright|screenshot|animation|animated|caption|captions|transcript|transcribe)\b/i,
  },
  {
    key: "coaching",
    label: "Nutrition & Workout Programming",
    summary: "Client nutrition lookups, food library, nutrition plans, exercise library, workout programs, and importing programs from attached files.",
    toolNames: new Set([
      "get_client_nutrition",
      "add_food",
      "create_nutrition_plan",
      "add_exercise",
      "create_workout_program",
      "assign_nutrition_plan",
      "assign_workout_program",
      "set_client_program_position",
      "update_workout_program",
      "list_workout_programs",
      "get_workout_program",
      "add_workout_program_days",
      "unassign_workout_program",
      "unassign_nutrition_plan",
      "draft_program_from_file",
      "list_squads",
      "manage_squad",
      "assign_to_squad",
      "list_gaa_events",
      "create_gaa_event",
      "update_gaa_event",
      "get_squad_availability",
      "set_team_sheet",
    ]),
    matchRe:
      /\b(workout|workouts|exercise|exercises|program|programme|programs|programmes|circuit|circuits|cardio|conditioning|shuttles?|emom|amrap|nutrition|meal|meals|macro|macros|calorie|calories|diet|food|foods|training\s+plan|coaching|spreadsheet|xlsx|csv|attached\s+file|macrocycle|mesocycle|off-?season|pre-?season|in-?season|strength|hypertrophy|gaa|hurling|camogie|football|lgfa|squad|squads|panel|fixture|fixtures|match|matches|throw-?in|team\s*sheet|lineup|starting\s*15|rsvp|availability|pitch|unassign|start\s+week|week\s+\d+)\b/i,
  },
];

const PACK_BY_KEY = new Map<ToolPackKey, ToolPackSpec>(TOOL_PACKS.map((p) => [p.key, p]));
const TOOL_TO_PACK = new Map<string, ToolPackKey>();
for (const pack of TOOL_PACKS) {
  for (const name of pack.toolNames) {
    TOOL_TO_PACK.set(name, pack.key);
  }
}

/** Minimum tool count before deferring triggers — keeps narrow specialist / test slices untouched. */
const DEFER_THRESHOLD = 40;

export function buildEnableToolPackTool(availableDeferred: readonly ToolPackKey[]): Anthropic.Tool {
  return {
    name: ENABLE_TOOL_PACK_NAME,
    description:
      "Unlock specialist tool packs on demand when the user asks for work in a deferred area. Call this first with the needed pack key(s); the unlocked tools become immediately available on the next step.",
    input_schema: {
      type: "object",
      properties: {
        packs: {
          type: "array",
          items: { type: "string", enum: [...availableDeferred] },
          description: "One or more deferred tool pack keys to enable for this conversation.",
        },
      },
      required: ["packs"],
    },
  };
}

export function detectRelevantPacks(
  messages: readonly { role: string; content: string }[],
  priorToolNames?: readonly string[],
): Set<ToolPackKey> {
  const matched = new Set<ToolPackKey>();
  // Keep any pack whose tools were already invoked earlier in the conversation.
  for (const name of priorToolNames ?? []) {
    const pk = TOOL_TO_PACK.get(name);
    if (pk) matched.add(pk);
  }
  const combined = messages.map((m) => m.content).join("\n");
  for (const pack of TOOL_PACKS) {
    if (pack.matchRe.test(combined)) {
      matched.add(pack.key);
    }
  }
  return matched;
}

export interface ToolPartition {
  /** Tools sent to the model on this turn (Core + enabled packs + optional enable_tool_pack). */
  activeTools: Anthropic.Tool[];
  /** Deferred pack keys still available to unlock from `allTools`. */
  deferredPacks: ToolPackKey[];
  /** Short system prompt addendum describing deferred packs, or "" if none deferred. */
  promptNote: string;
}

export function partitionToolsForTurn(
  allTools: readonly Anthropic.Tool[],
  enabledPacks: ReadonlySet<ToolPackKey>,
): ToolPartition {
  if (allTools.length < DEFER_THRESHOLD) {
    return { activeTools: [...allTools], deferredPacks: [], promptNote: "" };
  }

  const deferredPresent = new Set<ToolPackKey>();
  const activeTools: Anthropic.Tool[] = [];

  for (const tool of allTools) {
    const pk = TOOL_TO_PACK.get(tool.name);
    if (!pk || enabledPacks.has(pk)) {
      activeTools.push(tool);
    } else {
      deferredPresent.add(pk);
    }
  }

  const deferredPacks = TOOL_PACKS.map((p) => p.key).filter((k) => deferredPresent.has(k));
  if (deferredPacks.length === 0) {
    return { activeTools, deferredPacks: [], promptNote: "" };
  }

  activeTools.push(buildEnableToolPackTool(deferredPacks));

  const lines = deferredPacks.map((k) => {
    const spec = PACK_BY_KEY.get(k)!;
    return `- "${spec.key}" (${spec.label}): ${spec.summary}`;
  });
  const promptNote =
    "\n\n=== ADDITIONAL TOOL PACKS (load on demand) ===\n" +
    `To keep responses fast, these specialist tool packs are parked until needed. If the user's request involves any of them, call ${ENABLE_TOOL_PACK_NAME} with the pack key(s) first:\n` +
    lines.join("\n");

  return { activeTools, deferredPacks, promptNote };
}

/** Handle a model call to `enable_tool_pack`, mutating `enabledPacks` and returning a concise tool result. */
export function applyEnableToolPack(
  allTools: readonly Anthropic.Tool[],
  enabledPacks: Set<ToolPackKey>,
  input: Record<string, unknown>,
): { text: string; newlyUnlocked: string[] } {
  const raw = Array.isArray(input.packs) ? input.packs : typeof input.pack === "string" ? [input.pack] : [];
  const requested = raw.filter((v): v is ToolPackKey => typeof v === "string" && PACK_BY_KEY.has(v as ToolPackKey));
  if (requested.length === 0) {
    return {
      text: `No valid pack keys provided. Available packs: ${TOOL_PACKS.map((p) => p.key).join(", ")}.`,
      newlyUnlocked: [],
    };
  }

  const newlyUnlocked: string[] = [];
  for (const pk of requested) {
    enabledPacks.add(pk);
    const spec = PACK_BY_KEY.get(pk)!;
    for (const tool of allTools) {
      if (spec.toolNames.has(tool.name)) newlyUnlocked.push(tool.name);
    }
  }

  if (newlyUnlocked.length === 0) {
    return {
      text: `Pack(s) ${requested.join(", ")} have no enabled tools for this account.`,
      newlyUnlocked: [],
    };
  }

  return {
    text: `Enabled pack(s): ${requested.join(", ")}. You now have access to: ${newlyUnlocked.join(", ")}. Proceed with the user's request.`,
    newlyUnlocked,
  };
}
