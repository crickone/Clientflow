import "server-only";

import { getBusinessProfile } from "@/lib/businessProfile";
import type {
  OutreachCampaign,
  OutreachMessage,
  OutreachProspect,
  OutreachSuppression,
} from "@/lib/db/schema";
import { isEmailConfiguredForTenant } from "@/lib/email";
import { runWithConcurrency } from "@/lib/jobs/queueModel";
import {
  discoverBusinessesForCampaign,
  type DiscoverBusinessesResult,
} from "@/lib/outreach/discover";
import {
  enrichPendingProspectsForCampaign,
  type BatchEnrichResult,
} from "@/lib/outreach/enrich";
import type { StageActor } from "@/lib/pipeline/stageEvents";
import { placesConfigured } from "@/lib/research/places";
import {
  ResearchCapError,
  assertUnderResearchCap,
} from "@/lib/research/spend";
import {
  DRAFT_CONCURRENCY,
  checkProspectDraftable,
  draftEmailsForProspect,
  type DraftProspectOptions,
  type DraftProspectResult,
} from "./draft";
import {
  OUTREACH_MAX_KEYWORDS,
  normalizeDomain,
  normalizeEmail,
} from "./model";
import { OUTREACH_PRESETS, type OutreachPreset } from "./presets";
import { promoteProspectToCrm } from "./promote";
import {
  SINGLE_DRAFTABLE_PROSPECT_STATUSES,
  canChangeProspectChannel,
  canDraftProspect,
  canOverrideProspectEmail,
  canRestoreProspect,
  isSettableCampaignSendingStatus,
  isValidCallStatus,
  isValidSuppressionReason,
} from "./state";
import {
  addSuppression,
  approveAllDraftedInCampaign,
  approveProspectMessages,
  cancelPendingProspectMessages,
  createOutreachCampaign,
  deleteOutreachCampaign,
  getOutreachCampaign,
  getOutreachHubStats,
  getOutreachProspect,
  isSuppressed,
  listOutreachCampaigns,
  listOutreachProspects,
  listPriorContactedKeys,
  removeSuppression,
  selectOutreachProspects,
  skipOutreachProspects,
  updateMessageDraft,
  updateOutreachCampaign,
  updateOutreachProspect,
  type OutreachCallStatus,
  type OutreachCampaignStatus,
  type OutreachHubStats,
  type OutreachProspectChannel,
  type OutreachProspectStatus,
  type OutreachSuppressionReason,
  type UpdateOutreachCampaignPatch,
} from "./store";

export * from "./state";

export const OUTREACH_ENRICH_BATCH_LIMIT = 40;
export const OUTREACH_DEFAULT_MAX_DRAFT_PROSPECTS = 10;
export const OUTREACH_MAX_DRAFT_PROSPECTS = 25;
export const OUTREACH_MAX_CAMPAIGN_NAME_LEN = 140;
export const OUTREACH_MAX_LOCATION_LEN = 200;
export const OUTREACH_MAX_OFFER_PITCH_LEN = 2500;
export const OUTREACH_MAX_CALL_NOTES_LEN = 2000;
export const OUTREACH_MAX_KEYWORD_LEN = 80;
export const OUTREACH_MAX_DRAFT_SUBJECT_LEN = 300;
export const OUTREACH_MAX_DRAFT_BODY_LEN = 10_000;

export type WorkflowError = { ok: false; error: string };
export type WorkflowResult<T> = ({ ok: true } & T) | WorkflowError;

export interface DiscoveryAdapters {
  discover?: (campaignId: number) => Promise<DiscoverBusinessesResult>;
  enrich?: (campaignId: number, limit?: number) => Promise<BatchEnrichResult>;
  isPlacesConfigured?: () => boolean;
  assertUnderResearchCap?: (tenantId: number) => void;
  getDefaultLocation?: () => string;
}

export type DraftProspectAdapter = (
  campaignId: number,
  prospectId: number,
  tenantId: number,
  opts?: DraftProspectOptions,
) => Promise<DraftProspectResult>;

export interface DraftAdapters {
  draftProspect?: DraftProspectAdapter;
}

export interface SendingStatusAdapters {
  isEmailConfigured?: (tenantId: number) => boolean;
}

// ── Shared Normalization & Helpers ─────────────────────────────────────────

export function parsePositiveInt(raw: unknown): number | null {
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

export function cleanWorkflowError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim().slice(0, 300);
  }
  return fallback;
}

export function cleanKeywords(raw: readonly string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const trimmed = String(item ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, OUTREACH_MAX_KEYWORD_LEN);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= OUTREACH_MAX_KEYWORDS) break;
  }
  return out;
}

export function parseKeywordsJson(rawJson: string): string[] {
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

function parseEmailCandidatesJson(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

export function findOutreachPreset(raw: string): OutreachPreset | null {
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

export function translateDiscoveryError(error: string): string {
  if (error === "not_configured") {
    return "Google Places API key is not configured yet. Add GOOGLE_PLACES_API_KEY to discover local businesses.";
  }
  if (error === "cap_reached") {
    return "This account has reached its monthly local business research cap.";
  }
  return error;
}

function looksLikeAiCapError(message: string): boolean {
  return /monthly ai|ai allowance|ai cap|usage limit/i.test(message);
}

function cleanName(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, OUTREACH_MAX_CAMPAIGN_NAME_LEN);
}

function cleanLocation(raw: string): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, OUTREACH_MAX_LOCATION_LEN);
}

function cleanOfferPitch(raw: string | undefined): string {
  return String(raw ?? "")
    .trim()
    .slice(0, OUTREACH_MAX_OFFER_PITCH_LEN);
}

// ── Campaign Lifecycle Workflows ───────────────────────────────────────────

export interface CreateCampaignWorkflowInput {
  name: string;
  locationQuery: string;
  radiusKm?: number;
  keywords: readonly string[];
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
}

