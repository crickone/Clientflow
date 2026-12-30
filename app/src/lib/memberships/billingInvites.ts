import "server-only";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { clientAppBaseUrl } from "@/lib/clientAppHost";
import { runWithTenant } from "@/lib/db/tenant";
import { escapeHtml, renderEmailShell, sendEmailForTenant } from "@/lib/email";
import { formatRegionalMoney, REGION_PRESETS, type RegionConfig } from "@/lib/locale/region";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { getPurchasedMembership, type PurchasedDetail } from "@/lib/memberships";
import { logActivity } from "@/lib/queries";
import { formatBillingCycleShort } from "@/lib/stripe/membershipsModel";
import {
  billingInviteRejectionMessage,
  billingRailLabel,
  evaluateBillingInviteEligibility,
  type RecurringBillingRail,
} from "./billingModel";
import { getTenantBillingRailState } from "./billingRail";
import { billingSetupUrl } from "./setupTokens";

export const MAX_BULK_BILLING_INVITES = 100;

export interface BillingInviteEmailAdapter {
  sendEmail(
    tenantId: number,
    payload: { to: string; subject: string; html: string },
  ): Promise<{ ok: true } | { ok: false; error: string }>;
}

export const defaultBillingInviteEmailAdapter: BillingInviteEmailAdapter = {
  sendEmail: sendEmailForTenant,
};

function resolveRegionSafe(tenantId: number): RegionConfig {
  try {
    return getTenantRegionFor(tenantId);
  } catch {
    return REGION_PRESETS.IE;
  }
}

function formatLongDate(iso: string | null, region: RegionConfig): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(region.locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: region.timeZone,
  });
}

function resolveTargetRail(
  tenantId: number,
  requestedRail?: RecurringBillingRail,
): { ok: true; rail: RecurringBillingRail } | { ok: false; error: string } {
  const state = getTenantBillingRailState(tenantId);
  if (!state.activeRail) {
    if (requestedRail === "gocardless") {
      return {
        ok: false,
        error: "Connect GoCardless in Settings > Integrations > GoCardless Direct Debit first.",
      };
    }
    if (requestedRail === "stripe") {
      return {
        ok: false,
        error: "Connect Stripe in Settings > Integrations > Stripe before sending card-setup emails.",
      };
    }
    return {
      ok: false,
      error: "Connect GoCardless or Stripe in Settings > Connections before setting up recurring billing.",
    };
  }

  if (requestedRail && requestedRail !== state.activeRail) {
    return {
      ok: false,
      error: `Recurring memberships for this business use ${billingRailLabel(state.activeRail)}. Change the recurring billing rail in Settings > Connections to use ${billingRailLabel(requestedRail)}.`,
    };
  }

  return { ok: true, rail: state.activeRail };
}

/**
 * Mint a signed self-serve setup URL (`/m/<token>` or `/dd/<token>`) for one
 * membership on the tenant's active recurring billing rail.
 */
export function createBillingSetupLink(opts: {
  tenantId: number;
  clientMembershipId: number;
  rail?: RecurringBillingRail;
  baseUrl?: string;
}): { ok: true; url: string; rail: RecurringBillingRail } | { ok: false; error: string } {
  const resolved = resolveTargetRail(opts.tenantId, opts.rail);
  if (!resolved.ok) return resolved;
  const rail = resolved.rail;

  return runWithTenant(opts.tenantId, () => {
    const detail = getPurchasedMembership(opts.clientMembershipId);
    if (!detail) return { ok: false as const, error: "Membership not found." };

    const eligibility = evaluateBillingInviteEligibility(detail, rail, { requireEmail: false });
    if (!eligibility.eligible) {
      return {
        ok: false as const,
        error: billingInviteRejectionMessage(eligibility.reason, rail),
      };
    }

    const baseUrl = opts.baseUrl ?? clientAppBaseUrl(opts.tenantId);
    const url = billingSetupUrl(rail, baseUrl, opts.tenantId, detail.id);
    if (!url) {
      const kind = rail === "gocardless" ? "Direct Debit" : "Card-setup";
      return {
        ok: false as const,
        error: `${kind} links are unavailable because the signing secret is not configured.`,
      };
    }

    return { ok: true as const, url, rail };
  });
}

