import "server-only";

import { facebookConfigured } from "@/lib/facebook/oauth";
import { gocardlessConfigured } from "@/lib/gocardless/api";
import { googleConfigured } from "@/lib/google/oauth";
import {
  getTenantIntegrationStanding,
  type IntegrationState,
} from "@/lib/integrations/standing";
import {
  oauthConfigured as stripeOAuthConfigured,
  stripeConfigured,
} from "@/lib/stripe/api";

export type { IntegrationState };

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
  /** Canonical 3-state standing from `Tenant integration standing`. */
  state: IntegrationState;
  /** Convenience boolean: true only when `state === "connected"` (fully usable). */
  connected: boolean;
  configured: boolean;
  accountLabel: string | null;
  badgeText: string | null;
  /** Optional remediation/status detail shown in the action modal when `needs_attention` or `connected`. */
  statusDetail: string | null;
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
 * Snapshot of all external integrations for the explicit tenant, derived
 * strictly from `getTenantIntegrationStanding(tenantId)` for the `/onboarding`
 * wizard, Settings -> Connections grid, and How-to Guide.
 */
export function getIntegrationTiles(tenantId: number, returnTo: string): IntegrationTile[] {
  const standing = getTenantIntegrationStanding(tenantId);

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
      state: standing.gmail.state,
      connected: standing.gmail.state === "connected",
      configured: googleReady,
      accountLabel: standing.gmail.identity,
      badgeText: standing.gmail.badgeText,
      statusDetail: standing.gmail.detail,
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
      state: standing.googleBusiness.state,
      connected: standing.googleBusiness.state === "connected",
      configured: googleReady,
      accountLabel: standing.googleBusiness.identity,
      badgeText: standing.googleBusiness.badgeText,
      statusDetail: standing.googleBusiness.detail,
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
      state: standing.facebook.state,
      connected: standing.facebook.state === "connected",
      configured: metaReady,
      accountLabel: standing.facebook.identity,
      badgeText: standing.facebook.badgeText,
      statusDetail: standing.facebook.detail,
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
      state: standing.stripe.state,
      connected: standing.stripe.state === "connected",
      configured: stripeReady,
      accountLabel: standing.stripe.identity,
      badgeText: standing.stripe.badgeText,
      statusDetail: standing.stripe.detail,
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
      state: standing.gocardless.state,
      connected: standing.gocardless.state === "connected",
      configured: gcReady,
      accountLabel: standing.gocardless.identity,
      badgeText: standing.gocardless.badgeText,
      statusDetail: standing.gocardless.detail,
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
      state: standing.whatsapp.state,
      connected: standing.whatsapp.state === "connected",
      configured: true,
      accountLabel: standing.whatsapp.identity,
      badgeText: standing.whatsapp.badgeText,
      statusDetail: standing.whatsapp.detail,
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
      state: standing.inbody.state,
      connected: standing.inbody.state === "connected",
      configured: true,
      accountLabel: standing.inbody.identity,
      badgeText: standing.inbody.badgeText,
      statusDetail: standing.inbody.detail,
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
      state: standing.customEmail.state,
      connected: standing.customEmail.state === "connected",
      configured: true,
      accountLabel: standing.customEmail.identity,
      badgeText: standing.customEmail.badgeText,
      statusDetail: standing.customEmail.detail,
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
      state: standing.voice.state,
      connected: standing.voice.state === "connected",
      configured: true,
      accountLabel: standing.voice.identity,
      badgeText: standing.voice.badgeText,
      statusDetail: standing.voice.detail,
      manageHref: "/settings/voice",
      connect: {
        kind: "settings",
        href: "/settings/voice",
        ctaLabel: "Configure Voice AI",
      },
    },
  ];
}
