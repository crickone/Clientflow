"use server";

import { revalidatePath } from "next/cache";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { isEmailConfiguredForTenant } from "@/lib/email";
import { discoverBusinessesForCampaign } from "@/lib/outreach/discover";
import {
  draftEmailsForProspect,
  draftEmailsForSelectedProspects,
} from "@/lib/outreach/draft";
import { enrichPendingProspectsForCampaign } from "@/lib/outreach/enrich";
import {
  OUTREACH_MAX_KEYWORDS,
  normalizeDomain,
  normalizeEmail,
} from "@/lib/outreach/model";
import { promoteProspectToCrm } from "@/lib/outreach/promote";
import {
  addSuppression,
  approveAllDraftedInCampaign,
  approveProspectMessages,
  cancelPendingProspectMessages,
  createOutreachCampaign,
  deleteOutreachCampaign,
  getOutreachCampaign,
  getOutreachProspect,
  isSuppressed,
  listCampaignMessages,
  listOutreachProspects,
  removeSuppression,
  selectOutreachProspects,
  skipOutreachProspects,
  updateMessageDraft,
  updateOutreachCampaign,
  updateOutreachProspect,
  type OutreachCallStatus,
  type OutreachCampaignStatus,
  type OutreachProspectChannel,
  type OutreachSuppressionReason,
} from "@/lib/outreach/store";

const CONTACTED_OR_TERMINAL_STATUSES = new Set<string>([
  "sending",
  "sent",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
]);

const EMAIL_LOCKED_STATUSES = new Set<string>([
  "sending",
  "sent",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
]);

const MESSAGE_EDIT_BLOCKED_PROSPECT_STATUSES = new Set<string>([
  "unsubscribed",
  "bounced",
  "skipped",
  "replied",
  "promoted",
]);

const MAX_DRAFT_SUBJECT_LEN = 300;
const MAX_DRAFT_BODY_LEN = 10_000;

const VALID_CALL_STATUSES = new Set<OutreachCallStatus>([
  "to_call",
  "left_message",
  "spoke",
  "interested",
  "not_interested",
]);

const VALID_CAMPAIGN_STATUSES = new Set<OutreachCampaignStatus>([
  "active",
  "paused",
  "complete",
]);

const VALID_SUPPRESSION_REASONS = new Set<OutreachSuppressionReason>([
  "unsubscribed",
  "replied_no",
  "bounced",
  "manual",
]);

function parsePositiveInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function cleanError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim().slice(0, 300);
  }
  return fallback;
}

function cleanKeywords(raw: readonly string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const trimmed = String(item ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= OUTREACH_MAX_KEYWORDS) break;
  }
  return out;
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

function revalidateOutreach(campaignId?: number, includeLeads = false): void {
  revalidatePath("/marketing/outreach");
  if (campaignId != null && Number.isInteger(campaignId) && campaignId > 0) {
    revalidatePath(`/marketing/outreach/${campaignId}`);
  }
  if (includeLeads) {
    revalidatePath("/leads");
  }
}

function translateDiscoveryError(error: string): string {
  if (error === "not_configured") {
    return "Google Places API key is not configured yet. Add GOOGLE_PLACES_API_KEY to discover local businesses.";
  }
  if (error === "cap_reached") {
    return "This account has reached its monthly local business research cap.";
  }
  return error;
}

// ── Campaign CRUD ──────────────────────────────────────────────────────────

export interface CreateOutreachCampaignActionInput {
  name: string;
  locationQuery: string;
  radiusKm?: number;
  keywords: string[];
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
}

export async function createOutreachCampaignAction(
  input: CreateOutreachCampaignActionInput,
): Promise<{ ok: true; campaignId: number } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    if (!name) return { ok: false, error: "Enter a campaign name." };

    const locationQuery = String(input.locationQuery ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);
    if (!locationQuery) {
      return { ok: false, error: "Enter a target town, address, or Eircode." };
    }

    const keywords = cleanKeywords(input.keywords);
    if (keywords.length === 0) {
      return { ok: false, error: "Add at least one target business keyword." };
    }

    const created = createOutreachCampaign({
      name,
      locationQuery,
      radiusKm: input.radiusKm,
      keywords,
      offerPitch: String(input.offerPitch ?? "").trim().slice(0, 2500),
      followUpCount: input.followUpCount,
      followUpGapDays: input.followUpGapDays,
      dailySendCap: input.dailySendCap,
    });

    revalidateOutreach();
    return { ok: true, campaignId: created.id };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not create outreach campaign."),
    };
  }
}

