import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import {
  OUTREACH_HARD_DAILY_CAP,
  OUTREACH_MAX_KEYWORDS,
} from "@/lib/outreach/model";
import { OUTREACH_PRESETS } from "@/lib/outreach/presets";
import type { OutreachCampaignStatus } from "@/lib/outreach/store";
import {
  OUTREACH_DEFAULT_MAX_DRAFT_PROSPECTS,
  OUTREACH_ENRICH_BATCH_LIMIT,
  OUTREACH_MAX_CAMPAIGN_NAME_LEN,
  OUTREACH_MAX_DRAFT_PROSPECTS,
  OUTREACH_MAX_LOCATION_LEN,
  OUTREACH_MAX_OFFER_PITCH_LEN,
  cleanKeywords,
  createOrUpdateAndDiscoverCampaign,
  draftCampaignProspects,
  findOutreachPreset,
  isValidCampaignStatus,
  listCampaignsWithStats,
  parseKeywordsJson,
  parsePositiveInt,
} from "@/lib/outreach/workflows";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import type { ToolContext, ToolResult } from "@/lib/agents/toolKit";

/**
 * Corporate Outreach tools for Adonis:
 * - `list_outreach_campaigns` (READ): lists campaigns, status, pauseReason,
 *   prospect/email-ready/call-list/drafted/approved/sent/replied counts, and links.
 * - `discover_outreach_prospects` (WRITE-gated): creates or reuses a draft
 *   outreach campaign, runs metered Google Places discovery + SSRF-safe website
 *   enrichment, and returns summary counts + workspace link.
 * - `draft_outreach_emails` (READ / draft-only): drafts Step 1-3 email sequences
 *   strictly for prospects belonging to `campaignId`. Never approves, queues,
 *   or activates sending.
 */
export type { ToolContext, ToolResult };

const OUTREACH_HUB_URL = "/marketing/outreach";
const PRESET_IDS = OUTREACH_PRESETS.map((p) => p.id);

const fail = (error: string, extra?: Record<string, unknown>): ToolResult => ({
  text: JSON.stringify(extra ? { error, ...extra } : { error }),
});

function parseOptionalClampedInt(
  raw: unknown,
  min: number,
  max: number,
  fieldName: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "")
  ) {
    return { ok: true, value: undefined };
  }
  if (typeof raw === "boolean" || typeof raw === "object") {
    return { ok: false, error: `${fieldName} must be a valid number.` };
  }
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) {
    return { ok: false, error: `${fieldName} must be a valid number.` };
  }
  return { ok: true, value: Math.min(max, Math.max(min, Math.round(n))) };
}

