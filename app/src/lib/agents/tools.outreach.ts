import "server-only";

import { getBusinessProfile } from "@/lib/businessProfile";
import { runWithTenant } from "@/lib/db/tenant";
import { runWithConcurrency } from "@/lib/jobs/queueModel";
import { discoverBusinessesForCampaign } from "@/lib/outreach/discover";
import {
  draftEmailsForProspect,
  draftEmailsForSelectedProspects,
} from "@/lib/outreach/draft";
import { enrichPendingProspectsForCampaign } from "@/lib/outreach/enrich";
import {
  OUTREACH_HARD_DAILY_CAP,
  normalizeDomain,
  normalizeEmail,
} from "@/lib/outreach/model";
import { OUTREACH_PRESETS, type OutreachPreset } from "@/lib/outreach/presets";
import {
  createOutreachCampaign,
  getOutreachCampaign,
  getOutreachHubStats,
  getOutreachProspect,
  isSuppressed,
  listOutreachCampaigns,
  listOutreachProspects,
  listPriorContactedKeys,
  updateOutreachCampaign,
  type OutreachCampaignStatus,
  type UpdateOutreachCampaignPatch,
} from "@/lib/outreach/store";
import { placesConfigured } from "@/lib/research/places";
import {
  ResearchCapError,
  assertUnderResearchCap,
} from "@/lib/research/spend";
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
const DEFAULT_ENRICH_LIMIT = 40;
const DEFAULT_MAX_DRAFT_PROSPECTS = 10;
const MAX_DRAFT_PROSPECTS = 25;
const REDRAFT_CONCURRENCY = 3;
const MAX_KEYWORDS = 8;

const VALID_CAMPAIGN_STATUSES = new Set<OutreachCampaignStatus>([
  "draft",
  "active",
  "paused",
  "complete",
]);

const PRESET_IDS = OUTREACH_PRESETS.map((p) => p.id);

const fail = (error: string, extra?: Record<string, unknown>): ToolResult => ({
  text: JSON.stringify(extra ? { error, ...extra } : { error }),
});

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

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
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, error: "Every entry in keywords must be a string." };
    }
    const trimmed = item.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return { ok: true, provided: true, keywords: out };
}

function parseKeywordsJson(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
  } catch {
    return [];
  }
}

function findPreset(raw: string): OutreachPreset | null {
  const q = raw.trim().toLowerCase();
  if (!q) return null;
  return (
    OUTREACH_PRESETS.find(
      (p) =>
        p.id.toLowerCase() === q ||
        p.shortLabel.toLowerCase() === q ||
        p.label.toLowerCase() === q,
    ) ?? null
  );
}

function translateDiscoveryError(error: string): string {
  if (error === "not_configured") {
    return "Google Places API is not configured yet. Set GOOGLE_PLACES_API_KEY before discovering local businesses.";
  }
  if (error === "cap_reached") {
    return "This account has reached its monthly local business research cap.";
  }
  return error;
}

