import { notFound } from "next/navigation";

import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getEmailProviderForTenant } from "@/lib/email";
import {
  OUTREACH_HARD_DAILY_CAP,
  isWithinBusinessSendWindow,
  normalizeDomain,
} from "@/lib/outreach/model";
import {
  countSentTodayForCampaign,
  countSentTodayForTenant,
  getOutreachCampaign,
  isSuppressed,
  listCampaignMessages,
  listOutreachProspects,
  listPriorContactedKeys,
  type OutreachSocialLinks,
} from "@/lib/outreach/store";
import { placesConfigured } from "@/lib/research/places";
import {
  OutreachWorkspaceClient,
  type OutreachWorkspaceMessage,
  type OutreachWorkspaceProspect,
} from "@/components/outreach/OutreachWorkspaceClient";

export const dynamic = "force-dynamic";

function parseStringArray(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  } catch {
    return [];
  }
}

function parseSocialLinks(rawJson: string): OutreachSocialLinks {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const rec = parsed as Record<string, unknown>;
    return {
      ...(typeof rec.instagram === "string" ? { instagram: rec.instagram } : {}),
      ...(typeof rec.facebook === "string" ? { facebook: rec.facebook } : {}),
      ...(typeof rec.linkedin === "string" ? { linkedin: rec.linkedin } : {}),
    };
  } catch {
    return {};
  }
}

function parseInitialTab(
  raw: string | string[] | undefined,
): "discover" | "draft" | "sending" {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const normalized =
    typeof first === "string" ? first.trim().toLowerCase() : "";
  if (normalized === "draft" || normalized === "drafts") return "draft";
  if (normalized === "sending" || normalized === "call" || normalized === "calls") {
    return "sending";
  }
  return "discover";
}

export default async function CorporateOutreachCampaignPage(props: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string | string[] }>;
}) {
  await requireAdminPage();

  const params = await props.params;
  const searchParams = await props.searchParams;
  const initialTab = parseInitialTab(searchParams?.tab);
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    notFound();
  }

  const campaign = getOutreachCampaign(id);
  if (!campaign) {
    notFound();
  }

  const tenantId = getCurrentMembership()!.tenant.id;
  const rawProspects = listOutreachProspects(campaign.id);
  const rawMessages = listCampaignMessages(campaign.id);
  const priorKeys = listPriorContactedKeys(campaign.id);

  const nowMs = Date.now();
  const sentToday = countSentTodayForCampaign(campaign.id, nowMs);
  const tenantSentToday = countSentTodayForTenant(nowMs);
  const withinSendWindow = isWithinBusinessSendWindow(nowMs);
  const hasPlaces = placesConfigured();
  const emailProvider = getEmailProviderForTenant(tenantId);

  const prospects: OutreachWorkspaceProspect[] = rawProspects.map((p) => {
    const parsedCandidates = parseStringArray(p.emailCandidatesJson);
    const emailCandidates =
      p.email && !parsedCandidates.includes(p.email)
        ? [p.email, ...parsedCandidates]
        : parsedCandidates;
    const normDomain = normalizeDomain(p.websiteDomain);
    const previouslyContacted =
      priorKeys.placeIds.has(p.placeId) ||
      (normDomain !== null && priorKeys.domains.has(normDomain));

    return {
      id: p.id,
      campaignId: p.campaignId,
      placeId: p.placeId,
      businessName: p.businessName,
      category: p.category,
      address: p.address,
      distanceKm: p.distanceKm,
      rating: p.rating,
      reviewCount: p.reviewCount,
      phone: p.phone,
      websiteUrl: p.websiteUrl,
      websiteDomain: p.websiteDomain,
      googleMapsUrl: p.googleMapsUrl,
      email: p.email,
      emailCandidates,
      contactPageUrl: p.contactPageUrl,
      socialLinks: parseSocialLinks(p.socialLinksJson),
      siteSummary: p.siteSummary,
      enrichStatus: p.enrichStatus,
      enrichError: p.enrichError,
      channel: p.channel,
      status: p.status,
      callStatus: p.callStatus,
      callNotes: p.callNotes,
      promotedLeadId: p.promotedLeadId,
      lastContactedAt: p.lastContactedAt,
      repliedAt: p.repliedAt,
      previouslyContacted,
      isSuppressed: isSuppressed(p.email, p.websiteDomain),
    };
  });

  const messagesByProspect: Record<number, OutreachWorkspaceMessage[]> = {};
  for (const m of rawMessages) {
    const arr = (messagesByProspect[m.prospectId] ??= []);
    arr.push({
      id: m.id,
      campaignId: m.campaignId,
      prospectId: m.prospectId,
      step: m.step,
      subject: m.subject,
      bodyText: m.bodyText,
      status: m.status,
      scheduledFor: m.scheduledFor,
      sentAt: m.sentAt,
      error: m.error,
    });
  }

  return (
    <OutreachWorkspaceClient
      campaign={{
        id: campaign.id,
        name: campaign.name,
        locationQuery: campaign.locationQuery,
        radiusKm: campaign.radiusKm,
        keywords: parseStringArray(campaign.keywordsJson),
        offerPitch: campaign.offerPitch,
        followUpCount: campaign.followUpCount,
        followUpGapDays: campaign.followUpGapDays,
        dailySendCap: campaign.dailySendCap,
        status: campaign.status,
        consecutiveFailures: campaign.consecutiveFailures,
        pauseReason: campaign.pauseReason,
        pipelineId: campaign.pipelineId,
        createdAt: campaign.createdAt,
        updatedAt: campaign.updatedAt,
      }}
      prospects={prospects}
      messagesByProspect={messagesByProspect}
      pacing={{
        sentToday,
        tenantSentToday,
        hardDailyCap: OUTREACH_HARD_DAILY_CAP,
        withinSendWindow,
      }}
      placesConfigured={hasPlaces}
      emailProvider={emailProvider}
      initialTab={initialTab}
    />
  );
}