function buildBillingInviteEmail(opts: {
  rail: RecurringBillingRail;
  businessName: string;
  url: string;
  detail: PurchasedDetail;
  region: RegionConfig;
}): { subject: string; html: string } {
  const { rail, businessName, url, detail, region } = opts;
  const firstName = detail.clientName.split(/\s+/)[0] || "there";
  const amountText = formatRegionalMoney(detail.priceCents, region);
  const zeroText = formatRegionalMoney(0, region);
  const cycleText = formatBillingCycleShort(detail.billingInterval, detail.billingCount);
  const nextDateText = formatLongDate(detail.nextBillingDate, region);

  if (rail === "gocardless") {
    const schemeNote = region.currency === "GBP" ? "Bacs Direct Debit" : "SEPA Direct Debit";
    const scheduleLine = nextDateText
      ? `<strong>No payment is taken today (${escapeHtml(zeroText)}).</strong> Your next renewal stays scheduled for <strong>${escapeHtml(amountText)}</strong> (every ${escapeHtml(cycleText)}) on <strong>${escapeHtml(nextDateText)}</strong>, so you are never double-billed.`
      : `Your plan remains <strong>${escapeHtml(amountText)}</strong> every ${escapeHtml(cycleText)}, collected automatically by ${escapeHtml(schemeNote)}.`;

    const bodyHtml = [
      `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName)},</p>`,
      `<p style="margin:0 0 14px;">Please set up your ${escapeHtml(schemeNote)} mandate for your <strong>${escapeHtml(detail.membershipName)}</strong> membership at ${escapeHtml(businessName)} using the secure GoCardless link below.</p>`,
      `<p style="margin:0 0 20px;">${scheduleLine}</p>`,
      `<p style="margin:0 0 22px;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#111827;color:#ffffff;font-weight:600;font-size:14px;text-decoration:none;">Set up Direct Debit on GoCardless</a></p>`,
      `<p style="margin:0 0 10px;font-size:13px;color:#6b7280;">If the button does not open, copy and paste this link into your browser:<br/><a href="${escapeHtml(url)}" style="color:#374151;word-break:break-all;">${escapeHtml(url)}</a></p>`,
      `<p style="margin:0;font-size:13px;color:#6b7280;">If you have any questions, reply to this email or speak with our team.</p>`,
    ].join("");

    return {
      subject: `${businessName}: set up Direct Debit for automatic membership renewals`,
      html: renderEmailShell({
        businessName,
        heading: "Set up Direct Debit for your membership",
        bodyHtml,
      }),
    };
  }

  const scheduleLine = nextDateText
    ? `<strong>No payment is taken today (${escapeHtml(zeroText)}).</strong> Your next renewal remains <strong>${escapeHtml(amountText)}</strong> (every ${escapeHtml(cycleText)}) on <strong>${escapeHtml(nextDateText)}</strong>, so you are never double-billed.`
    : `<strong>No payment is taken today (${escapeHtml(zeroText)})</strong> if your next renewal date is more than 48 hours away. Your plan remains <strong>${escapeHtml(amountText)}</strong> every ${escapeHtml(cycleText)}.`;

  const bodyHtml = [
    `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName)},</p>`,
    `<p style="margin:0 0 14px;">${escapeHtml(businessName)} has moved class bookings and membership management to our new member app.</p>`,
    `<p style="margin:0 0 14px;">Please confirm your payment card using the secure Stripe link below so your <strong>${escapeHtml(detail.membershipName)}</strong> membership renews automatically without interruption.</p>`,
    `<p style="margin:0 0 20px;">${scheduleLine}</p>`,
    `<p style="margin:0 0 22px;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#111827;color:#ffffff;font-weight:600;font-size:14px;text-decoration:none;">Confirm payment card on Stripe</a></p>`,
    `<p style="margin:0 0 10px;font-size:13px;color:#6b7280;">If the button does not open, copy and paste this link into your browser:<br/><a href="${escapeHtml(url)}" style="color:#374151;word-break:break-all;">${escapeHtml(url)}</a></p>`,
    `<p style="margin:0;font-size:13px;color:#6b7280;">If you have any questions, reply to this email or speak with our team.</p>`,
  ].join("");

  return {
    subject: `${businessName}: confirm your card for automatic membership renewals`,
    html: renderEmailShell({
      businessName,
      heading: "Confirm your card for automatic renewals",
      bodyHtml,
    }),
  };
}