function looksLikeAiCapError(message: string): boolean {
  return /monthly ai|ai allowance|ai cap|usage limit/i.test(message);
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
            "Optional starter preset providing default keywords, radius, and corporate pitch: local-offices, sports-gaa-clubs, physios-allied-health, hotels-hospitality, or construction-trades.",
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
            "Target local business categories or search phrases (up to 8, e.g. ['accounting firm', 'solicitors']). Defaults to the chosen preset's keywords.",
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
          const matched = findPreset(preset);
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
    const normalized = input.status.trim().toLowerCase() as OutreachCampaignStatus;
    if (!VALID_CAMPAIGN_STATUSES.has(normalized)) {
      return fail(
        `Invalid status "${input.status}". Must be one of: draft, active, paused, complete.`,
      );
    }
    statusFilter = normalized;
  }

  return runWithTenant(ctx.tenantId, () => {
    const campaigns = listOutreachCampaigns(
      statusFilter ? { status: statusFilter } : undefined,
    );
    const hub = getOutreachHubStats();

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
  if (!placesConfigured()) {
    return fail(
      "Google Places API is not configured yet. Set GOOGLE_PLACES_API_KEY in the environment before discovering local businesses.",
    );
  }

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

  const nameRes = parseOptionalString(input.name, 140, "name", true);
  if (!nameRes.ok) return fail(nameRes.error);

  const locationRes = parseOptionalString(
    input.locationQuery,
    200,
    "locationQuery",
    true,
  );
  if (!locationRes.ok) return fail(locationRes.error);

  const presetRes = parseOptionalString(input.preset, 80, "preset", true);
  if (!presetRes.ok) return fail(presetRes.error);

  let matchedPreset: OutreachPreset | null = null;
  if (presetRes.value) {
    matchedPreset = findPreset(presetRes.value);
    if (!matchedPreset) {
      return fail(
        `Unknown preset "${presetRes.value}". Choose one of: ${PRESET_IDS.join(", ")}.`,
      );
    }
  }

  const offerPitchRes = parseOptionalString(
    input.offerPitch,
    2500,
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
    let campaignId: number;
    let campaignName: string;
    let createdCampaign = false;

    if (existingCampaignId !== null) {
      const existing = getOutreachCampaign(existingCampaignId);
      if (!existing) {
        return fail(`Outreach campaign #${existingCampaignId} was not found.`);
      }

      const patch: UpdateOutreachCampaignPatch = {};
      if (nameRes.value !== undefined) {
        if (!nameRes.value) return fail("Campaign name cannot be empty.");
        patch.name = nameRes.value;
      }

      if (locationRes.value !== undefined) {
        if (!locationRes.value) {
          return fail("locationQuery cannot be empty.");
        }
        patch.locationQuery = locationRes.value;
        if (
          locationRes.value.toLowerCase() !==
          existing.locationQuery.trim().toLowerCase()
        ) {
          patch.lat = null;
          patch.lng = null;
        }
      } else if (!existing.locationQuery.trim()) {
        const profileLoc = getBusinessProfile().location.trim();
        if (!profileLoc) {
          return fail(
            "Campaign has no target location. Provide locationQuery or set the studio location in Business Profile.",
          );
        }
        patch.locationQuery = profileLoc;
        patch.lat = null;
        patch.lng = null;
      }

      if (radiusRes.value !== undefined) {
        patch.radiusKm = radiusRes.value;
      }

      const existingKeywords = parseKeywordsJson(existing.keywordsJson);
      if (keywordsRes.provided) {
        if (keywordsRes.keywords.length === 0) {
          return fail("Provide at least one target search keyword.");
        }
        patch.keywords = keywordsRes.keywords;
      } else if (existingKeywords.length === 0) {
        if (!matchedPreset) {
          return fail(
            `Campaign #${existing.id} has no search keywords configured. Provide keywords or choose a preset (${PRESET_IDS.join(", ")}).`,
          );
        }
        patch.keywords = [...matchedPreset.keywords];
      }

      if (offerPitchRes.value !== undefined) {
        patch.offerPitch = offerPitchRes.value;
      } else if (matchedPreset && !existing.offerPitch.trim()) {
        patch.offerPitch = matchedPreset.starterOfferPitch;
      }
      if (followUpCountRes.value !== undefined) {
        patch.followUpCount = followUpCountRes.value;
      }
      if (followUpGapRes.value !== undefined) {
        patch.followUpGapDays = followUpGapRes.value;
      }
      if (dailyCapRes.value !== undefined) {
        patch.dailySendCap = dailyCapRes.value;
      }

      try {
        assertUnderResearchCap(ctx.tenantId);
      } catch (err) {
        if (err instanceof ResearchCapError) {
          return fail(translateDiscoveryError("cap_reached"));
        }
        throw err;
      }

      const activeCampaign =
        Object.keys(patch).length > 0
          ? (updateOutreachCampaign(existing.id, patch) ?? existing)
          : existing;

      campaignId = activeCampaign.id;
      campaignName = activeCampaign.name;
    } else {
      const locationQuery =
        locationRes.value || getBusinessProfile().location.trim();
      if (!locationQuery) {
        return fail(
          "Provide a locationQuery (town, address, or Eircode) or set the studio location in Business Profile first.",
        );
      }

      if (keywordsRes.provided && keywordsRes.keywords.length === 0) {
        return fail("Provide at least one target search keyword.");
      }

      const keywords =
        keywordsRes.keywords.length > 0
          ? keywordsRes.keywords
          : matchedPreset
            ? [...matchedPreset.keywords]
            : [];

      if (keywords.length === 0) {
        return fail(
          `Provide at least one target keyword (e.g. ["accounting firm", "solicitors"]) or choose a preset (${PRESET_IDS.join(", ")}).`,
        );
      }

      const radiusKm = radiusRes.value ?? matchedPreset?.defaultRadiusKm ?? 15;
      const offerPitch =
        offerPitchRes.value !== undefined
          ? offerPitchRes.value
          : (matchedPreset?.starterOfferPitch ?? "");
      const defaultName = matchedPreset
        ? `${matchedPreset.shortLabel} - ${locationQuery}`
        : `${keywords[0]} - ${locationQuery}`;
      const name = (nameRes.value || defaultName).slice(0, 140);

      try {
        assertUnderResearchCap(ctx.tenantId);
      } catch (err) {
        if (err instanceof ResearchCapError) {
          return fail(translateDiscoveryError("cap_reached"));
        }
        throw err;
      }

      const created = createOutreachCampaign({
        name,
        locationQuery,
        radiusKm,
        keywords,
        offerPitch,
        followUpCount: followUpCountRes.value,
        followUpGapDays: followUpGapRes.value,
        dailySendCap: dailyCapRes.value,
        status: "draft",
      });

      campaignId = created.id;
      campaignName = created.name;
      createdCampaign = true;
    }

    const workspaceUrl = `${OUTREACH_HUB_URL}/${campaignId}`;
    const discovery = await discoverBusinessesForCampaign(campaignId);
    if (!discovery.ok) {
      return fail(translateDiscoveryError(discovery.error), {
        campaignId,
        campaignName,
        createdCampaign,
        workspaceUrl,
      });
    }

    const enrich = await enrichPendingProspectsForCampaign(
      campaignId,
      DEFAULT_ENRICH_LIMIT,
    );

    const prospects = listOutreachProspects(campaignId);
    const priorKeys = listPriorContactedKeys(campaignId);

    let emailReady = 0;
    let callList = 0;
    let suppressed = 0;
    let alreadyContacted = 0;
    let pendingEnrichment = 0;

    for (const p of prospects) {
      const normDomain = normalizeDomain(p.websiteDomain);
      if (
        priorKeys.placeIds.has(p.placeId) ||
        (normDomain !== null && priorKeys.domains.has(normDomain))
      ) {
        alreadyContacted++;
      }

      const isProspectSuppressed =
        p.status === "unsubscribed" ||
        p.status === "bounced" ||
        isSuppressed(p.email, p.websiteDomain);
      if (isProspectSuppressed) {
        suppressed++;
        continue;
      }
      if (p.status === "skipped") {
        continue;
      }

      if (p.enrichStatus === "pending") {
        pendingEnrichment++;
      }

      if (p.channel === "email" && normalizeEmail(p.email) !== null) {
        emailReady++;
      } else if (p.channel === "call" || p.status === "call_list") {
        callList++;
      }
    }

    const updated = Math.max(0, discovery.discovered - discovery.newCount);
    const errors: string[] = [];
    if (discovery.cappedKeywords > 0) {
      errors.push(
        `Monthly research cap paused ${discovery.cappedKeywords} remaining keyword${discovery.cappedKeywords === 1 ? "" : "s"}.`,
      );
    }
    if (enrich.failed > 0) {
      errors.push(
        `Website enrichment failed for ${enrich.failed} prospect${enrich.failed === 1 ? "" : "s"} (inspect or override emails in the workspace).`,
      );
    }

    const refreshedCampaign = getOutreachCampaign(campaignId);
    const pendingNote =
      pendingEnrichment > 0
        ? `, ${pendingEnrichment} pending website enrichment`
        : "";

    return {
      text: JSON.stringify({
        result:
          `Discovered ${discovery.discovered} business${discovery.discovered === 1 ? "" : "es"} ` +
          `(${discovery.newCount} added, ${updated} updated) for "${campaignName}". ` +
          `${emailReady} email-ready, ${callList} on the call list, ${suppressed} suppressed, ${alreadyContacted} already contacted in another campaign${pendingNote}. ` +
          `Nothing has been approved or sent — review and select prospects at ${workspaceUrl}.`,
        campaignId,
        campaignName,
        createdCampaign,
        locationQuery: refreshedCampaign?.locationQuery ?? "",
        radiusKm: refreshedCampaign?.radiusKm ?? 15,
        keywords: refreshedCampaign
          ? parseKeywordsJson(refreshedCampaign.keywordsJson)
          : [],
        counts: {
          discovered: discovery.discovered,
          added: discovery.newCount,
          updated,
          skippedClosed: discovery.skippedClosed,
          cappedKeywords: discovery.cappedKeywords,
          enriched: enrich.enriched,
          pendingEnrichment,
          totalProspects: prospects.length,
          emailReady,
          callList,
          suppressed,
          alreadyContacted,
        },
        errors,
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
    MAX_DRAFT_PROSPECTS,
    "maxProspects",
  );
  if (!maxProspectsRes.ok) return fail(maxProspectsRes.error);
  const maxProspects = maxProspectsRes.value ?? DEFAULT_MAX_DRAFT_PROSPECTS;

  if (
    input.forceRedraft !== undefined &&
    typeof input.forceRedraft !== "boolean"
  ) {
    return fail("forceRedraft must be a boolean.");
  }
  const forceRedraft = input.forceRedraft === true;

  let requestedIds: number[] | null = null;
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
    const campaign = getOutreachCampaign(campaignId);
    if (!campaign) {
      return fail(`Outreach campaign #${campaignId} was not found.`);
    }

    const discoverUrl = `${OUTREACH_HUB_URL}/${campaign.id}`;
    const draftsUrl = `${OUTREACH_HUB_URL}/${campaign.id}?tab=drafts`;
    const campaignProspects = listOutreachProspects(campaign.id);

    const buildDiagnostics = (alreadyContactedSkipped: number) => {
      let alreadyDrafted = 0;
      let approved = 0;
      let callList = 0;
      let pendingEnrichment = 0;
      for (const p of campaignProspects) {
        if (p.status === "drafted") alreadyDrafted++;
        else if (p.status === "approved") approved++;
        if (p.channel === "call" || p.status === "call_list") callList++;
        if (p.enrichStatus === "pending") pendingEnrichment++;
      }
      return {
        alreadyDrafted,
        approved,
        callList,
        pendingEnrichment,
        alreadyContactedSkipped,
      };
    };

    if (requestedIds !== null && requestedIds.length === 0) {
      const diagnostics = buildDiagnostics(0);
      const reviewUrl =
        diagnostics.alreadyDrafted > 0 || diagnostics.approved > 0
          ? draftsUrl
          : discoverUrl;
      return {
        text: JSON.stringify({
          result: `0 emails drafted for "${campaign.name}" because prospectIds was empty.`,
          campaignId: campaign.id,
          campaignName: campaign.name,
          selectionMode: "explicit",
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

    const byId = new Map(campaignProspects.map((p) => [p.id, p]));
    const priorKeys = listPriorContactedKeys(campaign.id);
    const isPriorContacted = (
      p: (typeof campaignProspects)[number],
    ): boolean => {
      const normDomain = normalizeDomain(p.websiteDomain);
      return (
        priorKeys.placeIds.has(p.placeId) ||
        (normDomain !== null && priorKeys.domains.has(normDomain))
      );
    };

    const isEligible = (p: (typeof campaignProspects)[number]): boolean => {
      if (p.campaignId !== campaign.id) return false;
      if (p.channel !== "email") return false;
      const email = normalizeEmail(p.email);
      if (!email) return false;
      if (isSuppressed(email, p.websiteDomain)) return false;
      if (p.status === "selected" || p.status === "discovered") return true;
      if (forceRedraft && p.status === "drafted") return true;
      return false;
    };

    let preSkipped = 0;
    let alreadyContactedSkipped = 0;
    const eligible: (typeof campaignProspects)[number][] = [];
    let selectionMode:
      | "explicit"
      | "selected"
      | "discovered_fallback"
      | "redraft_only";

    if (requestedIds !== null) {
      selectionMode = "explicit";
      for (const pid of requestedIds) {
        const prospect = byId.get(pid);
        if (!prospect || !isEligible(prospect)) {
          preSkipped++;
          continue;
        }
        eligible.push(prospect);
      }
    } else {
      const selectedAll = campaignProspects.filter(
        (p) => p.status === "selected",
      );
      const draftedEligible = forceRedraft
        ? campaignProspects.filter(
            (p) => p.status === "drafted" && isEligible(p),
          )
        : [];

      if (selectedAll.length > 0) {
        let selectedEligibleCount = 0;
        for (const p of selectedAll) {
          if (isEligible(p)) {
            eligible.push(p);
            selectedEligibleCount++;
          } else {
            preSkipped++;
          }
        }
        if (forceRedraft) {
          eligible.push(...draftedEligible);
        }
        selectionMode =
          selectedEligibleCount === 0 && draftedEligible.length > 0
            ? "redraft_only"
            : "selected";
      } else if (forceRedraft) {
        // Prioritize existing drafts ahead of unselected discovered prospects.
        eligible.push(...draftedEligible);
        const discoveredFallback: (typeof campaignProspects)[number][] = [];
        for (const p of campaignProspects) {
          if (p.status !== "discovered" || !isEligible(p)) continue;
          if (isPriorContacted(p)) {
            alreadyContactedSkipped++;
            preSkipped++;
            continue;
          }
          discoveredFallback.push(p);
        }
        eligible.push(...discoveredFallback);
        const previewBatch = eligible.slice(0, maxProspects);
        selectionMode =
          previewBatch.some((p) => p.status === "discovered")
            ? "discovered_fallback"
            : "redraft_only";
      } else {
        selectionMode = "discovered_fallback";
        for (const p of campaignProspects) {
          if (p.status !== "discovered" || !isEligible(p)) continue;
          if (isPriorContacted(p)) {
            alreadyContactedSkipped++;
            preSkipped++;
            continue;
          }
          eligible.push(p);
        }
      }
    }

    const batch = eligible.slice(0, maxProspects);
    const remainingEligible = Math.max(0, eligible.length - batch.length);

    const normalIds = batch
      .filter((p) => p.status === "selected" || p.status === "discovered")
      .map((p) => p.id);
    const redraftTargets = forceRedraft
      ? batch.filter((p) => p.status === "drafted")
      : [];
    const draftedDiscoveredCount = batch.filter(
      (p) => p.status === "discovered",
    ).length;

    let drafted = 0;
    let skipped = preSkipped;
    const errors: string[] = [];

    if (normalIds.length > 0) {
      const res = await draftEmailsForSelectedProspects(
        campaign.id,
        ctx.tenantId,
        {
          includeDiscovered: true,
          prospectIds: normalIds,
        },
      );
      drafted += res.drafted;
      skipped += res.skipped;
      errors.push(...res.errors);
    }

    if (redraftTargets.length > 0) {
      let hitCap = errors.some((e) => looksLikeAiCapError(e));
      let capRecorded = hitCap;

      await runWithConcurrency(
        redraftTargets,
        REDRAFT_CONCURRENCY,
        async (prospect) => {
          if (hitCap) {
            skipped++;
            return;
          }
          const live = getOutreachProspect(prospect.id);
          if (
            !live ||
            live.campaignId !== campaign.id ||
            live.status !== "drafted"
          ) {
            skipped++;
            return;
          }
          const res = await draftEmailsForProspect(
            campaign.id,
            prospect.id,
            ctx.tenantId,
            { allowedStatuses: ["drafted"] },
          );
          if (res.ok) {
            drafted++;
            return;
          }
          skipped++;
          if (looksLikeAiCapError(res.error)) {
            hitCap = true;
            if (!capRecorded) {
              capRecorded = true;
              errors.push(res.error);
            }
            return;
          }
          errors.push(`${prospect.businessName}: ${res.error}`);
        },
      );
    }

    if (drafted > 0) {
      const remainingNote =
        remainingEligible > 0
          ? ` ${remainingEligible} more eligible prospect${remainingEligible === 1 ? "" : "s"} remain (capped at ${maxProspects} per call).`
          : "";
      const fallbackNote =
        selectionMode === "discovered_fallback" && draftedDiscoveredCount > 0
          ? ` Used unselected discovered email-ready prospects because none were explicitly selected yet` +
            (alreadyContactedSkipped > 0
              ? ` (skipped ${alreadyContactedSkipped} already contacted in another campaign).`
              : ".")
          : "";
      const resultMessage =
        `Drafted outreach email sequences for ${drafted} prospect${drafted === 1 ? "" : "s"} in "${campaign.name}" (${skipped} skipped).` +
        `${fallbackNote}${remainingNote} Drafts are NOT approved, queued, or sent — review and approve them at ${draftsUrl}.`;

      return {
        text: JSON.stringify({
          result: resultMessage,
          campaignId: campaign.id,
          campaignName: campaign.name,
          selectionMode,
          drafted,
          skipped,
          alreadyContactedSkipped,
          remainingEligible,
          errors,
          reviewUrl: draftsUrl,
          approvalRequired: true,
        }),
      };
    }

    const diagnostics = buildDiagnostics(alreadyContactedSkipped);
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
        result: `No eligible prospects were drafted in "${campaign.name}" (${skipped} skipped)${diagSummary}.${nextAction}`,
        campaignId: campaign.id,
        campaignName: campaign.name,
        selectionMode,
        drafted: 0,
        skipped,
        alreadyContactedSkipped,
        remainingEligible,
        diagnostics,
        errors,
        reviewUrl,
        approvalRequired: true,
      }),
    };
  });
}
