import "server-only";

import { getGmailConnection } from "@/lib/gmail";
import { googleConfigured } from "@/lib/google/oauth";
import { getGoogleBusinessConnection } from "@/lib/google/business";
import { facebookConfigured } from "@/lib/facebook/oauth";
import { isMetaConnected } from "@/lib/social/publisher";
import { getStripeConnection } from "@/lib/stripe/connection";
import { oauthConfigured as stripeOAuthConfigured, stripeConfigured } from "@/lib/stripe/api";
import { gocardlessConfigured } from "@/lib/gocardless/api";
import { getGoCardlessConnection } from "@/lib/gocardless/connection";
import { isWhatsAppConfigured } from "@/lib/whatsapp/config";
import { getInBodyConnection, isInBodyConnected } from "@/lib/inbody/connection";
import { isEmailConfiguredForTenant } from "@/lib/email";
import { isVoiceProvisioned } from "@/lib/voice/config";

export type IntegrationId =
  | "gmail"
  | "google_business"
  | "facebook"
  | "stripe"
  | "gocardless"
  | "whatsapp"
  | "inbody"
  | "email_domain"
  | "voice";

export type IntegrationConnectAction =
  | { kind: "oauth"; href: string }
  | {
      kind: "oauth_choice";
      primaryLabel: string;
      primaryDetail: string;
      primaryHref: string;
      secondaryLabel: string;
      secondaryDetail: string;
      secondaryHref: string;
    }
  | { kind: "settings"; href: string; ctaLabel: string };