export interface UpdateOutreachCampaignActionInput {
  name?: string;
  locationQuery?: string;
  radiusKm?: number;
  keywords?: string[];
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
}

export async function updateOutreachCampaignAction(
  campaignId: number,
  input: UpdateOutreachCampaignActionInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const existing = getOutreachCampaign(cid);
    if (!existing) return { ok: false, error: "Campaign not found." };

    const patch: Parameters<typeof updateOutreachCampaign>[1] = {};

    if (input.name !== undefined) {
      const name = String(input.name).replace(/\s+/g, " ").trim().slice(0, 140);
      if (!name) return { ok: false, error: "Campaign name cannot be empty." };
      patch.name = name;
    }

    if (input.locationQuery !== undefined) {
      const locationQuery = String(input.locationQuery)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200);
      if (!locationQuery) {
        return { ok: false, error: "Target location cannot be empty." };
      }
      patch.locationQuery = locationQuery;
      if (locationQuery.toLowerCase() !== existing.locationQuery.trim().toLowerCase()) {
        patch.lat = null;
        patch.lng = null;
      }
    }

    if (input.radiusKm !== undefined) patch.radiusKm = Number(input.radiusKm);
    if (input.keywords !== undefined) {
      const keywords = cleanKeywords(input.keywords);
      if (keywords.length === 0) {
        return { ok: false, error: "Keep at least one target keyword." };
      }
      patch.keywords = keywords;
    }
    if (input.offerPitch !== undefined) {
      patch.offerPitch = String(input.offerPitch).trim().slice(0, 2500);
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

    updateOutreachCampaign(cid, patch);
    revalidateOutreach(cid);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not save campaign settings."),
    };
  }
}

export async function deleteOutreachCampaignAction(
  campaignId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const deleted = deleteOutreachCampaign(cid);
    if (!deleted) return { ok: false, error: "Campaign not found." };
    revalidateOutreach();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not delete campaign."),
    };
  }
}

// ── Discovery & Enrichment ─────────────────────────────────────────────────

export interface DiscoverAndEnrichActionResult {
  ok: true;
  discovered: number;
  newCount: number;
  skippedClosed: number;
  cappedKeywords: number;
  enriched: number;
  emailReady: number;
  callList: number;
  failed: number;
}

export async function discoverAndEnrichAction(
  campaignId: number,
  updates?: {
    locationQuery?: string;
    radiusKm?: number;
    keywords?: string[];
  },
): Promise<DiscoverAndEnrichActionResult | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const existing = getOutreachCampaign(cid);
    if (!existing) return { ok: false, error: "Campaign not found." };

    if (updates) {
      const patch: Parameters<typeof updateOutreachCampaign>[1] = {};
      if (updates.locationQuery !== undefined) {
        const locationQuery = String(updates.locationQuery)
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 200);
        if (!locationQuery) {
          return { ok: false, error: "Enter a target town, address, or Eircode." };
        }
        patch.locationQuery = locationQuery;
        if (locationQuery.toLowerCase() !== existing.locationQuery.trim().toLowerCase()) {
          patch.lat = null;
          patch.lng = null;
        }
      }
      if (updates.radiusKm !== undefined) {
        patch.radiusKm = Number(updates.radiusKm);
      }
      if (updates.keywords !== undefined) {
        const keywords = cleanKeywords(updates.keywords);
        if (keywords.length === 0) {
          return { ok: false, error: "Add at least one search keyword first." };
        }
        patch.keywords = keywords;
      }
      if (Object.keys(patch).length > 0) {
        updateOutreachCampaign(cid, patch);
      }
    }

    const discovery = await discoverBusinessesForCampaign(cid);
    if (!discovery.ok) {
      return { ok: false, error: translateDiscoveryError(discovery.error) };
    }

    const enrich = await enrichPendingProspectsForCampaign(cid, 40);
    revalidateOutreach(cid);

    return {
      ok: true,
      discovered: discovery.discovered,
      newCount: discovery.newCount,
      skippedClosed: discovery.skippedClosed,
      cappedKeywords: discovery.cappedKeywords,
      enriched: enrich.enriched,
      emailReady: enrich.emailReady,
      callList: enrich.callList,
      failed: enrich.failed,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Business discovery and enrichment failed."),
    };
  }
}