export function createCampaign(
  input: CreateCampaignWorkflowInput,
): WorkflowResult<{ campaign: OutreachCampaign }> {
  try {
    const name = cleanName(input.name);
    if (!name) return { ok: false, error: "Enter a campaign name." };

    const locationQuery = cleanLocation(input.locationQuery);
    if (!locationQuery) {
      return { ok: false, error: "Enter a target town, address, or Eircode." };
    }

    const keywords = cleanKeywords(input.keywords);
    if (keywords.length === 0) {
      return { ok: false, error: "Add at least one target business keyword." };
    }

    const campaign = createOutreachCampaign({
      name,
      locationQuery,
      radiusKm: input.radiusKm,
      keywords,
      offerPitch: cleanOfferPitch(input.offerPitch),
      followUpCount: input.followUpCount,
      followUpGapDays: input.followUpGapDays,
      dailySendCap: input.dailySendCap,
    });

    return { ok: true, campaign };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not create outreach campaign."),
    };
  }
}

export interface UpdateCampaignWorkflowInput {
  name?: string;
  locationQuery?: string;
  lat?: number | null;
  lng?: number | null;
  radiusKm?: number;
  keywords?: readonly string[];
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
}

function buildValidatedCampaignPatch(
  input: UpdateCampaignWorkflowInput,
  opts?: {
    emptyLocationError?: string;
    emptyKeywordsError?: string;
  },
): WorkflowResult<{ patch: UpdateOutreachCampaignPatch }> {
  const patch: UpdateOutreachCampaignPatch = {};

  if (input.name !== undefined) {
    const name = cleanName(input.name);
    if (!name) return { ok: false, error: "Campaign name cannot be empty." };
    patch.name = name;
  }

  if (input.locationQuery !== undefined) {
    const locationQuery = cleanLocation(input.locationQuery);
    if (!locationQuery) {
      return {
        ok: false,
        error: opts?.emptyLocationError ?? "Target location cannot be empty.",
      };
    }
    patch.locationQuery = locationQuery;
  }

  if (input.lat !== undefined) patch.lat = input.lat;
  if (input.lng !== undefined) patch.lng = input.lng;

  if (input.radiusKm !== undefined) {
    patch.radiusKm = Number(input.radiusKm);
  }

  if (input.keywords !== undefined) {
    const keywords = cleanKeywords(input.keywords);
    if (keywords.length === 0) {
      return {
        ok: false,
        error: opts?.emptyKeywordsError ?? "Keep at least one target keyword.",
      };
    }
    patch.keywords = keywords;
  }

  if (input.offerPitch !== undefined) {
    patch.offerPitch = cleanOfferPitch(input.offerPitch);
  }
  if (input.followUpCount !== undefined) {
    patch.followUpCount = Number(input.followUpCount);
  }
  if (input.followUpGapDays !== undefined) {
    patch.followUpGapDays = Number(input.followUpGapDays);
  }
  if (input.dailySendCap !== undefined) {
    patch.dailySendCap = Number(input.dailySendCap);
  }

  return { ok: true, patch };
}

export function updateCampaign(
  campaignId: number,
  input: UpdateCampaignWorkflowInput,
): WorkflowResult<{ campaign: OutreachCampaign }> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const existing = getOutreachCampaign(cid);
    if (!existing) return { ok: false, error: "Campaign not found." };

    const built = buildValidatedCampaignPatch(input);
    if (!built.ok) return built;

    const updated = updateOutreachCampaign(cid, built.patch);
    if (!updated) return { ok: false, error: "Campaign not found." };
    return { ok: true, campaign: updated };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not save campaign settings."),
    };
  }
}

export function deleteCampaign(
  campaignId: number,
): WorkflowResult<{ campaignId: number }> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const deleted = deleteOutreachCampaign(cid);
    if (!deleted) return { ok: false, error: "Campaign not found." };
    return { ok: true, campaignId: cid };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not delete campaign."),
    };
  }
}

export function listCampaignsWithStats(opts?: {
  status?: OutreachCampaignStatus;
}): {
  campaigns: OutreachCampaign[];
  hub: OutreachHubStats;
} {
  const campaigns = listOutreachCampaigns(
    opts?.status ? { status: opts.status } : undefined,
  );
  const hub = getOutreachHubStats();
  return { campaigns, hub };
}

export function setCampaignSendingStatus(
  campaignId: number,
  tenantId: number,
  status: OutreachCampaignStatus,
  adapters?: SendingStatusAdapters,
): WorkflowResult<{ status: OutreachCampaignStatus }> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    if (!isSettableCampaignSendingStatus(status)) {
      return { ok: false, error: "Invalid campaign status." };
    }

    const campaign = getOutreachCampaign(cid);
    if (!campaign) return { ok: false, error: "Campaign not found." };

    const checkEmailConfigured =
      adapters?.isEmailConfigured ?? isEmailConfiguredForTenant;

    if (status === "active") {
      if (!checkEmailConfigured(tenantId)) {
        return {
          ok: false,
          error:
            "Email sending is not configured yet. Connect Gmail, IMAP/SMTP, or a verified sender in Settings -> Email.",
        };
      }
      updateOutreachCampaign(cid, {
        status: "active",
        pauseReason: null,
        consecutiveFailures: 0,
      });
    } else {
      updateOutreachCampaign(cid, {
        status,
        pauseReason: null,
      });
    }

    return { ok: true, status };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not update campaign sending status."),
    };
  }
}

// ── Discovery & Enrichment Workflows ───────────────────────────────────────

export interface CampaignProspectSummary {
  totalProspects: number;
  emailReady: number;
  callList: number;
  suppressed: number;
  alreadyContacted: number;
  pendingEnrichment: number;
}

export function summarizeCampaignProspects(
  campaignId: number,
): CampaignProspectSummary {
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

  return {
    totalProspects: prospects.length,
    emailReady,
    callList,
    suppressed,
    alreadyContacted,
    pendingEnrichment,
  };
}

export interface DiscoverAndEnrichWorkflowOptions {
  updates?: UpdateCampaignWorkflowInput;
  enrichLimit?: number;
}

export type DiscoverAndEnrichWorkflowResult =
  | {
      ok: true;
      campaign: OutreachCampaign;
      discovered: number;
      newCount: number;
      updated: number;
      skippedClosed: number;
      cappedKeywords: number;
      enriched: number;
      enrichEmailReady: number;
      enrichCallList: number;
      failed: number;
      summary: CampaignProspectSummary;
      errors: string[];
    }
  | {
      ok: false;
      error: string;
      campaignId?: number;
      campaignName?: string;
    };

