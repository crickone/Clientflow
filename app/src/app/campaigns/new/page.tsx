import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { isImageGenConfigured } from "@/lib/ai/image/falClient";
import { getEmailSender } from "@/lib/email";
import { listLibraryAssets } from "@/lib/image/library";
import { listContactTags } from "@/lib/marketing/campaigns";
import { getSendingDomain } from "@/lib/marketing/domains";
import { marketingFromEmailForDomain, resolveMarketingReplyTo } from "@/lib/marketing/senderAddress";
import { emailMediaUrl } from "@/lib/marketing/emailMediaToken";
import { compileCampaignEmail } from "@/lib/marketing/emailRender";
import { PageHeader } from "@/components/layout/PageHeader";
import { CampaignEditor } from "@/components/campaigns/CampaignEditor";

export const dynamic = "force-dynamic";

export default async function NewCampaignPage() {
  await requireAdminPage();
  const tenantId = getCurrentMembership()!.tenant.id;

  // Prefill from/name from the tenant's configured sender identity (Settings
  // -> Email) when one exists — the same identity one-to-one client emails
  // and automations already send from. Both editable; neither required to
  // come from here.
  const sender = getEmailSender();
  const domain = getSendingDomain(tenantId);
  const defaultFromEmail = marketingFromEmailForDomain(sender.fromEmail, domain?.domain);
  const replyToEmail = resolveMarketingReplyTo(sender, defaultFromEmail);
  const tags = listContactTags();
  const profile = getBusinessProfile();
  const initialPreview = compileCampaignEmail({
    tenantId,
    baseUrl: null,
    subject: "",
    preheader: null,
    plainBody: "",
    design: null,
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

  return (
    <div className="app-page" style={{ maxWidth: 1260 }}>
      <Link href="/campaigns" className="cp-back">
        <ArrowLeft size={14} /> Email blasts
      </Link>
      <PageHeader
        eyebrow="Email marketing"
        title="New campaign"
        subtitle="Compose an editorial or plain-text email for your mailing list. Saved as a draft until you're ready."
      />
      <CampaignEditor
        campaign={null}
        availableTags={tags}
        defaultFromName={sender.fromName}
        defaultFromEmail={defaultFromEmail}
        sendingDomain={domain?.domain ?? null}
        sendingDomainVerified={domain?.state === "verified"}
        replyToEmail={replyToEmail}
        initialDesign={null}
        initialPreviewHtml={initialPreview.html}
        libraryPhotos={libraryPhotos}
        imageGenEnabled={imageGenEnabled}
        defaultCtaUrl={defaultCtaUrl}
      />
    </div>
  );
}
