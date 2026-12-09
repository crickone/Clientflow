"use server";

import { revalidatePath } from "next/cache";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import type {
  OutreachCallStatus,
  OutreachCampaignStatus,
  OutreachProspectChannel,
  OutreachSuppressionReason,
} from "@/lib/outreach/store";
import {
  addOutreachSuppression,
  approveAllDrafted,
  approveProspect,
  createCampaign,
  deleteCampaign,
  deselectProspectsForCampaign,
  discoverAndEnrichCampaign,
  draftCampaignProspects,
  editMessageDraft,
  markProspectRepliedAndPromote,
  promoteProspect,
  regenerateProspectDraft,
  removeOutreachSuppression,
  restoreSkippedProspectsForCampaign,
  selectProspectsForCampaign,
  setCampaignSendingStatus,
  setProspectEmail,
  skipProspectsForCampaign,
  switchProspectChannel,
  updateCallProspect,
  updateCampaign,
} from "@/lib/outreach/workflows";

function revalidateOutreach(campaignId?: number, includeLeads = false): void {
  revalidatePath("/marketing/outreach");
  if (campaignId != null && Number.isInteger(campaignId) && campaignId > 0) {
    revalidatePath(`/marketing/outreach/${campaignId}`);
  }
  if (includeLeads) {
    revalidatePath("/leads");
  }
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
  const res = createCampaign(input);
  if (!res.ok) return res;
  revalidateOutreach();
  return { ok: true, campaignId: res.campaign.id };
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
  const res = updateCampaign(campaignId, input);
  if (!res.ok) return res;
  revalidateOutreach(res.campaign.id);
  return { ok: true };
}

export async function deleteOutreachCampaignAction(
  campaignId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const res = deleteCampaign(campaignId);
  if (!res.ok) return res;
  revalidateOutreach();
  return { ok: true };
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
  const res = await discoverAndEnrichCampaign(campaignId, { updates });
  if (!res.ok) return { ok: false, error: res.error };

  revalidateOutreach(res.campaign.id);
  return {
    ok: true,
    discovered: res.discovered,
    newCount: res.newCount,
    skippedClosed: res.skippedClosed,
    cappedKeywords: res.cappedKeywords,
    enriched: res.enriched,
    emailReady: res.enrichEmailReady,
    callList: res.enrichCallList,
    failed: res.failed,
  };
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

  let res: { ok: true; changed: number } | { ok: false; error: string };
  if (input.mode === "set_channel") {
    res = switchProspectChannel(input.campaignId, input.prospectId, input.channel);
  } else if (input.mode === "set_email") {
    res = setProspectEmail(input.campaignId, input.prospectId, input.email);
  } else if (input.mode === "select") {
    res = selectProspectsForCampaign(input.campaignId, input.prospectIds);
  } else if (input.mode === "deselect") {
    res = deselectProspectsForCampaign(input.campaignId, input.prospectIds);
  } else if (input.mode === "skip") {
    res = skipProspectsForCampaign(input.campaignId, input.prospectIds);
  } else {
    res = restoreSkippedProspectsForCampaign(input.campaignId, input.prospectIds);
  }

  if (!res.ok) return res;
  if (res.changed > 0 || input.mode !== "set_channel") {
    revalidateOutreach(input.campaignId);
  }
  return res;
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
  const tenantId = getCurrentMembership()!.tenant.id;
  const hasExplicitIds = Array.isArray(prospectIds) && prospectIds.length > 0;

  const res = await draftCampaignProspects(campaignId, tenantId, {
    ...(hasExplicitIds
      ? { prospectIds, selectExplicitDiscovered: true }
      : {}),
  });
  if (!res.ok) return res;

  if (hasExplicitIds && res.eligibleCount === 0) {
    if (res.skippedRejectedCount > 0) {
      return {
        ok: false,
        error: "Skipped prospects must be restored before drafting.",
      };
    }
    return {
      ok: false,
      error: "No eligible email-ready prospects were selected for drafting.",
    };
  }

  revalidateOutreach(res.campaign.id);
  return {
    ok: true,
    drafted: res.drafted,
    skipped: res.skipped,
    errors: res.errors,
  };
}

export async function regenerateProspectDraftAction(
  campaignId: number,
  prospectId: number,
): Promise<{ ok: true; steps: number } | { ok: false; error: string }> {
  await requireAdmin();
  const tenantId = getCurrentMembership()!.tenant.id;
  const res = await regenerateProspectDraft(campaignId, prospectId, tenantId);
  if (!res.ok) return res;
  revalidateOutreach(campaignId);
  return { ok: true, steps: res.steps };
}

export async function saveMessageDraftAction(
  campaignId: number,
  messageId: number,
  patch: { subject: string; bodyText: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const res = editMessageDraft(campaignId, messageId, patch);
  if (!res.ok) return res;
  revalidateOutreach(campaignId);
  return { ok: true };
}

export async function approveProspectAction(
  campaignId: number,
  prospectId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const res = approveProspect(campaignId, prospectId);
  if (!res.ok) return res;
  revalidateOutreach(campaignId);
  return { ok: true };
}

export async function approveAllDraftedAction(
  campaignId: number,
): Promise<
  | { ok: true; approved: number; skipped: number }
  | { ok: false; error: string }
> {
  await requireAdmin();
  const res = approveAllDrafted(campaignId);
  if (!res.ok) return res;
  revalidateOutreach(campaignId);
  return { ok: true, approved: res.approved, skipped: res.skipped };
}

// ── Sending Status, Replies, Call List & CRM Promotion ─────────────────────

export async function setCampaignSendingStatusAction(
  campaignId: number,
  status: OutreachCampaignStatus,
): Promise<
  | { ok: true; status: OutreachCampaignStatus }
  | { ok: false; error: string }
> {
  await requireAdmin();
  const tenantId = getCurrentMembership()!.tenant.id;
  const res = setCampaignSendingStatus(campaignId, tenantId, status);
  if (!res.ok) return res;
  revalidateOutreach(campaignId);
  return res;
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
  const res = await markProspectRepliedAndPromote(prospectId, {
    campaignId,
    replySnippet,
    actor: "user",
  });
  if (res.ok || res.markedReplied) {
    revalidateOutreach(campaignId, true);
  }
  if (!res.ok) return { ok: false, error: res.error };
  return {
    ok: true,
    leadId: res.leadId,
    pipelineId: res.pipelineId,
    created: res.created,
  };
}

export async function updateCallProspectAction(
  campaignId: number,
  prospectId: number,
  input: { callStatus: OutreachCallStatus; callNotes: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const res = updateCallProspect(campaignId, prospectId, input);
  if (!res.ok) return res;
  revalidateOutreach(campaignId);
  return { ok: true };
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
  const res = await promoteProspect(campaignId, prospectId, {
    reason,
    actor: "user",
  });
  revalidateOutreach(campaignId, true);
  return res;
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
  | {
      ok: true;
      id: number;
      email: string | null;
      domain: string | null;
      reason: string;
    }
  | { ok: false; error: string }
> {
  await requireAdmin();
  const res = addOutreachSuppression(input);
  if (!res.ok) return res;
  revalidateOutreach(res.campaignId);
  return {
    ok: true,
    id: res.suppression.id,
    email: res.suppression.email,
    domain: res.suppression.domain,
    reason: res.suppression.reason,
  };
}

export async function removeSuppressionAction(
  suppressionId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const res = removeOutreachSuppression(suppressionId);
  if (!res.ok) return res;
  revalidateOutreach();
  return { ok: true };
}