// ── Prospect Selection, Channel Switch & Email Override ────────────────────

export type SetProspectSelectionInput =
  | {
      campaignId: number;
      mode: "select" | "deselect" | "skip" | "restore";
      prospectIds: number[];
    }
  | {
      campaignId: number;
      mode: "set_channel";
      prospectId: number;
      channel: OutreachProspectChannel;
    }
  | {
      campaignId: number;
      mode: "set_email";
      prospectId: number;
      email: string;
    };

export async function setProspectSelectionAction(
  input: SetProspectSelectionInput,
): Promise<{ ok: true; changed: number } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(input.campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const campaign = getOutreachCampaign(cid);
    if (!campaign) return { ok: false, error: "Campaign not found." };

    if (input.mode === "set_channel") {
      const pid = parsePositiveInt(input.prospectId);
      if (!pid) return { ok: false, error: "Invalid prospect ID." };
      const prospect = getOutreachProspect(pid);
      if (!prospect || prospect.campaignId !== cid) {
        return { ok: false, error: "Prospect not found in this campaign." };
      }
      if (input.channel !== "call" && input.channel !== "email") {
        return { ok: false, error: "Invalid channel." };
      }
      if (prospect.channel === input.channel) {
        return { ok: true, changed: 0 };
      }
      if (CONTACTED_OR_TERMINAL_STATUSES.has(prospect.status)) {
        return {
          ok: false,
          error: `Cannot change channel once prospect is "${prospect.status}".`,
        };
      }
      if (input.channel === "call") {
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
      revalidateOutreach(cid);
      return { ok: true, changed: 1 };
    }

    if (input.mode === "set_email") {
      const pid = parsePositiveInt(input.prospectId);
      if (!pid) return { ok: false, error: "Invalid prospect ID." };
      const prospect = getOutreachProspect(pid);
      if (!prospect || prospect.campaignId !== cid) {
        return { ok: false, error: "Prospect not found in this campaign." };
      }
      if (
        EMAIL_LOCKED_STATUSES.has(prospect.status) ||
        prospect.lastContactedAt != null
      ) {
        return {
          ok: false,
          error: "Cannot change email after a prospect has been contacted or suppressed.",
        };
      }
      const normalized = normalizeEmail(input.email);
      if (!normalized) {
        return { ok: false, error: "Enter a valid email address." };
      }
      if (isSuppressed(normalized, prospect.websiteDomain)) {
        return {
          ok: false,
          error: "That email or domain is on your Do-Not-Contact suppression list.",
        };
      }

      const existingCandidates = parseEmailCandidatesJson(prospect.emailCandidatesJson);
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
      revalidateOutreach(cid);
      return { ok: true, changed: 1 };
    }

    const rawIds = Array.isArray(input.prospectIds) ? input.prospectIds : [];
    const requestedIds = new Set(
      rawIds.map((id) => parsePositiveInt(id)).filter((id): id is number => id !== null),
    );
    if (requestedIds.size === 0) {
      return { ok: false, error: "Select at least one prospect first." };
    }

    const campaignProspects = listOutreachProspects(cid).filter((p) =>
      requestedIds.has(p.id),
    );
    if (campaignProspects.length === 0) {
      return { ok: false, error: "No matching prospects found in this campaign." };
    }

    let changed = 0;
    if (input.mode === "select") {
      const eligibleIds = campaignProspects
        .filter(
          (p) =>
            p.channel === "email" &&
            normalizeEmail(p.email) !== null &&
            !isSuppressed(p.email, p.websiteDomain),
        )
        .map((p) => p.id);
      if (eligibleIds.length === 0) {
        return {
          ok: false,
          error: "Only email-ready, unsuppressed prospects can be selected for email outreach.",
        };
      }
      changed = selectOutreachProspects(eligibleIds);
    } else if (input.mode === "deselect") {
      for (const p of campaignProspects) {
        if (p.status === "selected") {
          updateOutreachProspect(p.id, { status: "discovered" });
          changed++;
        }
      }
    } else if (input.mode === "skip") {
      changed = skipOutreachProspects(campaignProspects.map((p) => p.id));
    } else if (input.mode === "restore") {
      for (const p of campaignProspects) {
        if (p.status !== "skipped") continue;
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
    }

    revalidateOutreach(cid);
    return { ok: true, changed };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not update prospect selection."),
    };
  }
}