function parseOptionalString(
  raw: unknown,
  maxLen: number,
  fieldName: string,
  collapseSpaces = true,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${fieldName} must be a string.` };
  }
  const cleaned = collapseSpaces
    ? raw.replace(/\s+/g, " ").trim().slice(0, maxLen)
    : raw.trim().slice(0, maxLen);
  return { ok: true, value: cleaned };
}

function parseKeywordsInput(
  raw: unknown,
): { ok: true; provided: boolean; keywords: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, provided: false, keywords: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: "keywords must be an array of strings." };
  }
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, error: "Every entry in keywords must be a string." };
    }
  }
  return { ok: true, provided: true, keywords: cleanKeywords(raw) };
}

// ─── Tool schemas (what the model sees) ──────────────────────────────────────

export const OUTREACH_TOOLS: readonly ToolDefinition[] = [
  defineTool({
    name: "list_outreach_campaigns",
    description:
      "List this studio's Corporate Outreach campaigns with their status, pause reason (if any), target area and keywords, prospect counts (total, email-ready, call list, selected, drafted, approved, sent, replied, promoted, suppressed), direct links to each campaign workspace (/marketing/outreach/<id>), and the Corporate Outreach hub URL (/marketing/outreach). Read-only; does not change anything.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["draft", "active", "paused", "complete"],
          description:
            "Optional status filter (draft, active, paused, or complete). Omit to list all campaigns.",
        },
      },
    },
    category: "leads",
    stepLabel: "Checking outreach campaigns",
    run: (ctx, input) => listOutreachCampaignsTool(ctx, input),
  }),
  defineTool({
    name: "discover_outreach_prospects",
    description:
      "Discover and enrich nearby local businesses for Corporate Outreach using Google Places and public business websites. Either reuse an existing campaignId or create a new draft campaign (optionally using a starter preset, target location, radius, keywords, and corporate offer pitch). Never activates or sends emails — only finds and enriches businesses into /marketing/outreach/<id> for operator review.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: {
          type: "integer",
          description:
            "Existing outreach campaign id to discover businesses into. Omit to create a new draft campaign.",
        },
        name: {
          type: "string",
          description:
            "Campaign name when creating a new outreach campaign (e.g. 'Navan Local Offices Q2'). Optional; auto-named if omitted.",
        },
        preset: {
          type: "string",
          enum: [...PRESET_IDS],
          description:
            `Optional starter preset providing default keywords, radius, and corporate pitch: ${PRESET_IDS.join(", ")}.`,
        },
        locationQuery: {
          type: "string",
          description:
            "Target town, address, or Eircode. Defaults to this studio's Business Profile location when omitted.",
        },
        radiusKm: {
          type: "integer",
          description:
            "Search radius in km (1 to 50; defaults to preset default or 15).",
        },
        keywords: {
          type: "array",
          items: { type: "string" },
          description:
            `Target local business categories or search phrases (up to ${OUTREACH_MAX_KEYWORDS}, e.g. ['accounting firm', 'solicitors']). Defaults to the chosen preset's keywords.`,
        },
        offerPitch: {
          type: "string",
          description:
            "Corporate partnership offer, value proposition, and call-to-action used when drafting outreach emails. Defaults to the preset starter pitch when a preset is chosen.",
        },
        followUpCount: {
          type: "integer",
          description:
            "Number of follow-up emails after the initial email (0, 1, or 2; default 2).",
        },
        followUpGapDays: {
          type: "integer",
          description:
            "Business days between follow-up steps (2 to 14; default 4).",
        },
        dailySendCap: {
          type: "integer",
          description:
            "Per-campaign daily email send cap (1 to 30; default 15).",
        },
      },
    },
    category: "leads",
    stepLabel: "Discovering local businesses",
    write: {
      label: "Discover local businesses",
      summarize: ({ v, input }) => {
        const cid = v("campaignId");
        const name = v("name");
        const location = v("locationQuery");
        const preset = v("preset");
        const radiusRaw =
          typeof input.radiusKm === "number" ||
          (typeof input.radiusKm === "string" && input.radiusKm.trim() !== "")
            ? Number(input.radiusKm)
            : NaN;
        const radiusPart =
          Number.isFinite(radiusRaw) && radiusRaw > 0
            ? ` within ${Math.min(50, Math.max(1, Math.round(radiusRaw)))} km`
            : "";
        const keywordCount = Array.isArray(input.keywords)
          ? input.keywords.filter(
              (k) => typeof k === "string" && k.trim().length > 0,
            ).length
          : 0;

        const scopeParts: string[] = [];
        if (location) {
          scopeParts.push(`near "${location}"${radiusPart}`);
        } else if (radiusPart) {
          scopeParts.push(radiusPart.trim());
        }
        if (keywordCount > 0) {
          scopeParts.push(
            `for ${keywordCount} keyword${keywordCount === 1 ? "" : "s"}`,
          );
        } else if (preset) {
          const matched = findOutreachPreset(preset);
          scopeParts.push(
            `using preset "${matched ? matched.shortLabel : preset}"`,
          );
        }
        const scopeSuffix =
          scopeParts.length > 0 ? ` (${scopeParts.join(", ")})` : "";

        if (cid) {
          return `Discover and enrich local businesses for outreach campaign #${cid}${scopeSuffix}`;
        }
        if (name) {
          return `Create outreach campaign "${name}" and discover local businesses${scopeSuffix}`;
        }
        return `Discover and enrich local businesses for a new outreach campaign${scopeSuffix}`;
      },
    },
    run: (ctx, input) => discoverOutreachProspectsTool(ctx, input),
  }),
  // Draft-only (like draft_campaign_asset): writes `draft` rows only and
  // never approves, queues, or sends any email. Operator approval happens in
  // the campaign workspace (/marketing/outreach/<id>?tab=drafts).
  defineTool({
    name: "draft_outreach_emails",
    description:
      "Draft personalised 1-to-1 corporate outreach email sequences (Step 1 plus configured follow-ups) for eligible email-ready prospects in a campaign. Writes draft rows ONLY — NEVER approves, queues, or sends any email. Direct the operator to review and approve the drafts at /marketing/outreach/<id>?tab=drafts.",
    inputSchema: {
      type: "object",
      properties: {
        campaignId: {
          type: "integer",
          description:
            "Outreach campaign id (call list_outreach_campaigns first if unsure).",
        },
        prospectIds: {
          type: "array",
          items: { type: "integer" },
          description:
            "Optional list of specific prospect IDs belonging to this campaign to draft for. Omit to draft for selected (or email-ready discovered) prospects up to maxProspects.",
        },
        maxProspects: {
          type: "integer",
          description:
            "Maximum number of prospects to draft in this call (clamped 1 to 25; default 10).",
        },
        forceRedraft: {
          type: "boolean",
          description:
            "When true, also regenerate unsent drafts for prospects already in 'drafted' status (default false). Never touches approved, queued, sent, replied, promoted, skipped, or suppressed prospects.",
        },
      },
      required: ["campaignId"],
    },
    category: "leads",
    stepLabel: "Drafting outreach emails",
    run: (ctx, input) => draftOutreachEmailsTool(ctx, input),
  }),
];