export interface IntegrationTile {
  id: IntegrationId;
  name: string;
  category: string;
  description: string;
  connected: boolean;
  configured: boolean;
  accountLabel: string | null;
  badgeText: string | null;
  manageHref: string;
  connect: IntegrationConnectAction;
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function withReturn(path: string, returnTo: string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * Snapshot of all external integrations for the active tenant, formatted for
 * both the full-screen `/onboarding` wizard and the Settings -> Connections grid.
 */
export function getIntegrationTiles(tenantId: number, returnTo: string): IntegrationTile[] {
  const gmail = safe(() => getGmailConnection(tenantId), null);
  const gbp = safe(() => getGoogleBusinessConnection(tenantId), null);
  const metaConnected = safe(() => facebookConfigured() && isMetaConnected(tenantId), false);
  const stripe = safe(() => getStripeConnection(tenantId), null);
  const gocardless = safe(() => getGoCardlessConnection(tenantId), null);
  const whatsappConnected = safe(() => isWhatsAppConfigured(), false);
  const inbodyConnected = safe(() => isInBodyConnected(tenantId), false);
  const inbody = safe(() => getInBodyConnection(tenantId), null);
  const customEmailConnected = safe(() => !gmail && isEmailConfiguredForTenant(tenantId), false);
  const voiceConnected = safe(() => isVoiceProvisioned(), false);

  const googleReady = safe(() => googleConfigured(), false);
  const metaReady = safe(() => facebookConfigured(), false);
  const stripeReady = safe(() => stripeConfigured(), false);
  const stripeLinkReady = safe(() => stripeOAuthConfigured(), false);
  const gcReady = safe(() => gocardlessConfigured(), false);

  return [
    {
      id: "gmail",
      name: "Gmail",
      category: "Email",
      description: "Send and receive client emails directly from your business Gmail inbox.",
      connected: Boolean(gmail),
      configured: googleReady,
      accountLabel: gmail?.email ?? null,
      badgeText: null,
      manageHref: "/settings/email",
      connect: {
        kind: "oauth",
        href: withReturn("/api/google/connect", returnTo),
      },
    },
    {
      id: "google_business",
      name: "Google Business",
      category: "Reviews & Maps",
      description: "Sync Google Reviews, publish Business Profile updates, and track Search visibility.",
      connected: Boolean(gbp),
      configured: googleReady,
      accountLabel: gbp?.email ?? null,
      badgeText: null,
      manageHref: "/settings/integrations/google",
      connect: {
        kind: "oauth",
        href: withReturn("/api/google/business/connect", returnTo),
      },
    },
    {
      id: "facebook",
      name: "Meta",
      category: "Social & Ads",
      description: "Connect Facebook and Instagram for posting, DMs, Lead Ads, and Ads reporting.",
      connected: metaConnected,
      configured: metaReady,
      accountLabel: metaConnected ? "Pages & Instagram linked" : null,
      badgeText: null,
      manageHref: "/settings/integrations/facebook",
      connect: {
        kind: "oauth",
        href: withReturn("/api/facebook/connect", returnTo),
      },
    },
    {
      id: "stripe",
      name: "Stripe",
      category: "Card Payments",
      description: "Take online card payments, recurring memberships, offers, and gift vouchers.",
      connected: Boolean(stripe),
      configured: stripeReady,
      accountLabel: stripe?.displayName || stripe?.email || stripe?.accountId || null,
      badgeText: stripe && !stripe.livemode ? "Test mode" : null,
      manageHref: "/settings/integrations/stripe",
      connect: stripeLinkReady
        ? {
            kind: "oauth_choice",
            primaryLabel: "Connect existing Stripe account",
            primaryDetail: "Already use Stripe? Sign in and pick your account in seconds.",
            primaryHref: withReturn("/api/stripe/link", returnTo),
            secondaryLabel: "Create a new Stripe account",
            secondaryDetail: "Set up a fresh Stripe account for your business.",
            secondaryHref: withReturn("/api/stripe/connect", returnTo),
          }
        : {
            kind: "oauth",
            href: withReturn("/api/stripe/connect", returnTo),
          },
    },
    {
      id: "gocardless",
      name: "GoCardless",
      category: "Direct Debit",
      description: "Collect recurring SEPA Core (EUR) and Bacs (GBP) bank mandates with zero card expiry churn.",
      connected: Boolean(gocardless),
      configured: gcReady,
      accountLabel: gocardless?.creditorName || gocardless?.email || gocardless?.organisationId || null,
      badgeText: gocardless?.environment === "sandbox" ? "Sandbox" : null,
      manageHref: "/settings/integrations/gocardless",
      connect: {
        kind: "oauth_choice",
        primaryLabel: "Connect existing GoCardless account",
        primaryDetail: "Moving from LegitFit, TeamUp, or Glofox? Sign in to link your account.",
        primaryHref: withReturn("/api/gocardless/connect?view=login", returnTo),
        secondaryLabel: "Create a new GoCardless account",
        secondaryDetail: "Open a GoCardless Direct Debit account in minutes.",
        secondaryHref: withReturn("/api/gocardless/connect?view=signup", returnTo),
      },
    },
    {
      id: "whatsapp",
      name: "WhatsApp",
      category: "Messaging",
      description: "Message leads and members directly from your Adonis inbox and automated follow-ups.",
      connected: whatsappConnected,
      configured: true,
      accountLabel: whatsappConnected ? "WhatsApp messaging active" : null,
      badgeText: null,
      manageHref: "/settings/integrations/whatsapp",
      connect: {
        kind: "settings",
        href: "/settings/integrations/whatsapp",
        ctaLabel: "Configure WhatsApp",
      },
    },
    {
      id: "inbody",
      name: "InBody",
      category: "Body Scans",
      description: "Sync body-composition scans straight to member profiles and the mobile app.",
      connected: inbodyConnected,
      configured: true,
      accountLabel: inbody?.account ?? null,
      badgeText: null,
      manageHref: "/settings/integrations/inbody",
      connect: {
        kind: "settings",
        href: "/settings/integrations/inbody",
        ctaLabel: "Configure InBody",
      },
    },
    {
      id: "email_domain",
      name: "Custom Email",
      category: "SMTP / Domain",
      description: "Send automated emails and campaigns from your own verified custom domain.",
      connected: customEmailConnected,
      configured: true,
      accountLabel: customEmailConnected ? "Custom sender active" : null,
      badgeText: null,
      manageHref: "/settings/email",
      connect: {
        kind: "settings",
        href: "/settings/email",
        ctaLabel: "Configure Email Domain",
      },
    },
    {
      id: "voice",
      name: "Voice AI",
      category: "AI Phone",
      description: "24/7 AI receptionist and outbound speed-to-lead phone agent powered by Gemini Live.",
      connected: voiceConnected,
      configured: true,
      accountLabel: voiceConnected ? "Voice phone line provisioned" : null,
      badgeText: null,
      manageHref: "/settings/voice",
      connect: {
        kind: "settings",
        href: "/settings/voice",
        ctaLabel: "Configure Voice AI",
      },
    },
  ];
}