// ── Drafting & Approval ────────────────────────────────────────────────────

export async function draftSelectedProspectsAction(
  campaignId: number,
  prospectIds?: number[],
): Promise<
  | { ok: true; drafted: number; skipped: number; errors: string[] }
  | { ok: false; error: string }
> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const campaign = getOutreachCampaign(cid);
    if (!campaign) return { ok: false, error: "Campaign not found." };

    const tenantId = getCurrentMembership()!.tenant.id;

    let allowIds: number[] | undefined;
    if (Array.isArray(prospectIds) && prospectIds.length > 0) {
      const requested = new Set(
        prospectIds
          .map((id) => parsePositiveInt(id))
          .filter((id): id is number => id !== null),
      );
      const validProspects = listOutreachProspects(cid).filter(
        (p) =>
          requested.has(p.id) &&
          normalizeEmail(p.email) !== null &&
          !isSuppressed(p.email, p.websiteDomain),
      );
      if (validProspects.length === 0) {
        return {
          ok: false,
          error: "No eligible email-ready prospects were selected for drafting.",
        };
      }
      const toSelect = validProspects
        .filter((p) => p.status === "discovered" || p.status === "skipped")
        .map((p) => p.id);
      if (toSelect.length > 0) {
        selectOutreachProspects(toSelect);
      }
      allowIds = validProspects.map((p) => p.id);
    }

    const res = await draftEmailsForSelectedProspects(
      cid,
      tenantId,
      allowIds ? { prospectIds: allowIds } : undefined,
    );
    revalidateOutreach(cid);
    return {
      ok: true,
      drafted: res.drafted,
      skipped: res.skipped,
      errors: res.errors,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not draft outreach emails."),
    };
  }
}

export async function regenerateProspectDraftAction(
  campaignId: number,
  prospectId: number,
): Promise<{ ok: true; steps: number } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) return { ok: false, error: "Invalid campaign or prospect ID." };

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    const tenantId = getCurrentMembership()!.tenant.id;
    const res = await draftEmailsForProspect(cid, pid, tenantId);
    if (!res.ok) return { ok: false, error: res.error };

    revalidateOutreach(cid);
    return { ok: true, steps: res.steps };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not regenerate email drafts."),
    };
  }
}