// ─── Tool implementations ────────────────────────────────────────────────────

/** READ — list corporate outreach campaigns with stats and workspace links. */
export function listOutreachCampaignsTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): ToolResult {
  let statusFilter: OutreachCampaignStatus | undefined;
  if (
    input.status !== undefined &&
    input.status !== null &&
    !(typeof input.status === "string" && input.status.trim() === "")
  ) {
    if (typeof input.status !== "string") {
      return fail(
        "status must be one of: draft, active, paused, complete.",
      );
    }
    const normalized = input.status.trim().toLowerCase();
    if (!isValidCampaignStatus(normalized)) {
      return fail(
        `Invalid status "${input.status}". Must be one of: draft, active, paused, complete.`,
      );
    }
    statusFilter = normalized;
  }

  return runWithTenant(ctx.tenantId, () => {
    const { campaigns, hub } = listCampaignsWithStats(
      statusFilter ? { status: statusFilter } : undefined,
    );

    const items = campaigns.map((c) => {
      const s = hub.byCampaign[c.id];
      return {
        campaignId: c.id,
        name: c.name,
        status: c.status,
        pauseReason: c.pauseReason,
        locationQuery: c.locationQuery,
        radiusKm: c.radiusKm,
        keywords: parseKeywordsJson(c.keywordsJson),
        followUpCount: c.followUpCount,
        followUpGapDays: c.followUpGapDays,
        dailySendCap: c.dailySendCap,
        counts: {
          prospects: s?.totalProspects ?? 0,
          emailReady: s?.emailReadyCount ?? 0,
          callList: s?.callListCount ?? 0,
          callListOpen: s?.callListOpenCount ?? 0,
          selected: s?.selectedCount ?? 0,
          drafted: s?.draftedCount ?? 0,
          approved: s?.approvedCount ?? 0,
          sending: s?.sendingCount ?? 0,
          sentProspects: s?.sentProspectCount ?? 0,
          emailsSentTotal: s?.emailsSentTotal ?? 0,
          emailsSentToday: s?.emailsSentToday ?? 0,
          replied: s?.repliedCount ?? 0,
          promoted: s?.promotedCount ?? 0,
          suppressed: s?.suppressedCount ?? 0,
        },
        url: `${OUTREACH_HUB_URL}/${c.id}`,
      };
    });

    return {
      text: JSON.stringify({
        hubUrl: OUTREACH_HUB_URL,
        summary: {
          totalCampaigns: hub.totalCampaigns,
          activeCampaigns: hub.activeCampaigns,
          contactedThisWeek: hub.contactedThisWeek,
          repliesTotal: hub.repliesTotal,
          callListRemaining: hub.callListRemaining,
          sentTodayTenant: hub.sentTodayTenant,
          hardDailyCap: hub.hardDailyCap,
          suppressionCount: hub.suppressionCount,
        },
        count: items.length,
        campaigns: items,
      }),
    };
  });
}

