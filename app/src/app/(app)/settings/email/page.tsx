import Link from "next/link";

import { PageHeader } from "@/components/layout/PageHeader";
import { requireAdminPage, getCurrentMembership } from "@/lib/auth";
import { getEmailSender, hasEmailApiKey, getEmailProvider } from "@/lib/email";
import { getGmailConnection, isDriveConnected } from "@/lib/gmail";
import { getImapConnection } from "@/lib/imapEmail";
import { mailgunRouteDomain } from "@/lib/mailgunRoute";
import { mailgunFromAddress } from "@/lib/mailgunRouteModel";
import { googleConfigured } from "@/lib/google/oauth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { EmailSettingsForm } from "@/components/settings/EmailSettingsForm";
import { GmailConnectCard } from "@/components/settings/GmailConnectCard";
import { ImapConnectCard } from "@/components/settings/ImapConnectCard";

export const dynamic = "force-dynamic";

export default async function EmailSettingsPage(
  props: {
    searchParams: Promise<{ connected?: string; error?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  await requireAdminPage();
  const tenantId = getCurrentMembership()!.tenant.id;
  const sender = getEmailSender();
  const apiKeyPresent = hasEmailApiKey();
  const business = getBusinessProfile();
  const gmail = getGmailConnection(tenantId);
  const driveConnected = isDriveConnected(tenantId);
  const imap = getImapConnection(tenantId);
  const provider = getEmailProvider();
  const routeDomain = imap ? mailgunRouteDomain(tenantId) : null;
  const sendsAs = imap && routeDomain ? mailgunFromAddress(imap.email, routeDomain) : null;

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Settings"
        title="Email"
        subtitle="Send staff invites and email your clients — from your own Gmail or your own domain."
        actions={
          <Link
            href="/campaigns/domains"
            style={{ fontSize: 13, color: "var(--text-secondary)", textDecoration: "underline" }}
          >
            Broadcast sending domain
          </Link>
        }
      />

      <GmailConnectCard
        connectedEmail={gmail?.email ?? null}
        googleConfigured={googleConfigured()}
        active={provider === "gmail"}
        driveConnected={driveConnected}
        connectedParam={searchParams.connected ?? null}
        errorParam={searchParams.error ?? null}
      />

      <div style={{ height: 16 }} />

      <EmailSettingsForm
        initial={sender}
        apiKeyPresent={apiKeyPresent}
        businessName={business.businessName}
        gmailActive={provider === "gmail"}
      />

      <div style={{ height: 16 }} />

      <ImapConnectCard connection={imap} active={provider === "imap"} sendsAs={sendsAs} />
    </div>
  );
}