export async function saveMessageDraftAction(
  campaignId: number,
  messageId: number,
  patch: { subject: string; bodyText: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    const mid = parsePositiveInt(messageId);
    if (!cid || !mid) return { ok: false, error: "Invalid message ID." };

    const subject = String(patch.subject ?? "").replace(/\s*\n\s*/g, " ").trim();
    const bodyText = String(patch.bodyText ?? "").trim();
    if (!subject) return { ok: false, error: "Subject line cannot be empty." };
    if (subject.length > MAX_DRAFT_SUBJECT_LEN) {
      return {
        ok: false,
        error: `Subject line must be ${MAX_DRAFT_SUBJECT_LEN} characters or fewer.`,
      };
    }
    if (!bodyText) return { ok: false, error: "Email body cannot be empty." };
    if (bodyText.length > MAX_DRAFT_BODY_LEN) {
      return {
        ok: false,
        error: `Email body must be ${MAX_DRAFT_BODY_LEN.toLocaleString()} characters or fewer.`,
      };
    }

    const existing = listCampaignMessages(cid).find((m) => m.id === mid);
    if (!existing) {
      return { ok: false, error: "Draft message not found in this campaign." };
    }
    if (
      existing.status !== "draft" &&
      existing.status !== "approved" &&
      existing.status !== "queued"
    ) {
      return {
        ok: false,
        error: `Cannot edit a message in status "${existing.status}".`,
      };
    }
    const prospect = getOutreachProspect(existing.prospectId);
    if (
      !prospect ||
      prospect.campaignId !== cid ||
      MESSAGE_EDIT_BLOCKED_PROSPECT_STATUSES.has(prospect.status)
    ) {
      return {
        ok: false,
        error: "Cannot edit drafts for a skipped, replied, promoted, or suppressed prospect.",
      };
    }

    const updated = updateMessageDraft(mid, { subject, bodyText });
    if (!updated) return { ok: false, error: "Draft message not found." };

    revalidateOutreach(cid);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not save draft edits."),
    };
  }
}

export async function approveProspectAction(
  campaignId: number,
  prospectId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) return { ok: false, error: "Invalid campaign or prospect ID." };

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    approveProspectMessages(pid);
    revalidateOutreach(cid);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not approve prospect drafts."),
    };
  }
}

export async function approveAllDraftedAction(
  campaignId: number,
): Promise<{ ok: true; approved: number; skipped: number } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    const campaign = getOutreachCampaign(cid);
    if (!campaign) return { ok: false, error: "Campaign not found." };

    const res = approveAllDraftedInCampaign(cid);
    revalidateOutreach(cid);
    return { ok: true, approved: res.approved, skipped: res.skipped };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not approve drafted emails."),
    };
  }
}

// ── Sending Status, Replies, Call List & CRM Promotion ─────────────────────

export async function setCampaignSendingStatusAction(
  campaignId: number,
  status: OutreachCampaignStatus,
): Promise<{ ok: true; status: OutreachCampaignStatus } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    if (!cid) return { ok: false, error: "Invalid campaign ID." };
    if (!VALID_CAMPAIGN_STATUSES.has(status)) {
      return { ok: false, error: "Invalid campaign status." };
    }

    const campaign = getOutreachCampaign(cid);
    if (!campaign) return { ok: false, error: "Campaign not found." };

    const tenantId = getCurrentMembership()!.tenant.id;
    if (status === "active") {
      if (!isEmailConfiguredForTenant(tenantId)) {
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

    revalidateOutreach(cid);
    return { ok: true, status };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not update campaign sending status."),
    };
  }
}

export async function markProspectRepliedAction(
  campaignId: number,
  prospectId: number,
  replySnippet?: string,
): Promise<
  | { ok: true; leadId: number; pipelineId: number; created: boolean }
  | { ok: false; error: string }
> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) return { ok: false, error: "Invalid campaign or prospect ID." };

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    cancelPendingProspectMessages(pid, "Marked replied by staff.");
    updateOutreachProspect(pid, {
      status: "replied",
      repliedAt: prospect.repliedAt ?? Date.now(),
    });

    const promo = await promoteProspectToCrm(pid, {
      reason: "manual_reply",
      replySnippet: replySnippet?.trim() || undefined,
      actor: "user",
    });

    revalidateOutreach(cid, true);
    if (!promo.ok) {
      return { ok: false, error: promo.error };
    }

    return {
      ok: true,
      leadId: promo.leadId,
      pipelineId: promo.pipelineId,
      created: promo.created,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not mark prospect as replied."),
    };
  }
}

export async function updateCallProspectAction(
  campaignId: number,
  prospectId: number,
  input: { callStatus: OutreachCallStatus; callNotes: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) return { ok: false, error: "Invalid campaign or prospect ID." };

    if (!VALID_CALL_STATUSES.has(input.callStatus)) {
      return { ok: false, error: "Invalid call outcome." };
    }

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    updateOutreachProspect(pid, {
      callStatus: input.callStatus,
      callNotes: String(input.callNotes ?? "").trim().slice(0, 2000),
    });

    revalidateOutreach(cid);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not save call list update."),
    };
  }
}