export async function discoverAndEnrichCampaign(
  campaignId: number,
  opts?: DiscoverAndEnrichWorkflowOptions,
  adapters?: DiscoveryAdapters,
): Promise<DiscoverAndEnrichWorkflowResult> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const existing = getOutreachCampaign(cid);
    if (!existing) return { ok: false, error: "Campaign not found." };

    let activeCampaign = existing;
    if (opts?.updates) {
      const built = buildValidatedCampaignPatch(opts.updates, {
        emptyLocationError: "Enter a target town, address, or Eircode.",
        emptyKeywordsError: "Add at least one search keyword first.",
      });
      if (!built.ok) return built;
      if (Object.keys(built.patch).length > 0) {
        activeCampaign = updateOutreachCampaign(cid, built.patch) ?? existing;
      }
    }

    const discoverFn = adapters?.discover ?? discoverBusinessesForCampaign;
    const enrichFn = adapters?.enrich ?? enrichPendingProspectsForCampaign;

    const discovery = await discoverFn(cid);
    if (!discovery.ok) {
      return {
        ok: false,
        error: translateDiscoveryError(discovery.error),
        campaignId: cid,
        campaignName: activeCampaign.name,
      };
    }

    const enrichLimit = opts?.enrichLimit ?? OUTREACH_ENRICH_BATCH_LIMIT;
    const enrich = await enrichFn(cid, enrichLimit);
    const summary = summarizeCampaignProspects(cid);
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

    const campaign = getOutreachCampaign(cid) ?? activeCampaign;

    return {
      ok: true,
      campaign,
      discovered: discovery.discovered,
      newCount: discovery.newCount,
      updated,
      skippedClosed: discovery.skippedClosed,
      cappedKeywords: discovery.cappedKeywords,
      enriched: enrich.enriched,
      enrichEmailReady: enrich.emailReady,
      enrichCallList: enrich.callList,
      failed: enrich.failed,
      summary,
      errors,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Business discovery and enrichment failed."),
    };
  }
}

export interface CreateOrUpdateAndDiscoverInput {
  tenantId: number;
  campaignId?: number | null;
  name?: string;
  preset?: string;
  locationQuery?: string;
  radiusKm?: number;
  keywords?: readonly string[];
  keywordsProvided?: boolean;
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
  enrichLimit?: number;
}

export type CreateOrUpdateAndDiscoverResult =
  | (Extract<DiscoverAndEnrichWorkflowResult, { ok: true }> & {
      createdCampaign: boolean;
    })
  | {
      ok: false;
      error: string;
      campaignId?: number;
      campaignName?: string;
      createdCampaign?: boolean;
    };

/**
 * Create a new draft campaign or reuse an existing one (with atomic validation
 * and preflight Places/research-cap checks so failed inputs never leave orphan
 * rows or partial edits), then run discovery + website enrichment.
 */
export async function createOrUpdateAndDiscoverCampaign(
  input: CreateOrUpdateAndDiscoverInput,
  adapters?: DiscoveryAdapters,
): Promise<CreateOrUpdateAndDiscoverResult> {
  const checkPlaces = adapters?.isPlacesConfigured ?? placesConfigured;
  if (!checkPlaces()) {
    return { ok: false, error: translateDiscoveryError("not_configured") };
  }

  const checkResearchCap =
    adapters?.assertUnderResearchCap ?? assertUnderResearchCap;
  const getDefaultLocation =
    adapters?.getDefaultLocation ?? (() => getBusinessProfile().location.trim());

  const presetIds = OUTREACH_PRESETS.map((p) => p.id);
  let matchedPreset: OutreachPreset | null = null;
  if (input.preset && input.preset.trim()) {
    matchedPreset = findOutreachPreset(input.preset);
    if (!matchedPreset) {
      return {
        ok: false,
        error: `Unknown preset "${input.preset.trim()}". Choose one of: ${presetIds.join(", ")}.`,
      };
    }
  }

  const keywordsProvided =
    input.keywordsProvided ?? input.keywords !== undefined;
  const cleanedKeywords = cleanKeywords(input.keywords);

  if (input.campaignId != null) {
    const cid = parsePositiveInt(input.campaignId);
    if (!cid) return { ok: false, error: "campaignId must be a positive integer." };
    const existing = getOutreachCampaign(cid);
    if (!existing) {
      return { ok: false, error: `Outreach campaign #${cid} was not found.` };
    }

    const patch: UpdateOutreachCampaignPatch = {};
    if (input.name !== undefined) {
      const cleaned = cleanName(input.name);
      if (!cleaned) return { ok: false, error: "Campaign name cannot be empty." };
      patch.name = cleaned;
    }

    if (input.locationQuery !== undefined) {
      const cleaned = cleanLocation(input.locationQuery);
      if (!cleaned) {
        return { ok: false, error: "locationQuery cannot be empty." };
      }
      patch.locationQuery = cleaned;
    } else if (!existing.locationQuery.trim()) {
      const profileLoc = cleanLocation(getDefaultLocation());
      if (!profileLoc) {
        return {
          ok: false,
          error:
            "Campaign has no target location. Provide locationQuery or set the studio location in Business Profile.",
        };
      }
      patch.locationQuery = profileLoc;
    }

    if (input.radiusKm !== undefined) {
      patch.radiusKm = input.radiusKm;
    }

    const existingKeywords = parseKeywordsJson(existing.keywordsJson);
    if (keywordsProvided) {
      if (cleanedKeywords.length === 0) {
        return { ok: false, error: "Provide at least one target search keyword." };
      }
      patch.keywords = cleanedKeywords;
    } else if (existingKeywords.length === 0) {
      if (!matchedPreset) {
        return {
          ok: false,
          error: `Campaign #${existing.id} has no search keywords configured. Provide keywords or choose a preset (${presetIds.join(", ")}).`,
        };
      }
      patch.keywords = [...matchedPreset.keywords];
    }

    if (input.offerPitch !== undefined) {
      patch.offerPitch = cleanOfferPitch(input.offerPitch);
    } else if (matchedPreset && !existing.offerPitch.trim()) {
      patch.offerPitch = matchedPreset.starterOfferPitch;
    }
    if (input.followUpCount !== undefined) {
      patch.followUpCount = input.followUpCount;
    }
    if (input.followUpGapDays !== undefined) {
      patch.followUpGapDays = input.followUpGapDays;
    }
    if (input.dailySendCap !== undefined) {
      patch.dailySendCap = input.dailySendCap;
    }

    try {
      checkResearchCap(input.tenantId);
    } catch (err) {
      if (err instanceof ResearchCapError) {
        return { ok: false, error: translateDiscoveryError("cap_reached") };
      }
      throw err;
    }

    const res = await discoverAndEnrichCampaign(
      existing.id,
      { updates: patch, enrichLimit: input.enrichLimit },
      adapters,
    );
    if (!res.ok) {
      return {
        ...res,
        campaignId: res.campaignId ?? existing.id,
        campaignName: res.campaignName ?? existing.name,
        createdCampaign: false,
      };
    }
    return { ...res, createdCampaign: false };
  }

  const locationQuery = cleanLocation(
    input.locationQuery && input.locationQuery.trim()
      ? input.locationQuery
      : getDefaultLocation(),
  );
  if (!locationQuery) {
    return {
      ok: false,
      error:
        "Provide a locationQuery (town, address, or Eircode) or set the studio location in Business Profile first.",
    };
  }

  if (keywordsProvided && cleanedKeywords.length === 0) {
    return { ok: false, error: "Provide at least one target search keyword." };
  }

  const keywords =
    cleanedKeywords.length > 0
      ? cleanedKeywords
      : matchedPreset
        ? [...matchedPreset.keywords]
        : [];

  if (keywords.length === 0) {
    return {
      ok: false,
      error: `Provide at least one target keyword (e.g. ["accounting firm", "solicitors"]) or choose a preset (${presetIds.join(", ")}).`,
    };
  }

  const radiusKm = input.radiusKm ?? matchedPreset?.defaultRadiusKm ?? 15;
  const offerPitch =
    input.offerPitch !== undefined
      ? cleanOfferPitch(input.offerPitch)
      : (matchedPreset?.starterOfferPitch ?? "");
  const defaultName = matchedPreset
    ? `${matchedPreset.shortLabel} - ${locationQuery}`
    : `${keywords[0]} - ${locationQuery}`;
  const name = cleanName(input.name && input.name.trim() ? input.name : defaultName);

  try {
    checkResearchCap(input.tenantId);
  } catch (err) {
    if (err instanceof ResearchCapError) {
      return { ok: false, error: translateDiscoveryError("cap_reached") };
    }
    throw err;
  }

  const created = createOutreachCampaign({
    name,
    locationQuery,
    radiusKm,
    keywords,
    offerPitch,
    followUpCount: input.followUpCount,
    followUpGapDays: input.followUpGapDays,
    dailySendCap: input.dailySendCap,
    status: "draft",
  });

  const res = await discoverAndEnrichCampaign(
    created.id,
    { enrichLimit: input.enrichLimit },
    adapters,
  );
  if (!res.ok) {
    return {
      ...res,
      campaignId: res.campaignId ?? created.id,
      campaignName: res.campaignName ?? created.name,
      createdCampaign: true,
    };
  }
  return { ...res, createdCampaign: true };
}

