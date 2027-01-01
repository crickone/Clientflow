import "server-only";

import { cache } from "react";
import { controlSqlite } from "@/lib/db/control";
import { getEmailSenderForTenant, hasEmailApiKey } from "@/lib/email";
import { listFacebookPages } from "@/lib/facebook/pages";
import { getGmailConnection, isDriveConnected } from "@/lib/gmail";
import { canCollectDirectDebit, getGoCardlessConnection } from "@/lib/gocardless/connection";
import { getGoogleBusinessConnection } from "@/lib/google/business";
import { getImapConnection } from "@/lib/imapEmail";
import { getInBodyConnection, isInBodyConnected } from "@/lib/inbody/connection";
import { getSendingDomain } from "@/lib/marketing/domains";
import { getMetaConnectionForTenant } from "@/lib/social/publisher";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import { getVoiceAgentConfigForTenant } from "@/lib/voice/config";
import { getWhatsAppStandingForTenant } from "@/lib/whatsapp/config";
import { toE164 } from "@/lib/whatsapp/phone";

/**
 * Tenant integration standing: the single tenant-scoped registry that answers
 * whether each of the 10 external integrations is `connected`,
 * `needs_attention`, or `not_connected`, plus its safe identity and
 * sub-capabilities.
 *
 * Every read takes an explicit `tenantId` (never ambient request state) and
 * assembles views field-by-field so secrets (OAuth tokens, IMAP passwords,
 * Whapi tokens, InBody API keys / webhook secrets) can never leak across the
 * seam. Onboarding, Setup, Dashboard requirements, Settings, and Platform
 * Console all read from this one module.
 */

export type IntegrationState = "connected" | "needs_attention" | "not_connected";

export interface IntegrationStandingEntry {
  state: IntegrationState;
  /** Human-readable identifying detail (email, domain, account, page, E.164 phone). Never a secret. */
  identity: string | null;
  /** Concise operator-facing status or remediation note. */
  detail: string | null;
  /** Optional short badge for tiles (e.g. "Test mode", "Sandbox", "Pick listing"). */
  badgeText: string | null;
  connectedAt: number | null;
  lastUsedAt: number | null;
}

export interface GmailStanding extends IntegrationStandingEntry {
  hasDriveScope: boolean;
}

export interface SendingDomainStanding extends IntegrationStandingEntry {
  verified: boolean;
  domain: string | null;
  dnsRecordCount: number;
}

export interface CustomEmailStanding extends IntegrationStandingEntry {
  /** True when ANY outbound email channel (Gmail, IMAP/SMTP, or Resend sender) is ready. */
  hasAnyEmail: boolean;
  /** True when Resend API key + tenant sender email are both configured. */
  hasResendSender: boolean;
}

export interface GoogleBusinessStanding extends IntegrationStandingEntry {
  hasAccount: boolean;
  hasListing: boolean;
  hasSearchConsole: boolean;
  hasAnalytics: boolean;
}

export interface FacebookPageStanding {
  pageId: string;
  pageName: string | null;
  state: "connected" | "needs_attention";
  subscribedAt: number | null;
  createdAt: number;
}

export interface MetaPostingStanding extends IntegrationStandingEntry {
  pageId: string | null;
  igUserId: string | null;
}

export interface FacebookStanding extends IntegrationStandingEntry {
  pages: FacebookPageStanding[];
  posting: MetaPostingStanding;
  hasLeadAdsPage: boolean;
  hasSubscribedLeadPage: boolean;
  hasPostingConnection: boolean;
}

export interface StripeStanding extends IntegrationStandingEntry {
  accountId: string | null;
  livemode: boolean;
  chargesEnabled: boolean;
  canTakePayments: boolean;
}

export interface GoCardlessStanding extends IntegrationStandingEntry {
  organisationId: string | null;
  environment: "live" | "sandbox" | null;
  verificationStatus: "successful" | "in_review" | "action_required" | null;
  canCollectDirectDebit: boolean;
}

export interface WhatsAppStanding extends IntegrationStandingEntry {
  configured: boolean;
  channel: string | null;
  webhookHeaderMode: boolean;
}

export interface VoiceStanding extends IntegrationStandingEntry {
  provisioned: boolean;
  fromNumber: string | null;
  inboundEnabled: boolean;
}

export interface InBodyStanding extends IntegrationStandingEntry {
  configured: boolean;
  region: string | null;
  lastTestOk: boolean | null;
}