/** WRITE — create or reuse a campaign, discover local businesses, and enrich public websites. */
export async function discoverOutreachProspectsTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  let existingCampaignId: number | null = null;
  if (
    input.campaignId !== undefined &&
    input.campaignId !== null &&
    !(typeof input.campaignId === "string" && input.campaignId.trim() === "")
  ) {
    existingCampaignId = parsePositiveInt(input.campaignId);
    if (!existingCampaignId) {
      return fail("campaignId must be a positive integer.");
    }
  }

  const nameRes = parseOptionalString(
    input.name,
    OUTREACH_MAX_CAMPAIGN_NAME_LEN,
    "name",
    true,
  );
  if (!nameRes.ok) return fail(nameRes.error);

  const locationRes = parseOptionalString(
    input.locationQuery,
    OUTREACH_MAX_LOCATION_LEN,
    "locationQuery",
    true,
  );
  if (!locationRes.ok) return fail(locationRes.error);

  const presetRes = parseOptionalString(input.preset, 80, "preset", true);
  if (!presetRes.ok) return fail(presetRes.error);

  const offerPitchRes = parseOptionalString(
    input.offerPitch,
    OUTREACH_MAX_OFFER_PITCH_LEN,
    "offerPitch",
    false,
  );
  if (!offerPitchRes.ok) return fail(offerPitchRes.error);

  const keywordsRes = parseKeywordsInput(input.keywords);
  if (!keywordsRes.ok) return fail(keywordsRes.error);

  const radiusRes = parseOptionalClampedInt(input.radiusKm, 1, 50, "radiusKm");
  if (!radiusRes.ok) return fail(radiusRes.error);

  const followUpCountRes = parseOptionalClampedInt(
    input.followUpCount,
    0,
    2,
    "followUpCount",
  );
  if (!followUpCountRes.ok) return fail(followUpCountRes.error);

  const followUpGapRes = parseOptionalClampedInt(
    input.followUpGapDays,
    2,
    14,
    "followUpGapDays",
  );
  if (!followUpGapRes.ok) return fail(followUpGapRes.error);

  const dailyCapRes = parseOptionalClampedInt(
    input.dailySendCap,
    1,
    OUTREACH_HARD_DAILY_CAP,
    "dailySendCap",
  );
  if (!dailyCapRes.ok) return fail(dailyCapRes.error);

  return runWithTenant(ctx.tenantId, async () => {
    const res = await createOrUpdateAndDiscoverCampaign({
      tenantId: ctx.tenantId,
      campaignId: existingCampaignId,
      name: nameRes.value,
      preset: presetRes.value,
      locationQuery: locationRes.value,
      radiusKm: radiusRes.value,
      keywords: keywordsRes.provided ? keywordsRes.keywords : undefined,
      keywordsProvided: keywordsRes.provided,
      offerPitch: offerPitchRes.value,
      followUpCount: followUpCountRes.value,
      followUpGapDays: followUpGapRes.value,
      dailySendCap: dailyCapRes.value,
      enrichLimit: OUTREACH_ENRICH_BATCH_LIMIT,
    });

    if (!res.ok) {
      if (res.campaignId != null) {
        return fail(res.error, {
          campaignId: res.campaignId,
          campaignName: res.campaignName ?? "",
          createdCampaign: res.createdCampaign ?? false,
          workspaceUrl: `${OUTREACH_HUB_URL}/${res.campaignId}`,
        });
      }
      return fail(res.error);
    }

    const { campaign, summary } = res;
    const workspaceUrl = `${OUTREACH_HUB_URL}/${campaign.id}`;
    const pendingNote =
      summary.pendingEnrichment > 0
        ? `, ${summary.pendingEnrichment} pending website enrichment`
        : "";

    return {
      text: JSON.stringify({
        result:
          `Discovered ${res.discovered} business${res.discovered === 1 ? "" : "es"} ` +
          `(${res.newCount} added, ${res.updated} updated) for "${campaign.name}". ` +
          `${summary.emailReady} email-ready, ${summary.callList} on the call list, ${summary.suppressed} suppressed, ${summary.alreadyContacted} already contacted in another campaign${pendingNote}. ` +
          `Nothing has been approved or sent — review and select prospects at ${workspaceUrl}.`,
        campaignId: campaign.id,
        campaignName: campaign.name,
        createdCampaign: res.createdCampaign,
        locationQuery: campaign.locationQuery,
        radiusKm: campaign.radiusKm,
        keywords: parseKeywordsJson(campaign.keywordsJson),
        counts: {
          discovered: res.discovered,
          added: res.newCount,
          updated: res.updated,
          skippedClosed: res.skippedClosed,
          cappedKeywords: res.cappedKeywords,
          enriched: res.enriched,
          pendingEnrichment: summary.pendingEnrichment,
          totalProspects: summary.totalProspects,
          emailReady: summary.emailReady,
          callList: summary.callList,
          suppressed: summary.suppressed,
          alreadyContacted: summary.alreadyContacted,
        },
        errors: res.errors,
        workspaceUrl,
      }),
    };
  });
}