// ── Prospect Mutations (Channel, Email, Select, Deselect, Skip, Restore) ───

function resolveCampaignProspects(
  campaignId: number,
  rawIds: readonly number[],
): WorkflowResult<{ campaignId: number; prospects: OutreachProspect[] }> {
  const cid = parsePositiveInt(campaignId);
  if (!cid) return { ok: false, error: "Invalid campaign ID." };
  const campaign = getOutreachCampaign(cid);
  if (!campaign) return { ok: false, error: "Campaign not found." };

  const requestedIds = new Set(
    (Array.isArray(rawIds) ? rawIds : [])
      .map((id) => parsePositiveInt(id))
      .filter((id): id is number => id !== null),
  );
  if (requestedIds.size === 0) {
    return { ok: false, error: "Select at least one prospect first." };
  }

  const prospects = listOutreachProspects(cid).filter((p) =>
    requestedIds.has(p.id),
  );
  if (prospects.length === 0) {
    return { ok: false, error: "No matching prospects found in this campaign." };
  }
  return { ok: true, campaignId: cid, prospects };
}

export function switchProspectChannel(
  campaignId: number,
  prospectId: number,
  channel: OutreachProspectChannel,
): WorkflowResult<{ changed: number }> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    if (!getOutreachCampaign(cid)) {
      return { ok: false, error: "Campaign not found." };
    }
    const pid = parsePositiveInt(prospectId);
    if (!pid) return { ok: false, error: "Invalid prospect ID." };

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }
    if (channel !== "call" && channel !== "email") {
      return { ok: false, error: "Invalid channel." };
    }
    if (prospect.channel === channel) {
      return { ok: true, changed: 0 };
    }
    if (!canChangeProspectChannel(prospect.status)) {
      return {
        ok: false,
        error: `Cannot change channel once prospect is "${prospect.status}".`,
      };
    }

    if (channel === "call") {
      cancelPendingProspectMessages(pid, "Moved to Call List.");
      updateOutreachProspect(pid, {
        channel: "call",
        status: "call_list",
        callStatus: (prospect.callStatus as OutreachCallStatus | null) ?? "to_call",
      });
    } else {
      if (!normalizeEmail(prospect.email)) {
        return {
          ok: false,
          error: "Add a valid email address before switching to email outreach.",
        };
      }
      if (isSuppressed(prospect.email, prospect.websiteDomain)) {
        return {
          ok: false,
          error: "This prospect is on the Do-Not-Contact suppression list.",
        };
      }
      updateOutreachProspect(pid, {
        channel: "email",
        status: "discovered",
        callStatus: null,
      });
    }

    return { ok: true, changed: 1 };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not switch prospect channel."),
    };
  }
}