export async function promoteProspectAction(
  campaignId: number,
  prospectId: number,
  reason?: string,
): Promise<
  | { ok: true; leadId: number; pipelineId: number; created: boolean }
  | { ok: false; error: string }
> {
  await requireAdmin();
  try {
    const cid = parsePositiveInt(campaignId);
    const pid = parsePositiveInt(prospectId);
    if (!cid || !pid) return { ok: false, error: "Invalid campaign or prospect ID." };

    const prospect = getOutreachProspect(pid);
    if (!prospect || prospect.campaignId !== cid) {
      return { ok: false, error: "Prospect not found in this campaign." };
    }

    const promo = await promoteProspectToCrm(pid, {
      reason:
        reason?.trim() ||
        (prospect.channel === "call" ? "call_interested" : "manual_promote"),
      actor: "user",
    });

    revalidateOutreach(cid, true);
    if (!promo.ok) {
      return { ok: false, error: promo.error };
    }

    return {
      ok: true,
      leadId: promo.leadId,
      pipelineId: promo.pipelineId,
      created: promo.created,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not promote prospect to Corporate & B2B CRM."),
    };
  }
}

// ── Do-Not-Contact Suppressions ────────────────────────────────────────────

export interface AddSuppressionActionInput {
  target?: string;
  email?: string | null;
  domain?: string | null;
  reason?: OutreachSuppressionReason;
  sourceProspectId?: number | null;
  campaignId?: number | null;
}

export async function addSuppressionAction(
  input: AddSuppressionActionInput,
): Promise<
  | { ok: true; id: number; email: string | null; domain: string | null; reason: string }
  | { ok: false; error: string }
> {
  await requireAdmin();
  try {
    const reason: OutreachSuppressionReason =
      input.reason && VALID_SUPPRESSION_REASONS.has(input.reason)
        ? input.reason
        : "manual";

    let email: string | null = input.email?.trim() ? input.email.trim() : null;
    let domain: string | null = input.domain?.trim() ? input.domain.trim() : null;

    if (!email && !domain && input.target?.trim()) {
      const raw = input.target.trim();
      if (raw.includes("@")) {
        const norm = normalizeEmail(raw);
        if (!norm) {
          return { ok: false, error: "Enter a valid email address or domain." };
        }
        email = norm;
      } else {
        const normDomain = normalizeDomain(raw);
        if (!normDomain) {
          return { ok: false, error: "Enter a valid email address or domain." };
        }
        domain = normDomain;
      }
    }

    let sourceProspectId: number | null = null;
    let revalidateCampaignId = parsePositiveInt(input.campaignId) ?? undefined;
    if (input.sourceProspectId != null) {
      const pid = parsePositiveInt(input.sourceProspectId);
      if (!pid) {
        return { ok: false, error: "Invalid prospect ID." };
      }
      const p = getOutreachProspect(pid);
      if (!p) {
        return { ok: false, error: "Prospect not found." };
      }
      if (
        revalidateCampaignId !== undefined &&
        p.campaignId !== revalidateCampaignId
      ) {
        return { ok: false, error: "Prospect does not belong to this campaign." };
      }
      sourceProspectId = p.id;
      revalidateCampaignId ??= p.campaignId;
    }

    const row = addSuppression({
      email,
      domain,
      reason,
      sourceProspectId,
    });

    revalidateOutreach(revalidateCampaignId);
    return {
      ok: true,
      id: row.id,
      email: row.email,
      domain: row.domain,
      reason: row.reason,
    };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not add entry to Do-Not-Contact list."),
    };
  }
}

export async function removeSuppressionAction(
  suppressionId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  try {
    const id = parsePositiveInt(suppressionId);
    if (!id) return { ok: false, error: "Invalid suppression ID." };
    const removed = removeSuppression(id);
    if (!removed) return { ok: false, error: "Suppression entry not found." };
    revalidateOutreach();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: cleanError(err, "Could not remove suppression entry."),
    };
  }
}