async function sendInviteForDetail(opts: {
  tenantId: number;
  rail: RecurringBillingRail;
  businessName: string;
  baseUrl: string;
  region: RegionConfig;
  detail: PurchasedDetail;
  emailAdapter: BillingInviteEmailAdapter;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = (opts.detail.clientEmail ?? "").trim();
  if (!email) {
    return { ok: false, error: "This member does not have an email address on file." };
  }

  const url = billingSetupUrl(opts.rail, opts.baseUrl, opts.tenantId, opts.detail.id);
  if (!url) {
    const kind = opts.rail === "gocardless" ? "Direct Debit" : "Card-setup";
    return {
      ok: false,
      error: `${kind} links are unavailable because the signing secret is not configured.`,
    };
  }

  const message = buildBillingInviteEmail({
    rail: opts.rail,
    businessName: opts.businessName,
    url,
    detail: opts.detail,
    region: opts.region,
  });

  const sent = await opts.emailAdapter.sendEmail(opts.tenantId, {
    to: email,
    subject: message.subject,
    html: message.html,
  });
  if (!sent.ok) return { ok: false, error: sent.error };

  try {
    await runWithTenant(opts.tenantId, () =>
      logActivity(
        opts.rail === "gocardless"
          ? "membership.gocardless_link_emailed"
          : "membership.switch_link_emailed",
        opts.rail === "gocardless"
          ? `Direct Debit setup link emailed to ${opts.detail.clientName} (${opts.detail.membershipName})`
          : `Card-setup link emailed to ${opts.detail.clientName} (${opts.detail.membershipName})`,
        { clientMembershipId: opts.detail.id, clientId: opts.detail.clientId, rail: opts.rail },
      ),
    );
  } catch {
    // Logging failure does not undo the sent email.
  }

  return { ok: true };
}

/**
 * Send one recurring billing setup invite email (Stripe card or GoCardless
 * Direct Debit) on the tenant's active recurring rail, formatted in the
 * tenant's local currency and locale.
 */
export async function sendBillingSetupInvite(opts: {
  tenantId: number;
  clientMembershipId: number;
  rail?: RecurringBillingRail;
  businessName?: string;
  baseUrl?: string;
  emailAdapter?: BillingInviteEmailAdapter;
}): Promise<{ ok: true; rail: RecurringBillingRail } | { ok: false; error: string }> {
  const resolved = resolveTargetRail(opts.tenantId, opts.rail);
  if (!resolved.ok) return resolved;
  const rail = resolved.rail;

  const region = resolveRegionSafe(opts.tenantId);
  const businessName =
    opts.businessName ||
    (() => {
      try {
        return getBusinessProfileForTenant(opts.tenantId).businessName;
      } catch {
        return "";
      }
    })() ||
    "Your business";
  const baseUrl = opts.baseUrl ?? clientAppBaseUrl(opts.tenantId);
  const emailAdapter = opts.emailAdapter ?? defaultBillingInviteEmailAdapter;

  return runWithTenant(opts.tenantId, async () => {
    const detail = getPurchasedMembership(opts.clientMembershipId);
    if (!detail) return { ok: false as const, error: "Membership not found." };

    const eligibility = evaluateBillingInviteEligibility(detail, rail, { requireEmail: true });
    if (!eligibility.eligible) {
      return {
        ok: false as const,
        error: billingInviteRejectionMessage(eligibility.reason, rail),
      };
    }

    const res = await sendInviteForDetail({
      tenantId: opts.tenantId,
      rail,
      businessName,
      baseUrl,
      region,
      detail,
      emailAdapter,
    });
    if (!res.ok) return res;
    return { ok: true as const, rail };
  });
}

/**
 * Send a batch of recurring billing setup invites on the tenant's single active
 * recurring rail (GoCardless Direct Debit or Stripe Card). Uses the exact same
 * eligibility rules as single-send: skips active on either rail, past-due on
 * either rail, inactive rows, and members without email.
 */
export async function sendBulkBillingSetupInvites(opts: {
  tenantId: number;
  clientMembershipIds: number[];
  rail?: RecurringBillingRail;
  businessName?: string;
  baseUrl?: string;
  emailAdapter?: BillingInviteEmailAdapter;
}): Promise<
  | { ok: true; rail: RecurringBillingRail; sent: number; skipped: number; failed: number }
  | { ok: false; error: string }
> {
  const uniqueIds = Array.from(new Set(opts.clientMembershipIds));
  const resolved = resolveTargetRail(opts.tenantId, opts.rail);
  if (!resolved.ok) return resolved;
  const rail = resolved.rail;

  if (uniqueIds.length === 0) {
    return { ok: true, rail, sent: 0, skipped: 0, failed: 0 };
  }
  if (uniqueIds.length > MAX_BULK_BILLING_INVITES) {
    return {
      ok: false,
      error: `You can send at most ${MAX_BULK_BILLING_INVITES} billing setup emails per batch.`,
    };
  }

  const region = resolveRegionSafe(opts.tenantId);
  const businessName =
    opts.businessName ||
    (() => {
      try {
        return getBusinessProfileForTenant(opts.tenantId).businessName;
      } catch {
        return "";
      }
    })() ||
    "Your business";
  const baseUrl = opts.baseUrl ?? clientAppBaseUrl(opts.tenantId);
  const emailAdapter = opts.emailAdapter ?? defaultBillingInviteEmailAdapter;

  return runWithTenant(opts.tenantId, async () => {
    let sent = 0;
    let skipped = 0;
    let failed = 0;

    for (const id of uniqueIds) {
      const detail = getPurchasedMembership(id);
      if (!detail || !evaluateBillingInviteEligibility(detail, rail, { requireEmail: true }).eligible) {
        skipped++;
        continue;
      }
      const res = await sendInviteForDetail({
        tenantId: opts.tenantId,
        rail,
        businessName,
        baseUrl,
        region,
        detail,
        emailAdapter,
      });
      if (res.ok) sent++;
      else failed++;
    }

    return { ok: true as const, rail, sent, skipped, failed };
  });
}