export function setProspectEmail(
  campaignId: number,
  prospectId: number,
  email: string,
): WorkflowResult<{ changed: number }> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    if (!getOutreachCampaign(cid)) {
      return { ok: false, error: "Campaign not found." };
    }
    const pid = parsePositiveInt(prospectId);
    if (!pid) return { ok: false, error: "Invalid prospect ID." };

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }
    if (!canOverrideProspectEmail(prospect)) {
      return {
        ok: false,
        error:
          "Cannot change email after a prospect has been contacted or suppressed.",
      };
    }

    const normalized = normalizeEmail(email);
    if (!normalized) {
      return { ok: false, error: "Enter a valid email address." };
    }
    if (isSuppressed(normalized, prospect.websiteDomain)) {
      return {
        ok: false,
        error: "That email or domain is on your Do-Not-Contact suppression list.",
      };
    }

    const existingCandidates = parseEmailCandidatesJson(
      prospect.emailCandidatesJson,
    );
    const nextCandidates = [
      normalized,
      ...existingCandidates.filter((c) => c.toLowerCase() !== normalized),
    ];

    const shouldPromoteToEmail =
      prospect.status === "call_list" &&
      (!prospect.callStatus || prospect.callStatus === "to_call");

    updateOutreachProspect(pid, {
      email: normalized,
      emailCandidates: nextCandidates,
      enrichStatus: "enriched",
      enrichError: null,
      ...(shouldPromoteToEmail
        ? { channel: "email", status: "discovered", callStatus: null }
        : {}),
    });

    return { ok: true, changed: 1 };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not update prospect email."),
    };
  }
}

/**
 * Select email-ready, unsuppressed "discovered" prospects for email outreach.
 * Policy (Q4=A): "skipped" prospects are rejected until explicitly restored.
 */
export function selectProspectsForCampaign(
  campaignId: number,
  prospectIds: readonly number[],
): WorkflowResult<{ changed: number }> {
  try {
    const resolved = resolveCampaignProspects(campaignId, prospectIds);
    if (!resolved.ok) return resolved;

    const nonSkippedEligible = resolved.prospects.filter(
      (p) =>
        p.status !== "skipped" &&
        p.channel === "email" &&
        normalizeEmail(p.email) !== null &&
        !isSuppressed(p.email, p.websiteDomain),
    );
    if (nonSkippedEligible.length === 0) {
      if (resolved.prospects.some((p) => p.status === "skipped")) {
        return {
          ok: false,
          error:
            "Skipped prospects must be restored before they can be selected for email outreach.",
        };
      }
      return {
        ok: false,
        error:
          "Only email-ready, unsuppressed prospects can be selected for email outreach.",
      };
    }

    const changed = selectOutreachProspects(nonSkippedEligible.map((p) => p.id));
    return { ok: true, changed };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not select prospects."),
    };
  }
}

export function deselectProspectsForCampaign(
  campaignId: number,
  prospectIds: readonly number[],
): WorkflowResult<{ changed: number }> {
  try {
    const resolved = resolveCampaignProspects(campaignId, prospectIds);
    if (!resolved.ok) return resolved;

    let changed = 0;
    for (const p of resolved.prospects) {
      if (p.status === "selected") {
        updateOutreachProspect(p.id, { status: "discovered" });
        changed++;
      }
    }
    return { ok: true, changed };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not deselect prospects."),
    };
  }
}

export function skipProspectsForCampaign(
  campaignId: number,
  prospectIds: readonly number[],
): WorkflowResult<{ changed: number }> {
  try {
    const resolved = resolveCampaignProspects(campaignId, prospectIds);
    if (!resolved.ok) return resolved;

    const changed = skipOutreachProspects(resolved.prospects.map((p) => p.id));
    return { ok: true, changed };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not skip prospects."),
    };
  }
}

export function restoreSkippedProspectsForCampaign(
  campaignId: number,
  prospectIds: readonly number[],
): WorkflowResult<{ changed: number }> {
  try {
    const resolved = resolveCampaignProspects(campaignId, prospectIds);
    if (!resolved.ok) return resolved;

    let changed = 0;
    for (const p of resolved.prospects) {
      if (!canRestoreProspect(p.status)) continue;
      if (isSuppressed(p.email, p.websiteDomain)) continue;
      if (p.channel === "call" || !normalizeEmail(p.email)) {
        updateOutreachProspect(p.id, {
          channel: "call",
          status: "call_list",
          callStatus: (p.callStatus as OutreachCallStatus | null) ?? "to_call",
        });
      } else {
        updateOutreachProspect(p.id, { status: "discovered" });
      }
      changed++;
    }
    return { ok: true, changed };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not restore prospects."),
    };
  }
}

// ── Drafting, Guarded Draft Edit & Approval Workflows ──────────────────────

export type BatchDraftSelectionMode =
  | "explicit"
  | "selected"
  | "discovered_fallback"
  | "redraft_only";

export interface BatchDraftDiagnostics {
  alreadyDrafted: number;
  approved: number;
  callList: number;
  pendingEnrichment: number;
  alreadyContactedSkipped: number;
}

export interface BatchDraftWorkflowOptions {
  prospectIds?: readonly number[];
  forceRedraft?: boolean;
  maxProspects?: number;
  /**
   * - `true`: skip prospects previously contacted in another campaign across all selection modes.
   * - `"unselected"`: skip prior-contacted prospects only during automatic unselected discovered fallback.
   * - `false` / omitted: do not filter by prior-contact history.
   */
  skipPriorContacted?: boolean | "unselected";
  /**
   * When true and no prospects are in "selected" status, automatically fall back
   * to email-ready "discovered" prospects. Defaults to false.
   */
  includeDiscoveredFallback?: boolean;
  /**
   * When true and explicit prospectIds are supplied, mark eligible "discovered"
   * prospects as "selected" before drafting (never un-skips "skipped" prospects).
   */
  selectExplicitDiscovered?: boolean;
}

export type BatchDraftWorkflowResult = WorkflowResult<{
  campaign: OutreachCampaign;
  selectionMode: BatchDraftSelectionMode;
  eligibleCount: number;
  skippedRejectedCount: number;
  drafted: number;
  skipped: number;
  alreadyContactedSkipped: number;
  remainingEligible: number;
  draftedDiscoveredCount: number;
  diagnostics: BatchDraftDiagnostics;
  errors: string[];
}>;

function buildBatchDraftDiagnostics(
  campaignProspects: readonly OutreachProspect[],
  alreadyContactedSkipped: number,
): BatchDraftDiagnostics {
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
}

