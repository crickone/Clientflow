import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getEmailProviderForTenant } from "@/lib/email";
import {
  getOutreachHubStats,
  listOutreachCampaigns,
  listSuppressions,
  type OutreachCampaignStats,
} from "@/lib/outreach/store";
import { placesConfigured } from "@/lib/research/places";
import {
  OutreachHubClient,
  type OutreachHubCampaignRow,
  type OutreachHubSuppressionRow,
} from "@/components/outreach/OutreachHubClient";

export const dynamic = "force-dynamic";

function parseKeywords(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  } catch {
    return [];
  }
}

function emptyStats(campaignId: number): OutreachCampaignStats {
  return {
    campaignId,
    totalProspects: 0,
    emailReadyCount: 0,
    selectedCount: 0,
    draftedCount: 0,
    approvedCount: 0,
    sendingCount: 0,
    sentProspectCount: 0,
    repliedCount: 0,
    promotedCount: 0,
    callListCount: 0,
    callListOpenCount: 0,
    suppressedCount: 0,
    emailsSentTotal: 0,
    emailsSentToday: 0,
  };
}

export default async function CorporateOutreachHubPage() {
  await requireAdminPage();

  const tenantId = getCurrentMembership()!.tenant.id;
  const campaigns = listOutreachCampaigns();
  const hubStats = getOutreachHubStats();
  const suppressions = listSuppressions();
  const hasPlaces = placesConfigured();
  const emailProvider = getEmailProviderForTenant(tenantId);
  const profile = getBusinessProfile();

  const campaignRows: OutreachHubCampaignRow[] = campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    locationQuery: c.locationQuery,
    radiusKm: c.radiusKm,
    keywords: parseKeywords(c.keywordsJson),
    offerPitch: c.offerPitch,
    followUpCount: c.followUpCount,
    followUpGapDays: c.followUpGapDays,
    dailySendCap: c.dailySendCap,
    status: c.status,
    pauseReason: c.pauseReason,
    pipelineId: c.pipelineId,
    createdAt: c.createdAt,
    stats: hubStats.byCampaign[c.id] ?? emptyStats(c.id),
  }));

  const suppressionRows: OutreachHubSuppressionRow[] = suppressions.map((s) => ({
    id: s.id,
    email: s.email,
    domain: s.domain,
    reason: s.reason,
    createdAt: s.createdAt,
  }));

  return (
    <OutreachHubClient
      campaigns={campaignRows}
      summary={{
        activeCampaigns: hubStats.activeCampaigns,
        totalCampaigns: hubStats.totalCampaigns,
        contactedThisWeek: hubStats.contactedThisWeek,
        repliesTotal: hubStats.repliesTotal,
        callListRemaining: hubStats.callListRemaining,
        sentTodayTenant: hubStats.sentTodayTenant,
        hardDailyCap: hubStats.hardDailyCap,
        suppressionCount: hubStats.suppressionCount,
      }}
      suppressions={suppressionRows}
      placesConfigured={hasPlaces}
      emailProvider={emailProvider}
      defaultLocation={profile.location}
      businessName={profile.businessName}
    />
  );
}