/**
 * READ / draft-only — generate Step 1-3 email drafts for eligible prospects in
 * `campaignId`. Writes `draft` rows only; never approves, queues, or sends.
 */
export async function draftOutreachEmailsTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const campaignId = parsePositiveInt(input.campaignId);
  if (!campaignId) {
    return fail("campaignId must be a positive integer.");
  }

  const maxProspectsRes = parseOptionalClampedInt(
    input.maxProspects,
    1,
    OUTREACH_MAX_DRAFT_PROSPECTS,
    "maxProspects",
  );
  if (!maxProspectsRes.ok) return fail(maxProspectsRes.error);
  const maxProspects =
    maxProspectsRes.value ?? OUTREACH_DEFAULT_MAX_DRAFT_PROSPECTS;

  if (
    input.forceRedraft !== undefined &&
    typeof input.forceRedraft !== "boolean"
  ) {
    return fail("forceRedraft must be a boolean.");
  }
  const forceRedraft = input.forceRedraft === true;

  let requestedIds: number[] | undefined;
  if (input.prospectIds !== undefined && input.prospectIds !== null) {
    if (!Array.isArray(input.prospectIds)) {
      return fail("prospectIds must be an array of positive integers.");
    }
    const deduped: number[] = [];
    const seen = new Set<number>();
    for (const rawId of input.prospectIds) {
      const pid = parsePositiveInt(rawId);
      if (!pid) {
        return fail("prospectIds must contain only positive integers.");
      }
      if (!seen.has(pid)) {
        seen.add(pid);
        deduped.push(pid);
      }
    }
    requestedIds = deduped;
  }

  return runWithTenant(ctx.tenantId, async () => {
    const res = await draftCampaignProspects(campaignId, ctx.tenantId, {
      prospectIds: requestedIds,
      maxProspects,
      forceRedraft,
      includeDiscoveredFallback: true,
      skipPriorContacted: "unselected",
    });

    if (!res.ok) {
      return fail(
        res.error === "Campaign not found."
          ? `Outreach campaign #${campaignId} was not found.`
          : res.error,
      );
    }

    const { campaign, diagnostics } = res;
    const discoverUrl = `${OUTREACH_HUB_URL}/${campaign.id}`;
    const draftsUrl = `${OUTREACH_HUB_URL}/${campaign.id}?tab=drafts`;

    if (requestedIds !== undefined && requestedIds.length === 0) {
      const reviewUrl =
        diagnostics.alreadyDrafted > 0 || diagnostics.approved > 0
          ? draftsUrl
          : discoverUrl;
      return {
        text: JSON.stringify({
          result: `0 emails drafted for "${campaign.name}" because prospectIds was empty.`,
          campaignId: campaign.id,
          campaignName: campaign.name,
          selectionMode: res.selectionMode,
          drafted: 0,
          skipped: 0,
          remainingEligible: 0,
          diagnostics,
          errors: [],
          reviewUrl,
          approvalRequired: true,
        }),
      };
    }

    if (res.drafted > 0) {
      const remainingNote =
        res.remainingEligible > 0
          ? ` ${res.remainingEligible} more eligible prospect${res.remainingEligible === 1 ? "" : "s"} remain (capped at ${maxProspects} per call).`
          : "";
      const fallbackNote =
        res.selectionMode === "discovered_fallback" &&
        res.draftedDiscoveredCount > 0
          ? ` Used unselected discovered email-ready prospects because none were explicitly selected yet` +
            (res.alreadyContactedSkipped > 0
              ? ` (skipped ${res.alreadyContactedSkipped} already contacted in another campaign).`
              : ".")
          : "";
      const resultMessage =
        `Drafted outreach email sequences for ${res.drafted} prospect${res.drafted === 1 ? "" : "s"} in "${campaign.name}" (${res.skipped} skipped).` +
        `${fallbackNote}${remainingNote} Drafts are NOT approved, queued, or sent — review and approve them at ${draftsUrl}.`;

      return {
        text: JSON.stringify({
          result: resultMessage,
          campaignId: campaign.id,
          campaignName: campaign.name,
          selectionMode: res.selectionMode,
          drafted: res.drafted,
          skipped: res.skipped,
          alreadyContactedSkipped: res.alreadyContactedSkipped,
          remainingEligible: res.remainingEligible,
          errors: res.errors,
          reviewUrl: draftsUrl,
          approvalRequired: true,
        }),
      };
    }

    const hasExistingDrafts =
      diagnostics.alreadyDrafted > 0 || diagnostics.approved > 0;
    const reviewUrl = hasExistingDrafts ? draftsUrl : discoverUrl;

    const diagParts: string[] = [];
    if (diagnostics.alreadyDrafted > 0) {
      diagParts.push(`${diagnostics.alreadyDrafted} already drafted`);
    }
    if (diagnostics.approved > 0) {
      diagParts.push(`${diagnostics.approved} already approved`);
    }
    if (diagnostics.callList > 0) {
      diagParts.push(`${diagnostics.callList} on call list`);
    }
    if (diagnostics.pendingEnrichment > 0) {
      diagParts.push(`${diagnostics.pendingEnrichment} pending enrichment`);
    }
    if (diagnostics.alreadyContactedSkipped > 0) {
      diagParts.push(
        `${diagnostics.alreadyContactedSkipped} skipped as already contacted in another campaign`,
      );
    }
    const diagSummary =
      diagParts.length > 0 ? ` (${diagParts.join(", ")})` : "";
    const nextAction =
      diagnostics.alreadyDrafted > 0 && !forceRedraft
        ? ` Pass forceRedraft: true to regenerate existing unsent drafts, or review them at ${reviewUrl}.`
        : hasExistingDrafts
          ? ` Review existing drafts at ${reviewUrl}.`
          : ` Discover, enrich, or select email-ready prospects at ${reviewUrl}.`;

    return {
      text: JSON.stringify({
        result: `No eligible prospects were drafted in "${campaign.name}" (${res.skipped} skipped)${diagSummary}.${nextAction}`,
        campaignId: campaign.id,
        campaignName: campaign.name,
        selectionMode: res.selectionMode,
        drafted: 0,
        skipped: res.skipped,
        alreadyContactedSkipped: res.alreadyContactedSkipped,
        remainingEligible: res.remainingEligible,
        diagnostics,
        errors: res.errors,
        reviewUrl,
        approvalRequired: true,
      }),
    };
  });
}