/**
 * Unified batch drafting & redrafting workflow with a single bounded
 * concurrency loop. Enforces Q4=A: "skipped" prospects are always rejected and
 * must be restored first. Never approves, queues, or activates sending.
 */
export async function draftCampaignProspects(
  campaignId: number,
  tenantId: number,
  opts?: BatchDraftWorkflowOptions,
  adapters?: DraftAdapters,
): Promise<BatchDraftWorkflowResult> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const campaign = getOutreachCampaign(cid);
    if (!campaign) return { ok: false, error: "Campaign not found." };

    const forceRedraft = opts?.forceRedraft === true;
    const includeDiscoveredFallback = opts?.includeDiscoveredFallback === true;
    const skipPriorMode = opts?.skipPriorContacted ?? false;
    const maxProspects =
      opts?.maxProspects !== undefined
        ? Math.max(1, Math.round(opts.maxProspects))
        : null;

    const campaignProspects = listOutreachProspects(campaign.id);

    if (opts?.prospectIds !== undefined && opts.prospectIds.length === 0) {
      return {
        ok: true,
        campaign,
        selectionMode: "explicit",
        eligibleCount: 0,
        skippedRejectedCount: 0,
        drafted: 0,
        skipped: 0,
        alreadyContactedSkipped: 0,
        remainingEligible: 0,
        draftedDiscoveredCount: 0,
        diagnostics: buildBatchDraftDiagnostics(campaignProspects, 0),
        errors: [],
      };
    }

    const priorKeys =
      skipPriorMode !== false ? listPriorContactedKeys(campaign.id) : null;
    const isPriorContacted = (p: OutreachProspect): boolean => {
      if (!priorKeys) return false;
      const normDomain = normalizeDomain(p.websiteDomain);
      return (
        priorKeys.placeIds.has(p.placeId) ||
        (normDomain !== null && priorKeys.domains.has(normDomain))
      );
    };

    const isBatchEligible = (p: OutreachProspect): boolean => {
      if (p.campaignId !== campaign.id) return false;
      if (p.channel !== "email") return false;
      const email = normalizeEmail(p.email);
      if (!email) return false;
      if (isSuppressed(email, p.websiteDomain)) return false;
      return canDraftProspect(p.status, {
        allowDrafted: forceRedraft,
        allowApproved: false,
      });
    };

    let preSkipped = 0;
    let skippedRejectedCount = 0;
    let alreadyContactedSkipped = 0;
    const eligible: OutreachProspect[] = [];
    let selectionMode: BatchDraftSelectionMode;

    if (opts?.prospectIds !== undefined) {
      selectionMode = "explicit";
      const byId = new Map(campaignProspects.map((p) => [p.id, p]));
      const dedupedIds: number[] = [];
      const seenIds = new Set<number>();
      for (const rawId of opts.prospectIds) {
        const pid = parsePositiveInt(rawId);
        if (!pid) {
          preSkipped++;
          continue;
        }
        if (seenIds.has(pid)) continue;
        seenIds.add(pid);
        dedupedIds.push(pid);
      }

      for (const pid of dedupedIds) {
        const prospect = byId.get(pid);
        if (!prospect) {
          preSkipped++;
          continue;
        }
        if (prospect.status === "skipped") {
          skippedRejectedCount++;
          preSkipped++;
          continue;
        }
        if (!isBatchEligible(prospect)) {
          preSkipped++;
          continue;
        }
        if (skipPriorMode === true && isPriorContacted(prospect)) {
          alreadyContactedSkipped++;
          preSkipped++;
          continue;
        }
        eligible.push(prospect);
      }
    } else {
      const selectedAll = campaignProspects.filter(
        (p) => p.status === "selected",
      );
      const draftedEligible: OutreachProspect[] = [];
      if (forceRedraft) {
        for (const p of campaignProspects) {
          if (p.status !== "drafted" || !isBatchEligible(p)) continue;
          if (skipPriorMode === true && isPriorContacted(p)) {
            alreadyContactedSkipped++;
            preSkipped++;
            continue;
          }
          draftedEligible.push(p);
        }
      }

      const collectDiscoveredFallback = (): OutreachProspect[] => {
        const out: OutreachProspect[] = [];
        for (const p of campaignProspects) {
          if (p.status !== "discovered" || !isBatchEligible(p)) continue;
          if (
            (skipPriorMode === true || skipPriorMode === "unselected") &&
            isPriorContacted(p)
          ) {
            alreadyContactedSkipped++;
            preSkipped++;
            continue;
          }
          out.push(p);
        }
        return out;
      };

      if (selectedAll.length > 0) {
        let selectedEligibleCount = 0;
        for (const p of selectedAll) {
          if (!isBatchEligible(p)) {
            preSkipped++;
            continue;
          }
          if (skipPriorMode === true && isPriorContacted(p)) {
            alreadyContactedSkipped++;
            preSkipped++;
            continue;
          }
          eligible.push(p);
          selectedEligibleCount++;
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
        if (includeDiscoveredFallback) {
          eligible.push(...collectDiscoveredFallback());
        }
        const previewBatch =
          maxProspects !== null ? eligible.slice(0, maxProspects) : eligible;
        selectionMode = previewBatch.some((p) => p.status === "discovered")
          ? "discovered_fallback"
          : "redraft_only";
      } else if (includeDiscoveredFallback) {
        selectionMode = "discovered_fallback";
        eligible.push(...collectDiscoveredFallback());
      } else {
        selectionMode = "selected";
      }
    }

    const batch =
      maxProspects !== null ? eligible.slice(0, maxProspects) : eligible;
    const remainingEligible = Math.max(0, eligible.length - batch.length);
    const draftedDiscoveredCount = batch.filter(
      (p) => p.status === "discovered",
    ).length;

    if (opts?.selectExplicitDiscovered && opts.prospectIds !== undefined) {
      const discoveredIds = batch
        .filter((p) => p.status === "discovered")
        .map((p) => p.id);
      if (discoveredIds.length > 0) {
        selectOutreachProspects(discoveredIds);
      }
    }

    const draftFn: DraftProspectAdapter =
      adapters?.draftProspect ?? draftEmailsForProspect;

    let drafted = 0;
    let skipped = preSkipped;
    const errors: string[] = [];
    let hitCap = false;
    let capRecorded = false;

    await runWithConcurrency(batch, DRAFT_CONCURRENCY, async (prospect) => {
      if (hitCap) {
        skipped++;
        return;
      }

      const allowedStatuses: readonly OutreachProspectStatus[] =
        prospect.status === "drafted" ? ["drafted"] : ["selected", "discovered"];

      const live = getOutreachProspect(prospect.id);
      if (
        !live ||
        live.campaignId !== campaign.id ||
        !allowedStatuses.includes(live.status as OutreachProspectStatus) ||
        checkProspectDraftable(campaign.id, live) !== null
      ) {
        skipped++;
        return;
      }

      try {
        const res = await draftFn(campaign.id, prospect.id, tenantId, {
          allowedStatuses,
        });
        if (res.ok) {
          drafted++;
          return;
        }
        if (res.stateChanged) {
          skipped++;
          return;
        }
        skipped++;
        if (res.aiCapReached || looksLikeAiCapError(res.error)) {
          hitCap = true;
          if (!capRecorded) {
            capRecorded = true;
            errors.push(res.error);
          }
          return;
        }
        errors.push(`${prospect.businessName}: ${res.error}`);
      } catch (err) {
        const message = cleanWorkflowError(err, "Draft generation failed.");
        skipped++;
        if (looksLikeAiCapError(message)) {
          hitCap = true;
          if (!capRecorded) {
            capRecorded = true;
            errors.push(message);
          }
          return;
        }
        errors.push(`${prospect.businessName}: ${message}`);
      }
    });

    const diagnostics = buildBatchDraftDiagnostics(
      campaignProspects,
      alreadyContactedSkipped,
    );

    return {
      ok: true,
      campaign,
      selectionMode,
      eligibleCount: eligible.length,
      skippedRejectedCount,
      drafted,
      skipped,
      alreadyContactedSkipped,
      remainingEligible,
      draftedDiscoveredCount,
      diagnostics,
      errors,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not draft outreach emails."),
    };
  }
}

