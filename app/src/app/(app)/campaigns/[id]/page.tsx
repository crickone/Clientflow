import { notFound } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, ArrowLeft } from "lucide-react";

import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getEmailSender } from "@/lib/email";
import { isImageGenConfigured } from "@/lib/ai/image/falClient";
import { listLibraryAssets } from "@/lib/image/library";
import { findCampaignForExternalAsset } from "@/lib/campaigns/store";
import { getCampaign, listContactTags, resolveAudience } from "@/lib/marketing/campaigns";
import { getSendingDomain } from "@/lib/marketing/domains";
import { getEmailDesign } from "@/lib/marketing/emailDesignStore";
import { emailMediaUrl } from "@/lib/marketing/emailMediaToken";
import { compileCampaignEmail } from "@/lib/marketing/emailRender";
import { lastScheduleError } from "@/lib/marketing/schedule";
import { resolveMarketingReplyTo } from "@/lib/marketing/senderAddress";
import { ScheduleSendCard } from "@/components/campaigns/ScheduleSendCard";
import { getSendStats } from "@/lib/marketing/sendStats";
import type { SendStats } from "@/lib/marketing/sendStatsModel";
import { getTenantDbById } from "@/lib/db/tenant";
import { PageHeader } from "@/components/layout/PageHeader";
import { CampaignEditor } from "@/components/campaigns/CampaignEditor";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";

export const dynamic = "force-dynamic";

// Delivery-stats tiles, in funnel order. Cumulative by send (sendStatsModel):
// an email that was opened and clicked counts in Delivered, Opened and Clicked.
const STAT_ITEMS: { key: keyof SendStats; label: string }[] = [
  { key: "sent", label: "Sent" },
  { key: "delivered", label: "Delivered" },
  { key: "opened", label: "Opened" },
  { key: "clicked", label: "Clicked" },
  { key: "bounced", label: "Bounced" },
  { key: "complained", label: "Complained" },
  { key: "unsubscribed", label: "Unsubscribed" },
  { key: "failed", label: "Failed" },
];

export default async function CampaignDetailPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  await requireAdminPage();
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();

  const campaign = getCampaign(id);
  if (!campaign) notFound();

  const tenantId = getCurrentMembership()!.tenant.id;
  const domain = getSendingDomain(tenantId);
  const sender = getEmailSender();
  const replyToEmail = resolveMarketingReplyTo(sender, campaign.fromEmail);
  const scheduleErr = lastScheduleError(campaign);
  const tags = listContactTags();
  const profile = getBusinessProfile();
  const initialDesign = getEmailDesign(id);
  const initialPreview = compileCampaignEmail({
    tenantId,
    baseUrl: null,
    subject: campaign.subject,
    preheader: campaign.preheader,
    plainBody: campaign.bodyHtml,
    design: initialDesign,
    unsubscribeUrl: "#unsubscribe",
  });
  const libraryPhotos = listLibraryAssets()
    .filter((a: { kind?: string | null }) => a.kind !== "video" && a.kind !== "file")
    .map((a) => ({
      id: a.id,
      label: a.label || a.originalName || `Photo ${a.id}`,
      thumbUrl:
        emailMediaUrl(null, { tenantId, assetId: a.id, width: 640, graded: false }) ??
        `/api/content-studio/image-library/file/${encodeURIComponent(a.filename)}`,
    }));
  const imageGenEnabled = isImageGenConfigured();
  const defaultCtaUrl = profile.website?.trim() || null;
  // As-of-last-save recipient count (not a live/unsaved preview) — cheap to
  // compute here since resolveAudience just needs the campaign's own
  // (already parsed) audience field.
  const recipientCount = resolveAudience(campaign).emails.length;

  // Live delivery stats, read fresh from campaign_sends + email_events every
  // render rather than the campaign's persisted `stats` JSON. Only meaningful
  // once a campaign has left 'draft' (nothing has been sent yet before that).
  const showStats = campaign.status !== "draft";
  const counts = showStats ? getSendStats(getTenantDbById(tenantId), [id]) : null;
  const linkedKit = findCampaignForExternalAsset("email_campaign", id);

  return (
    <div className="app-page" style={{ maxWidth: 1260 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        {linkedKit ? (
          <>
            <Link href={`/marketing/campaigns/${linkedKit.id}`} className="cp-back">
              <ArrowLeft size={14} /> {linkedKit.name}
            </Link>
            <Link href="/campaigns" className="cp-back">
              All email blasts
            </Link>
          </>
        ) : (
          <Link href="/campaigns" className="cp-back">
            <ArrowLeft size={14} /> Email blasts
          </Link>
        )}
      </div>
      <PageHeader
        eyebrow="Email marketing"
        title={campaign.name}
        subtitle={`Status: ${campaign.status}`}
      />
      {scheduleErr && campaign.status === "draft" && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 10,
            padding: "12px 14px",
            marginBottom: 20,
            borderRadius: 10,
            background: "rgba(248,113,113,0.1)",
            border: "1px solid rgba(248,113,113,0.32)",
            color: "var(--text-primary)",
            fontSize: 14.5,
            lineHeight: 1.5,
          }}
        >
          <AlertTriangle size={16} style={{ color: "var(--danger, #f87171)", flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Last scheduled send did not go out:</strong> {scheduleErr}
          </div>
        </div>
      )}
      <CampaignEditor
        campaign={campaign}
        availableTags={tags}
        recipientCount={recipientCount}
        sendingDomain={domain?.domain ?? null}
        sendingDomainVerified={domain?.state === "verified"}
        replyToEmail={replyToEmail}
        initialDesign={initialDesign}
        initialPreviewHtml={initialPreview.html}
        libraryPhotos={libraryPhotos}
        imageGenEnabled={imageGenEnabled}
        defaultCtaUrl={defaultCtaUrl}
      />
      <ScheduleSendCard
        campaignId={campaign.id}
        status={campaign.status}
        scheduledAt={campaign.scheduledAt}
        lastError={scheduleErr}
      />
      {counts && (
        <Card style={{ padding: 20, marginTop: 24 }}>
          <CardLabel>Delivery stats</CardLabel>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
              gap: 20,
              marginTop: 4,
            }}
          >
            {STAT_ITEMS.map(({ key, label }) => (
              <div key={key}>
                <CardValue style={{ fontSize: 29 }}>{counts[key].toLocaleString()}</CardValue>
                <div style={{ color: "var(--text-tertiary)", fontSize: 13, marginTop: 4 }}>{label}</div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