export interface TenantIntegrationStanding {
  tenantId: number;
  gmail: GmailStanding;
  imap: IntegrationStandingEntry;
  sendingDomain: SendingDomainStanding;
  customEmail: CustomEmailStanding;
  googleBusiness: GoogleBusinessStanding;
  facebook: FacebookStanding;
  stripe: StripeStanding;
  gocardless: GoCardlessStanding;
  whatsapp: WhatsAppStanding;
  voice: VoiceStanding;
  inbody: InBodyStanding;
}

type TimestampTable =
  | "gmail_connections"
  | "imap_connections"
  | "google_business_connections"
  | "inbody_connections";

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function tableCreatedAt(table: TimestampTable, tenantId: number): number | null {
  return safe(() => {
    const row = controlSqlite
      .prepare(`SELECT created_at FROM ${table} WHERE tenant_id = ?`)
      .get(tenantId) as { created_at: number | null } | undefined;
    return typeof row?.created_at === "number" ? row.created_at : null;
  }, null);
}

/**
 * Compute the complete integration standing snapshot for an explicit tenant.
 * Memoized per React server render so /dashboard doesn't recompute 4 times.
 * Never reads ambient request state and never returns raw secrets.
 */
export const getTenantIntegrationStanding = cache((tenantId: number): TenantIntegrationStanding => {
  // ── 1. Gmail (+ Drive scope on the same OAuth grant) ─────────────────
  const gmailRow = safe(() => getGmailConnection(tenantId), null);
  const hasDriveScope = gmailRow ? safe(() => isDriveConnected(tenantId), false) : false;
  const gmail: GmailStanding = gmailRow
    ? {
        state: "connected",
        identity: gmailRow.email,
        detail: hasDriveScope ? "Drive access granted too" : "Mail only, no Drive access",
        badgeText: null,
        connectedAt: tableCreatedAt("gmail_connections", tenantId),
        lastUsedAt: gmailRow.lastSyncAt ?? null,
        hasDriveScope,
      }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        hasDriveScope: false,
      };

  // ── 2. IMAP / SMTP mailbox ───────────────────────────────────────────
  const imapRow = safe(() => getImapConnection(tenantId), null);
  const imap: IntegrationStandingEntry = imapRow
    ? {
        state: "connected",
        identity: imapRow.email,
        detail: `${imapRow.imapHost}:${imapRow.imapPort}`,
        badgeText: null,
        connectedAt: tableCreatedAt("imap_connections", tenantId),
        lastUsedAt: imapRow.lastSyncAt ?? null,
      }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
      };

  // ── 3. Mailgun campaign sending domain ───────────────────────────────
  const sendingRow = safe(() => getSendingDomain(tenantId), null);
  const sendingVerified = sendingRow?.state === "verified";
  const dnsRecordCount = sendingRow?.dnsRecords.length ?? 0;
  const sendingDomain: SendingDomainStanding = sendingRow
    ? {
        state: sendingVerified ? "connected" : "needs_attention",
        identity: sendingRow.domain,
        detail: sendingVerified
          ? "DNS verified"
          : `DNS ${sendingRow.state}: ${dnsRecordCount} record${dnsRecordCount === 1 ? "" : "s"} to set`,
        badgeText: sendingVerified ? null : "DNS pending",
        connectedAt: sendingRow.createdAt ?? null,
        lastUsedAt: sendingRow.verifiedAt ?? null,
        verified: sendingVerified,
        domain: sendingRow.domain,
        dnsRecordCount,
      }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        verified: false,
        domain: null,
        dnsRecordCount: 0,
      };

  // ── 4. Custom Email summary (IMAP / verified domain / Resend sender) ─
  // Never masked by Gmail so a tenant with BOTH Gmail and a verified domain
  // or IMAP mailbox sees Custom Email standing accurately.
  const resendSender = safe(() => {
    if (!hasEmailApiKey()) return "";
    return getEmailSenderForTenant(tenantId).fromEmail;
  }, "");
  const hasResendSender = resendSender.length > 0;
  const hasAnyEmail =
    gmail.state === "connected" || imap.state === "connected" || hasResendSender;

  let customEmail: CustomEmailStanding;
  if (imap.state === "connected") {
    customEmail = {
      state: "connected",
      identity: imap.identity,
      detail: `IMAP/SMTP active (${imap.detail})`,
      badgeText: null,
      connectedAt: imap.connectedAt,
      lastUsedAt: imap.lastUsedAt,
      hasAnyEmail,
      hasResendSender,
    };
  } else if (sendingDomain.verified) {
    customEmail = {
      state: "connected",
      identity: sendingDomain.identity,
      detail: "Verified sending domain",
      badgeText: null,
      connectedAt: sendingDomain.connectedAt,
      lastUsedAt: sendingDomain.lastUsedAt,
      hasAnyEmail,
      hasResendSender,
    };
  } else if (hasResendSender) {
    customEmail = {
      state: "connected",
      identity: resendSender,
      detail: "Custom sender active",
      badgeText: null,
      connectedAt: null,
      lastUsedAt: null,
      hasAnyEmail,
      hasResendSender,
    };
  } else if (sendingDomain.state === "needs_attention") {
    customEmail = {
      state: "needs_attention",
      identity: sendingDomain.identity,
      detail: sendingDomain.detail,
      badgeText: "DNS pending",
      connectedAt: sendingDomain.connectedAt,
      lastUsedAt: sendingDomain.lastUsedAt,
      hasAnyEmail,
      hasResendSender,
    };
  } else {
    customEmail = {
      state: "not_connected",
      identity: null,
      detail: null,
      badgeText: null,
      connectedAt: null,
      lastUsedAt: null,
      hasAnyEmail,
      hasResendSender,
    };
  }

  // ── 5. Google Business Profile (+ Search Console & Analytics) ────────
  const gbpRow = safe(() => getGoogleBusinessConnection(tenantId), null);
  const hasGoogleAccount = Boolean(gbpRow);
  const hasGoogleListing = Boolean(gbpRow?.accountName && gbpRow?.locationName);
  const hasSearchConsole = Boolean(gbpRow?.searchConsoleSite);
  const hasAnalytics = Boolean(gbpRow?.ga4Property);
  const gbpCapabilities = [
    hasGoogleListing ? "Business listing" : null,
    hasSearchConsole ? "Search Console" : null,
    hasAnalytics ? "Analytics" : null,
  ].filter(Boolean);

  const googleBusiness: GoogleBusinessStanding = gbpRow
    ? hasGoogleListing
      ? {
          state: "connected",
          identity: gbpRow.locationTitle || gbpRow.email,
          detail: gbpCapabilities.join(", "),
          badgeText: null,
          connectedAt: tableCreatedAt("google_business_connections", tenantId),
          lastUsedAt: gbpRow.reviewsSyncedAt ?? null,
          hasAccount: true,
          hasListing: true,
          hasSearchConsole,
          hasAnalytics,
        }
      : {
          state: "needs_attention",
          identity: gbpRow.email,
          detail:
            gbpCapabilities.length > 0
              ? `${gbpCapabilities.join(", ")} linked; pick a Business Profile listing in Google settings`
              : "Google account linked; pick your Business Profile listing in Google settings",
          badgeText: "Pick listing",
          connectedAt: tableCreatedAt("google_business_connections", tenantId),
          lastUsedAt: gbpRow.reviewsSyncedAt ?? null,
          hasAccount: true,
          hasListing: false,
          hasSearchConsole,
          hasAnalytics,
        }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        hasAccount: false,
        hasListing: false,
        hasSearchConsole: false,
        hasAnalytics: false,
      };

  // ── 6. Facebook / Meta (Lead Ads pages + Social posting) ─────────────
  const fbPagesRaw = safe(() => listFacebookPages(tenantId), []);
  const fbPages: FacebookPageStanding[] = fbPagesRaw.map((p) => ({
    pageId: p.pageId,
    pageName: p.pageName ?? null,
    state: p.subscribedAt ? "connected" : "needs_attention",
    subscribedAt: p.subscribedAt ?? null,
    createdAt: p.createdAt,
  }));
  const metaPost = safe(() => getMetaConnectionForTenant(tenantId), null);
  const posting: MetaPostingStanding = metaPost
    ? {
        state: "connected",
        identity: metaPost.pageName ?? metaPost.pageId,
        detail: metaPost.igUserId
          ? "Facebook and Instagram"
          : "Facebook only, no Instagram account linked",
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        pageId: metaPost.pageId,
        igUserId: metaPost.igUserId ?? null,
      }
    : {
        state: "not_connected",
        identity: null,
        detail: "Scheduled posts wait until this is connected (connect a Facebook Page)",
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        pageId: null,
        igUserId: null,
      };

  const hasLeadAdsPage = fbPages.length > 0;
  const hasSubscribedLeadPage = fbPages.some((p) => p.state === "connected");
  const hasPostingConnection = posting.state === "connected";
  const primaryPage = fbPages[0] ?? null;

  let facebookState: IntegrationState = "not_connected";
  let facebookIdentity: string | null = null;
  let facebookDetail: string | null = null;
  let facebookBadge: string | null = null;

  if (hasSubscribedLeadPage) {
    facebookState = "connected";
    facebookIdentity = posting.identity ?? primaryPage?.pageName ?? primaryPage?.pageId ?? "Pages linked";
    facebookDetail = posting.igUserId
      ? "Facebook Page, Instagram, and Lead Ads active"
      : "Facebook Page and Lead Ads active";
  } else if (hasLeadAdsPage) {
    facebookState = "needs_attention";
    facebookIdentity = posting.identity ?? primaryPage?.pageName ?? primaryPage?.pageId ?? null;
    facebookDetail = "Facebook Page connected, but lead notifications are not subscribed yet";
    facebookBadge = "Leads paused";
  } else if (hasPostingConnection) {
    facebookState = "connected";
    facebookIdentity = posting.identity;
    facebookDetail = posting.detail;
  }

  const facebook: FacebookStanding = {
    state: facebookState,
    identity: facebookIdentity,
    detail: facebookDetail,
    badgeText: facebookBadge,
    connectedAt: primaryPage?.createdAt ?? null,
    lastUsedAt: primaryPage?.subscribedAt ?? null,
    pages: fbPages,
    posting,
    hasLeadAdsPage,
    hasSubscribedLeadPage,
    hasPostingConnection,
  };

  // ── 7. Stripe Connect ────────────────────────────────────────────────
  const stripeRow = safe(() => getStripeConnection(tenantId), null);
  const stripeReady = canTakePayments(stripeRow);
  const stripeIdentity = stripeRow
    ? stripeRow.displayName || stripeRow.email || stripeRow.accountId
    : null;
  const stripe: StripeStanding = stripeRow
    ? stripeReady
      ? {
          state: "connected",
          identity: stripeIdentity,
          detail: stripeRow.livemode ? "Live charges enabled" : "Test mode connected",
          badgeText: stripeRow.livemode ? null : "Test mode",
          connectedAt: stripeRow.connectedAt,
          lastUsedAt: null,
          accountId: stripeRow.accountId,
          livemode: stripeRow.livemode,
          chargesEnabled: stripeRow.chargesEnabled,
          canTakePayments: true,
        }
      : {
          state: "needs_attention",
          identity: stripeIdentity,
          detail: "Stripe account linked; finish Stripe verification to enable live charges",
          badgeText: "Charges pending",
          connectedAt: stripeRow.connectedAt,
          lastUsedAt: null,
          accountId: stripeRow.accountId,
          livemode: stripeRow.livemode,
          chargesEnabled: stripeRow.chargesEnabled,
          canTakePayments: false,
        }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        accountId: null,
        livemode: false,
        chargesEnabled: false,
        canTakePayments: false,
      };

  // ── 8. GoCardless Direct Debit ───────────────────────────────────────
  const gcRow = safe(() => getGoCardlessConnection(tenantId), null);
  const gcReady = canCollectDirectDebit(gcRow);
  const gcIdentity = gcRow
    ? gcRow.creditorName || gcRow.email || gcRow.organisationId
    : null;
  const gocardless: GoCardlessStanding = gcRow
    ? gcReady
      ? {
          state: "connected",
          identity: gcIdentity,
          detail:
            gcRow.environment === "sandbox"
              ? "Sandbox Direct Debit active"
              : gcRow.verificationStatus === "in_review"
                ? "Live Direct Debit active (verification in review)"
                : "Live Direct Debit verified",
          badgeText:
            gcRow.environment === "sandbox"
              ? "Sandbox"
              : gcRow.verificationStatus === "in_review"
                ? "In review"
                : null,
          connectedAt: gcRow.connectedAt,
          lastUsedAt: null,
          organisationId: gcRow.organisationId,
          environment: gcRow.environment,
          verificationStatus: gcRow.verificationStatus,
          canCollectDirectDebit: true,
        }
      : {
          state: "needs_attention",
          identity: gcIdentity,
          detail: "GoCardless requires verification action before Direct Debits can be collected",
          badgeText: "Action required",
          connectedAt: gcRow.connectedAt,
          lastUsedAt: null,
          organisationId: gcRow.organisationId,
          environment: gcRow.environment,
          verificationStatus: gcRow.verificationStatus,
          canCollectDirectDebit: false,
        }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        organisationId: null,
        environment: null,
        verificationStatus: null,
        canCollectDirectDebit: false,
      };

  // ── 9. WhatsApp (Whapi, explicit tenant DB) ──────────────────────────
  const wa = safe(() => getWhatsAppStandingForTenant(tenantId), {
    configured: false,
    provider: "whapi" as const,
    channel: "",
    webhookHeaderMode: false,
  });
  const whatsapp: WhatsAppStanding = wa.configured
    ? {
        state: "connected",
        identity: wa.channel || "Whapi channel",
        detail: wa.webhookHeaderMode
          ? "Whapi messaging active (header webhook)"
          : "Whapi messaging active",
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        configured: true,
        channel: wa.channel || null,
        webhookHeaderMode: wa.webhookHeaderMode,
      }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        configured: false,
        channel: null,
        webhookHeaderMode: false,
      };

  // ── 10. Voice AI (Twilio + Gemini Live, explicit tenant DB) ──────────
  const voiceCfg = safe(() => getVoiceAgentConfigForTenant(tenantId), null);
  const voiceFromNumber = voiceCfg ? toE164(voiceCfg.fromNumber) : null;
  const voice: VoiceStanding = voiceFromNumber
    ? {
        state: "connected",
        identity: voiceFromNumber,
        detail: voiceCfg?.inboundEnabled
          ? "Inbound and outbound AI phone line active"
          : "Outbound AI phone line active",
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        provisioned: true,
        fromNumber: voiceFromNumber,
        inboundEnabled: voiceCfg?.inboundEnabled !== false,
      }
    : {
        state: "not_connected",
        identity: null,
        detail: null,
        badgeText: null,
        connectedAt: null,
        lastUsedAt: null,
        provisioned: false,
        fromNumber: null,
        inboundEnabled: false,
      };

  // ── 11. InBody (LookinBody Web, zero webhookSecret exposure) ─────────
  const inbodyReady = safe(() => isInBodyConnected(tenantId), false);
  const inbodyRow = inbodyReady ? safe(() => getInBodyConnection(tenantId), null) : null;
  const inbodyLastUsed = inbodyRow
    ? inbodyRow.lastSyncAt ?? inbodyRow.lastWebhookAt ?? inbodyRow.lastTestAt
    : null;
  const inbody: InBodyStanding =
    inbodyReady && inbodyRow
      ? inbodyRow.lastTestOk === false
        ? {
            state: "needs_attention",
            identity: inbodyRow.account,
            detail: inbodyRow.lastError || "Last InBody connection test failed",
            badgeText: "Check API key",
            connectedAt: tableCreatedAt("inbody_connections", tenantId),
            lastUsedAt: inbodyLastUsed,
            configured: true,
            region: inbodyRow.region,
            lastTestOk: false,
          }
        : {
            state: "connected",
            identity: inbodyRow.account,
            detail: `LookinBody Web (${inbodyRow.region.toUpperCase()})`,
            badgeText: null,
            connectedAt: tableCreatedAt("inbody_connections", tenantId),
            lastUsedAt: inbodyLastUsed,
            configured: true,
            region: inbodyRow.region,
            lastTestOk: inbodyRow.lastTestOk,
          }
      : {
          state: "not_connected",
          identity: null,
          detail: null,
          badgeText: null,
          connectedAt: null,
          lastUsedAt: null,
          configured: false,
          region: null,
          lastTestOk: null,
        };

  return {
    tenantId,
    gmail,
    imap,
    sendingDomain,
    customEmail,
    googleBusiness,
    facebook,
    stripe,
    gocardless,
    whatsapp,
    voice,
    inbody,
  };
});

/**
 * True if the tenant has at least one integration in `connected` or
 * `needs_attention` standing across all 10 external tools.
 */
export function hasAnyActiveIntegration(standing: TenantIntegrationStanding): boolean {
  return (
    standing.gmail.state !== "not_connected" ||
    standing.imap.state !== "not_connected" ||
    standing.sendingDomain.state !== "not_connected" ||
    standing.customEmail.state !== "not_connected" ||
    standing.googleBusiness.state !== "not_connected" ||
    standing.facebook.state !== "not_connected" ||
    standing.stripe.state !== "not_connected" ||
    standing.gocardless.state !== "not_connected" ||
    standing.whatsapp.state !== "not_connected" ||
    standing.voice.state !== "not_connected" ||
    standing.inbody.state !== "not_connected"
  );
}