/**
 * Single-prospect draft / regeneration workflow.
 * Policy (Q4=A): rejects "skipped" prospects (must be restored first), plus
 * call-list, suppressed, and contacted/terminal prospects.
 */
export async function regenerateProspectDraft(
  campaignId: number,
  prospectId: number,
  tenantId: number,
  adapters?: DraftAdapters,
): Promise<WorkflowResult<{ steps: number }>> {
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) {
      return { ok: false, error: "Invalid campaign or prospect ID." };
    }

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    const ineligible = checkProspectDraftable(cid, prospect);
    if (ineligible) {
      return { ok: false, error: ineligible };
    }

    const draftFn: DraftProspectAdapter =
      adapters?.draftProspect ?? draftEmailsForProspect;

    const res = await draftFn(cid, pid, tenantId, {
      allowedStatuses: SINGLE_DRAFTABLE_PROSPECT_STATUSES,
    });
    if (!res.ok) return { ok: false, error: res.error };
    return { ok: true, steps: res.steps };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not regenerate email drafts."),
    };
  }
}

/**
 * Guarded draft editing workflow (delegating to the hardened transactional
 * `updateMessageDraft` store guard). Reverts edited approved/queued steps back
 * to "draft" so unreviewed edits are never dispatched.
 */
export function editMessageDraft(
  campaignId: number,
  messageId: number,
  patch: { subject: string; bodyText: string },
): WorkflowResult<{ message: OutreachMessage }> {
  try {
    const cid = parsePositiveInt(campaignId);
    const mid = parsePositiveInt(messageId);
    if (!cid || !mid) return { ok: false, error: "Invalid message ID." };

    const subject = String(patch.subject ?? "")
      .replace(/\s*\n\s*/g, " ")
      .trim();
    const bodyText = String(patch.bodyText ?? "").trim();
    if (!subject) return { ok: false, error: "Subject line cannot be empty." };
    if (subject.length > OUTREACH_MAX_DRAFT_SUBJECT_LEN) {
      return {
        ok: false,
        error: `Subject line must be ${OUTREACH_MAX_DRAFT_SUBJECT_LEN} characters or fewer.`,
      };
    }
    if (!bodyText) return { ok: false, error: "Email body cannot be empty." };
    if (bodyText.length > OUTREACH_MAX_DRAFT_BODY_LEN) {
      return {
        ok: false,
        error: `Email body must be ${OUTREACH_MAX_DRAFT_BODY_LEN.toLocaleString()} characters or fewer.`,
      };
    }

    const updated = updateMessageDraft(mid, {
      campaignId: cid,
      subject,
      bodyText,
    });
    if (!updated) {
      return { ok: false, error: "Draft message not found in this campaign." };
    }
    return { ok: true, message: updated };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not save draft edits."),
    };
  }
}

export function approveProspect(
  campaignId: number,
  prospectId: number,
): WorkflowResult<{ messages: OutreachMessage[] }> {
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) {
      return { ok: false, error: "Invalid campaign or prospect ID." };
    }

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    const messages = approveProspectMessages(pid);
    return { ok: true, messages };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not approve prospect drafts."),
    };
  }
}

export function approveAllDrafted(
  campaignId: number,
): WorkflowResult<{ approved: number; skipped: number }> {
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    if (!getOutreachCampaign(cid)) {
      return { ok: false, error: "Campaign not found." };
    }

    const res = approveAllDraftedInCampaign(cid);
    return { ok: true, approved: res.approved, skipped: res.skipped };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not approve drafted emails."),
    };
  }
}

// ── Replies, Call List & CRM Promotion Workflows ───────────────────────────

export interface MarkProspectRepliedOptions {
  campaignId?: number;
  repliedAtMs?: number;
  cancelReason?: string;
  promotionReason?: string;
  replySnippet?: string;
  actor?: StageActor;
}

export type MarkProspectRepliedResult =
  | {
      ok: true;
      prospectId: number;
      campaignId: number;
      leadId: number;
      pipelineId: number;
      created: boolean;
    }
  | { ok: false; error: string; markedReplied?: boolean };

/**
 * Single canonical workflow for handling a prospect reply (shared by manual
 * staff marking in `actions.ts` and automated reply detection in `runner.ts`).
 * Cancels pending follow-ups, transitions status to "replied", records
 * `repliedAt` idempotently, and promotes cleanly into the Corporate & B2B CRM.
 */
