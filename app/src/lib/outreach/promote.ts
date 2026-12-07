import "server-only";

import type { OutreachCampaign, OutreachProspect } from "@/lib/db/schema";
import { getLead } from "@/lib/leads";
import { enquiryArrived } from "@/lib/leads/intake";
import {
  createPipeline,
  getPipeline,
  listPipelines,
} from "@/lib/pipeline/pipelineRepo";
import type { StageActor } from "@/lib/pipeline/stageEvents";
import {
  cancelPendingProspectMessages,
  getOutreachCampaign,
  getOutreachProspect,
  updateOutreachCampaign,
  updateOutreachProspect,
} from "./store";

export const CORPORATE_PIPELINE_NAME = "Corporate & B2B";

export interface PromoteProspectOptions {
  reason?: string;
  replySnippet?: string;
  actor?: StageActor;
}

export type PromoteProspectResult =
  | { ok: true; leadId: number; pipelineId: number; created: boolean }
  | { ok: false; error: string };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Find an existing "Corporate & B2B" pipeline (case-insensitive) or create one
 * cloned from the tenant's default board stages. When `campaignId` is provided
 * and the campaign's `pipelineId` is unset (or points to a deleted board),
 * persists the resolved `pipelineId` onto `outreach_campaigns`.
 */
export function ensureCorporatePipeline(campaignId?: number): number {
  const campaign =
    campaignId != null ? getOutreachCampaign(campaignId) : null;
  if (campaign?.pipelineId != null && getPipeline(campaign.pipelineId) != null) {
    return campaign.pipelineId;
  }

  const targetLower = CORPORATE_PIPELINE_NAME.toLowerCase();
  const existing = listPipelines().find(
    (p) => p.name.trim().toLowerCase() === targetLower,
  );
  const pipelineId = existing
    ? existing.id
    : createPipeline({ name: CORPORATE_PIPELINE_NAME }).id;

  if (campaign && campaign.pipelineId !== pipelineId) {
    updateOutreachCampaign(campaign.id, { pipelineId });
  }

  return pipelineId;
}

function formatPromotionNotes(
  campaign: OutreachCampaign,
  prospect: OutreachProspect,
  opts?: PromoteProspectOptions,
): string {
  const lines: string[] = [`Corporate outreach campaign: ${campaign.name}`];

  const reason = opts?.reason?.trim();
  if (reason) lines.push(`Promotion reason: ${reason}`);
  if (prospect.category.trim()) lines.push(`Category: ${prospect.category.trim()}`);
  if (prospect.address.trim()) lines.push(`Address: ${prospect.address.trim()}`);
  if (prospect.distanceKm != null && Number.isFinite(prospect.distanceKm)) {
    lines.push(`Distance: ${prospect.distanceKm.toFixed(1)} km`);
  }
  if (prospect.websiteUrl?.trim()) {
    lines.push(`Website: ${prospect.websiteUrl.trim()}`);
  }
  if (prospect.googleMapsUrl?.trim()) {
    lines.push(`Google Maps: ${prospect.googleMapsUrl.trim()}`);
  }

  const callNotes = prospect.callNotes.trim();
  if (callNotes) {
    lines.push(`Call notes: ${callNotes.slice(0, 600)}`);
  }

  const replySnippet = opts?.replySnippet?.trim();
  if (replySnippet) {
    lines.push(`Reply snippet: ${replySnippet.slice(0, 600)}`);
  }

  const siteSummary = prospect.siteSummary.trim();
  if (siteSummary) {
    lines.push(`Website summary: ${siteSummary.slice(0, 400)}`);
  }

  return lines.join("\n");
}

/**
 * Promote a corporate outreach prospect into the tenant's "Corporate & B2B" CRM
 * pipeline via Enquiry Intake (`channel: "corporate_outreach"`).
 *
 * Idempotent: if `prospect.promotedLeadId` already points to an existing lead,
 * returns that lead without duplicating cards or notes. Quiet placement ensures
 * zero consumer auto-welcomes, nurture blasts, or outbound AI calls fire.
 */
export async function promoteProspectToCrm(
  prospectId: number,
  opts?: PromoteProspectOptions,
): Promise<PromoteProspectResult> {
  try {
    const prospect = getOutreachProspect(prospectId);
    if (!prospect) {
      return { ok: false, error: "Prospect not found." };
    }

    const campaign = getOutreachCampaign(prospect.campaignId);
    if (!campaign) {
      return { ok: false, error: "Outreach campaign not found." };
    }

    const pipelineId = ensureCorporatePipeline(campaign.id);

    if (prospect.promotedLeadId != null) {
      const existingLead = getLead(prospect.promotedLeadId);
      if (existingLead) {
        return {
          ok: true,
          leadId: existingLead.id,
          pipelineId: existingLead.pipelineId || pipelineId,
          created: false,
        };
      }
    }

    const formattedNotes = formatPromotionNotes(campaign, prospect, opts);

    const enquiry = await enquiryArrived({
      channel: "corporate_outreach",
      outreachProspectId: prospect.id,
      pipelineId,
      person: {
        fullName: prospect.businessName,
        email: prospect.email,
        phone: prospect.phone,
      },
      campaign: campaign.name,
      notes: formattedNotes,
      actor: opts?.actor ?? "user",
    });

    cancelPendingProspectMessages(
      prospect.id,
      "Promoted to Corporate & B2B CRM pipeline.",
    );

    updateOutreachProspect(prospect.id, {
      promotedLeadId: enquiry.lead.id,
      ...(prospect.status === "replied" ? {} : { status: "promoted" as const }),
    });

    return {
      ok: true,
      leadId: enquiry.lead.id,
      pipelineId: enquiry.lead.pipelineId || pipelineId,
      created: enquiry.outcome === "created",
    };
  } catch (err) {
    console.error(
      `[outreach/promote] promoteProspectToCrm(${prospectId}) failed:`,
      err,
    );
    return { ok: false, error: errorMessage(err) };
  }
}