export async function markProspectRepliedAndPromote(
  prospectId: number,
  opts?: MarkProspectRepliedOptions,
): Promise<MarkProspectRepliedResult> {
  try {
    const pid = parsePositiveInt(prospectId);
    if (!pid) return { ok: false, error: "Invalid campaign or prospect ID." };

    let expectedCampaignId: number | null = null;
    if (opts?.campaignId !== undefined) {
      expectedCampaignId = parsePositiveInt(opts.campaignId);
      if (!expectedCampaignId) {
        return { ok: false, error: "Invalid campaign or prospect ID." };
      }
    }

    const prospect = getOutreachProspect(pid);
    if (
      !prospect ||
      (expectedCampaignId !== null &&
        prospect.campaignId !== expectedCampaignId)
    ) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    const actor: StageActor = opts?.actor ?? "user";
    const cancelReason =
      opts?.cancelReason ??
      (actor === "automation"
        ? "Recipient replied."
        : "Marked replied by staff.");
    const promotionReason =
      opts?.promotionReason ??
      (actor === "automation" ? "email_reply" : "manual_reply");

    cancelPendingProspectMessages(pid, cancelReason);
    updateOutreachProspect(pid, {
      status: "replied",
      repliedAt: prospect.repliedAt ?? opts?.repliedAtMs ?? Date.now(),
    });

    const promo = await promoteProspectToCrm(pid, {
      reason: promotionReason,
      replySnippet: opts?.replySnippet?.trim() || undefined,
      actor,
    });

    if (!promo.ok) {
      return { ok: false, error: promo.error, markedReplied: true };
    }

    return {
      ok: true,
      prospectId: pid,
      campaignId: prospect.campaignId,
      leadId: promo.leadId,
      pipelineId: promo.pipelineId,
      created: promo.created,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not mark prospect as replied."),
    };
  }
}

export function updateCallProspect(
  campaignId: number,
  prospectId: number,
  input: { callStatus: OutreachCallStatus; callNotes: string },
): WorkflowResult<{ prospectId: number }> {
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) {
      return { ok: false, error: "Invalid campaign or prospect ID." };
    }
    if (!isValidCallStatus(input.callStatus)) {
      return { ok: false, error: "Invalid call outcome." };
    }

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    updateOutreachProspect(pid, {
      callStatus: input.callStatus,
      callNotes: String(input.callNotes ?? "")
        .trim()
        .slice(0, OUTREACH_MAX_CALL_NOTES_LEN),
    });

    return { ok: true, prospectId: pid };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not save call list update."),
    };
  }
}

export async function promoteProspect(
  campaignId: number,
  prospectId: number,
  opts?: { reason?: string; actor?: StageActor },
): Promise<
  WorkflowResult<{ leadId: number; pipelineId: number; created: boolean }>
> {
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) {
      return { ok: false, error: "Invalid campaign or prospect ID." };
    }

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    const promo = await promoteProspectToCrm(pid, {
      reason:
        opts?.reason?.trim() ||
        (prospect.channel === "call" ? "call_interested" : "manual_promote"),
      actor: opts?.actor ?? "user",
    });

    if (!promo.ok) return { ok: false, error: promo.error };
    return {
      ok: true,
      leadId: promo.leadId,
      pipelineId: promo.pipelineId,
      created: promo.created,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(
        err,
        "Could not promote prospect to Corporate & B2B CRM.",
      ),
    };
  }
}

// ── Do-Not-Contact Suppressions ────────────────────────────────────────────

export interface AddSuppressionWorkflowInput {
  target?: string;
  email?: string | null;
  domain?: string | null;
  reason?: OutreachSuppressionReason;
  sourceProspectId?: number | null;
  campaignId?: number | null;
}

export function addOutreachSuppression(
  input: AddSuppressionWorkflowInput,
): WorkflowResult<{
  suppression: OutreachSuppression;
  campaignId?: number;
}> {
  try {
    const reason: OutreachSuppressionReason =
      input.reason && isValidSuppressionReason(input.reason)
        ? input.reason
        : "manual";

    let email: string | null = input.email?.trim() ? input.email.trim() : null;
    let domain: string | null = input.domain?.trim()
      ? input.domain.trim()
      : null;

    if (!email && !domain && input.target?.trim()) {
      const raw = input.target.trim();
      if (raw.includes("@")) {
        const norm = normalizeEmail(raw);
        if (!norm) {
          return {
            ok: false,
            error: "Enter a valid email address or domain.",
          };
        }
        email = norm;
      } else {
        const normDomain = normalizeDomain(raw);
        if (!normDomain) {
          return {
            ok: false,
            error: "Enter a valid email address or domain.",
          };
        }
        domain = normDomain;
      }
    }

    let sourceProspectId: number | null = null;
    let resolvedCampaignId = parsePositiveInt(input.campaignId) ?? undefined;
    if (input.sourceProspectId != null) {
      const pid = parsePositiveInt(input.sourceProspectId);
      if (!pid) return { ok: false, error: "Invalid prospect ID." };
      const p = getOutreachProspect(pid);
      if (!p) return { ok: false, error: "Prospect not found." };
      if (
        resolvedCampaignId !== undefined &&
        p.campaignId !== resolvedCampaignId
      ) {
        return {
          ok: false,
          error: "Prospect does not belong to this campaign.",
        };
      }
      sourceProspectId = p.id;
      resolvedCampaignId ??= p.campaignId;
    }

    const suppression = addSuppression({
      email,
      domain,
      reason,
      sourceProspectId,
    });

    return { ok: true, suppression, campaignId: resolvedCampaignId };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(
        err,
        "Could not add entry to Do-Not-Contact list.",
      ),
    };
  }
}

export function removeOutreachSuppression(
  suppressionId: number,
): WorkflowResult<{ id: number }> {
  try {
    const id = parsePositiveInt(suppressionId);
    if (!id) return { ok: false, error: "Invalid suppression ID." };
    const removed = removeSuppression(id);
    if (!removed) return { ok: false, error: "Suppression entry not found." };
    return { ok: true, id };
  } catch (err) {
    return {
      ok: false,
      error: cleanWorkflowError(err, "Could not remove suppression entry."),
    };
  }
}
