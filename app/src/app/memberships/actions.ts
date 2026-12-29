"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin, requireUser } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { clientAppBaseUrl } from "@/lib/clientAppHost";
import { getCurrentTenant } from "@/lib/db/tenant";
import { escapeHtml, renderEmailShell, sendEmailForTenant } from "@/lib/email";
import {
  assignMembership,
  createMembership,
  deleteMembership,
  getPurchasedMembership,
  setClientMembershipStatus,
  updateMembership,
  type MembershipInput,
  type MembershipStatusUpdateOpts,
  type PurchasedDetail,
} from "@/lib/memberships";
import {
  evaluateSwitchEmailEligibility,
  isEligibleForSwitchEmail,
} from "@/lib/memberships/standing";
import { formatEur } from "@/lib/offers/model";
import { logActivity } from "@/lib/queries";
import type { MembershipStatus } from "@/lib/statusDates";
import { canTakePayments, getStripeConnection } from "@/lib/stripe/connection";
import { canCollectDirectDebit, getGoCardlessConnection } from "@/lib/gocardless/connection";
import { directDebitSetupUrl } from "@/lib/gocardless/memberships";
import { isActiveOnGoCardless } from "@/lib/gocardless/model";
import { membershipSwitchUrl } from "@/lib/stripe/memberships";
import { formatBillingCycleShort } from "@/lib/stripe/membershipsModel";

const ISODATE = /^\d{4}-\d{2}-\d{2}$/;

const optionalIsoDate = z
  .union([z.string().regex(ISODATE), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

const membershipSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120),
  category: z.string().trim().max(80).optional().nullable(),
  description: z.string().trim().max(2000).optional().nullable(),
  priceCents: z.coerce.number().int().min(0).max(10_000_00),
  billingInterval: z.enum(["day", "week", "month", "year"]),
  billingCount: z.coerce.number().int().min(1).max(365),
  unlimitedSessions: z.coerce.boolean(),
  sessionsQuantity: z.coerce.number().int().min(1).max(1000),
  syncUsageInterval: z.coerce.boolean().optional().default(true),
  usageInterval: z.enum(["day", "week", "month", "year"]).optional().nullable(),
  usageCount: z.coerce.number().int().min(1).max(365).optional().nullable(),
  proRateDay: z.coerce.number().int().min(1).max(28).optional().nullable(),
  presaleEnds: optionalIsoDate,
  visibility: z.enum(["public", "all", "private"]),
  joiningFeeCents: z.coerce.number().int().min(0).max(10_000_00),
  openAccess: z.coerce.boolean(),
  priorityBooking: z.coerce.boolean(),
  priorityBookingCount: z.coerce.number().int().min(1).max(365).optional().default(1),
  priorityBookingUnit: z.enum(["minute", "hour", "day", "week"]).optional().default("day"),
  linkedClientsLimit: z.coerce.number().int().min(0).max(10).optional().default(0),
  forSale: z.coerce.boolean(),
});

export type MembershipResult = { ok: true } | { ok: false; error: string };

const idSchema = z.coerce.number().int().positive();

function revalidate() {
  revalidatePath("/memberships");
}

export async function createMembershipAction(raw: unknown): Promise<MembershipResult> {
  await requireUser();
  const parsed = membershipSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  createMembership(parsed.data as MembershipInput);
  revalidate();
  return { ok: true };
}

export async function updateMembershipAction(id: number, raw: unknown): Promise<MembershipResult> {
  await requireUser();
  const mid = idSchema.safeParse(id);
  const parsed = membershipSchema.safeParse(raw);
  if (!mid.success || !parsed.success) {
    return { ok: false, error: parsed.success ? "Invalid id." : parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  updateMembership(mid.data, parsed.data as MembershipInput);
  revalidate();
  return { ok: true };
}

export async function deleteMembershipAction(id: number) {
  await requireAdmin();
  const mid = idSchema.safeParse(id);
  if (!mid.success) return;
  deleteMembership(mid.data);
  revalidate();
}

export async function assignMembershipAction(
  membershipId: number,
  clientId: number,
  startDate: string,
): Promise<MembershipResult> {
  await requireUser();
  const mid = idSchema.safeParse(membershipId);
  const cid = idSchema.safeParse(clientId);
  const date = z.string().regex(ISODATE).safeParse(startDate);
  if (!mid.success || !cid.success || !date.success) {
    return { ok: false, error: "Invalid input." };
  }
  const res = assignMembership({ membershipId: mid.data, clientId: cid.data, startDate: date.data });
  revalidate();
  revalidatePath(`/clients/${cid.data}`);
  revalidatePath("/clients");
  return res;
}

export async function getPurchasedDetailAction(id: number): Promise<PurchasedDetail | null> {
  await requireUser();
  const cmid = idSchema.safeParse(id);
  if (!cmid.success) return null;
  return getPurchasedMembership(cmid.data);
}

const statusOptsSchema = z
  .object({
    endDate: optionalIsoDate,
    nextBillingDate: optionalIsoDate,
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .optional();

export async function setClientMembershipStatusAction(
  id: number,
  status: MembershipStatus,
  opts?: MembershipStatusUpdateOpts,
) {
  await requireUser();
  const cmid = idSchema.safeParse(id);
  const st = z.enum(["active", "frozen", "ending", "expired", "cancelled"]).safeParse(status);
  const parsedOpts = statusOptsSchema.safeParse(opts);
  if (!cmid.success || !st.success || !parsedOpts.success) return;
  const cleanOpts: MembershipStatusUpdateOpts | undefined =
    opts && parsedOpts.data
      ? {
          ...("endDate" in opts ? { endDate: parsedOpts.data.endDate ?? null } : {}),
          ...("nextBillingDate" in opts ? { nextBillingDate: parsedOpts.data.nextBillingDate ?? null } : {}),
          ...("notes" in opts ? { notes: parsedOpts.data.notes || null } : {}),
        }
      : undefined;
  const existing = getPurchasedMembership(cmid.data);
  setClientMembershipStatus(cmid.data, st.data, cleanOpts);
  revalidate();
  if (existing) revalidatePath(`/clients/${existing.clientId}`);
  revalidatePath("/clients");
}

function formatLongDate(iso: string | null): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IE", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export async function createMembershipSwitchLinkAction(
  clientMembershipId: number,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  await requireUser();
  const cmid = idSchema.safeParse(clientMembershipId);
  if (!cmid.success) return { ok: false, error: "Invalid membership id." };

  const detail = getPurchasedMembership(cmid.data);
  if (!detail) return { ok: false, error: "Membership not found." };
  if (detail.status === "expired" || detail.status === "cancelled") {
    return { ok: false, error: "Only active or frozen memberships can be linked to Stripe." };
  }

  const tenant = getCurrentTenant();
  const baseUrl = clientAppBaseUrl(tenant.id);
  const url = membershipSwitchUrl(baseUrl, tenant.id, detail.id);
  if (!url) {
    return { ok: false, error: "Card-setup links are unavailable because the signing secret is not configured." };
  }
  return { ok: true, url };
}

async function sendSwitchEmailForDetail(
  tenantId: number,
  businessName: string,
  baseUrl: string,
  detail: PurchasedDetail,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = (detail.clientEmail ?? "").trim();
  if (!email) {
    return { ok: false, error: "This member does not have an email address on file." };
  }
  const url = membershipSwitchUrl(baseUrl, tenantId, detail.id);
  if (!url) {
    return { ok: false, error: "Card-setup links are unavailable because the signing secret is not configured." };
  }

  const firstName = detail.clientName.split(/\s+/)[0] || "there";
  const amountText = formatEur(detail.priceCents);
  const cycleText = formatBillingCycleShort(detail.billingInterval, detail.billingCount);
  const nextDateText = formatLongDate(detail.nextBillingDate);

  const scheduleLine = nextDateText
    ? `<strong>No payment is taken today (&euro;0.00).</strong> Your next renewal remains <strong>${escapeHtml(amountText)}</strong> (every ${escapeHtml(cycleText)}) on <strong>${escapeHtml(nextDateText)}</strong>, so you are never double-billed.`
    : `<strong>No payment is taken today (&euro;0.00)</strong> if your next renewal date is more than 48 hours away. Your plan remains <strong>${escapeHtml(amountText)}</strong> every ${escapeHtml(cycleText)}.`;

  const bodyHtml = [
    `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName)},</p>`,
    `<p style="margin:0 0 14px;">${escapeHtml(businessName)} has moved class bookings and membership management to our new member app.</p>`,
    `<p style="margin:0 0 14px;">Please confirm your payment card using the secure Stripe link below so your <strong>${escapeHtml(detail.membershipName)}</strong> membership renews automatically without interruption.</p>`,
    `<p style="margin:0 0 20px;">${scheduleLine}</p>`,
    `<p style="margin:0 0 22px;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#111827;color:#ffffff;font-weight:600;font-size:14px;text-decoration:none;">Confirm payment card on Stripe</a></p>`,
    `<p style="margin:0 0 10px;font-size:13px;color:#6b7280;">If the button does not open, copy and paste this link into your browser:<br/><a href="${escapeHtml(url)}" style="color:#374151;word-break:break-all;">${escapeHtml(url)}</a></p>`,
    `<p style="margin:0;font-size:13px;color:#6b7280;">If you have any questions, reply to this email or speak with our team.</p>`,
  ].join("");

  const html = renderEmailShell({
    businessName,
    heading: "Confirm your card for automatic renewals",
    bodyHtml,
  });

  const sent = await sendEmailForTenant(tenantId, {
    to: email,
    subject: `${businessName}: confirm your card for automatic membership renewals`,
    html,
  });

  if (!sent.ok) return { ok: false, error: sent.error };

  try {
    await logActivity(
      "membership.switch_link_emailed",
      `Card-setup link emailed to ${detail.clientName} (${detail.membershipName})`,
      { clientMembershipId: detail.id, clientId: detail.clientId },
    );
  } catch {
    // Logging failure does not undo the sent email.
  }

  return { ok: true };
}

export async function emailMembershipSwitchLinkAction(
  clientMembershipId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireUser();
  const cmid = idSchema.safeParse(clientMembershipId);
  if (!cmid.success) return { ok: false, error: "Invalid membership id." };

  const tenant = getCurrentTenant();
  if (!canTakePayments(getStripeConnection(tenant.id))) {
    return {
      ok: false,
      error: "Connect Stripe in Settings > Integrations > Stripe before sending card-setup emails.",
    };
  }

  const detail = getPurchasedMembership(cmid.data);
  if (!detail) return { ok: false, error: "Membership not found." };
  const eligibility = evaluateSwitchEmailEligibility(detail);
  if (!eligibility.eligible) {
    if (eligibility.reason === "inactive_status") {
      return { ok: false, error: "Only active or frozen memberships can receive a card-setup email." };
    }
    if (eligibility.reason === "already_on_stripe") {
      return { ok: false, error: "This membership is already on Stripe automatic billing." };
    }
    return { ok: false, error: "This member does not have an email address on file." };
  }

  const profile = getBusinessProfile();
  const baseUrl = clientAppBaseUrl(tenant.id);
  return sendSwitchEmailForDetail(tenant.id, profile.businessName || tenant.name, baseUrl, detail);
}

const MAX_BULK_SWITCH_EMAILS = 100;

export async function sendBulkMembershipSwitchEmailsAction(
  clientMembershipIds: number[],
): Promise<{ ok: true; sent: number; skipped: number; failed: number } | { ok: false; error: string }> {
  await requireAdmin();
  const parsed = z.array(idSchema).safeParse(clientMembershipIds);
  if (!parsed.success) return { ok: false, error: "Invalid membership id list." };

  const uniqueIds = Array.from(new Set(parsed.data));
  if (uniqueIds.length === 0) return { ok: true, sent: 0, skipped: 0, failed: 0 };
  if (uniqueIds.length > MAX_BULK_SWITCH_EMAILS) {
    return {
      ok: false,
      error: `You can send at most ${MAX_BULK_SWITCH_EMAILS} card-setup emails per batch.`,
    };
  }

  const tenant = getCurrentTenant();
  if (!canTakePayments(getStripeConnection(tenant.id))) {
    return {
      ok: false,
      error: "Connect Stripe in Settings > Integrations > Stripe before sending card-setup emails.",
    };
  }

  const profile = getBusinessProfile();
  const businessName = profile.businessName || tenant.name;
  const baseUrl = clientAppBaseUrl(tenant.id);

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const id of uniqueIds) {
    const detail = getPurchasedMembership(id);
    if (!detail || !isEligibleForSwitchEmail(detail)) {
      skipped++;
      continue;
    }

    const res = await sendSwitchEmailForDetail(tenant.id, businessName, baseUrl, detail);
    if (res.ok) sent++;
    else failed++;
  }

  return { ok: true, sent, skipped, failed };
}

export async function createDirectDebitLinkAction(
  clientMembershipId: number,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  await requireUser();
  const cmid = idSchema.safeParse(clientMembershipId);
  if (!cmid.success) return { ok: false, error: "Invalid membership id." };

  const detail = getPurchasedMembership(cmid.data);
  if (!detail) return { ok: false, error: "Membership not found." };
  if (detail.status === "expired" || detail.status === "cancelled") {
    return { ok: false, error: "Only active or frozen memberships can use Direct Debit." };
  }

  const tenant = getCurrentTenant();
  const baseUrl = clientAppBaseUrl(tenant.id);
  const url = directDebitSetupUrl(baseUrl, tenant.id, detail.id);
  if (!url) {
    return { ok: false, error: "Direct Debit links are unavailable because the signing secret is not configured." };
  }
  return { ok: true, url };
}

export async function emailDirectDebitLinkAction(
  clientMembershipId: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireUser();
  const cmid = idSchema.safeParse(clientMembershipId);
  if (!cmid.success) return { ok: false, error: "Invalid membership id." };

  const tenant = getCurrentTenant();
  if (!canCollectDirectDebit(getGoCardlessConnection(tenant.id))) {
    return {
      ok: false,
      error: "Connect GoCardless in Settings > Integrations > GoCardless Direct Debit first.",
    };
  }

  const detail = getPurchasedMembership(cmid.data);
  if (!detail) return { ok: false, error: "Membership not found." };
  if (detail.status !== "active" && detail.status !== "frozen") {
    return { ok: false, error: "Only active or frozen memberships can receive a Direct Debit email." };
  }
  if (isActiveOnGoCardless(detail)) {
    return { ok: false, error: "This membership is already on GoCardless Direct Debit." };
  }
  const email = (detail.clientEmail ?? "").trim();
  if (!email) {
    return { ok: false, error: "This member does not have an email address on file." };
  }

  const baseUrl = clientAppBaseUrl(tenant.id);
  const url = directDebitSetupUrl(baseUrl, tenant.id, detail.id);
  if (!url) {
    return { ok: false, error: "Direct Debit links are unavailable because the signing secret is not configured." };
  }

  const profile = getBusinessProfile();
  const businessName = profile.businessName || tenant.name;
  const firstName = detail.clientName.split(/\s+/)[0] || "there";
  const amountText = formatEur(detail.priceCents);
  const cycleText = formatBillingCycleShort(detail.billingInterval, detail.billingCount);
  const nextDateText = formatLongDate(detail.nextBillingDate);

  const scheduleLine = nextDateText
    ? `<strong>No payment is taken today (&euro;0.00).</strong> Your next renewal stays scheduled for <strong>${escapeHtml(amountText)}</strong> (every ${escapeHtml(cycleText)}) on <strong>${escapeHtml(nextDateText)}</strong>, so you are never double-billed.`
    : `Your plan remains <strong>${escapeHtml(amountText)}</strong> every ${escapeHtml(cycleText)}, collected automatically by Direct Debit.`;

  const bodyHtml = [
    `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName)},</p>`,
    `<p style="margin:0 0 14px;">Please set up your Direct Debit mandate for your <strong>${escapeHtml(detail.membershipName)}</strong> membership at ${escapeHtml(businessName)} using the secure GoCardless link below.</p>`,
    `<p style="margin:0 0 20px;">${scheduleLine}</p>`,
    `<p style="margin:0 0 22px;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#111827;color:#ffffff;font-weight:600;font-size:14px;text-decoration:none;">Set up Direct Debit on GoCardless</a></p>`,
    `<p style="margin:0 0 10px;font-size:13px;color:#6b7280;">If the button does not open, copy and paste this link into your browser:<br/><a href="${escapeHtml(url)}" style="color:#374151;word-break:break-all;">${escapeHtml(url)}</a></p>`,
    `<p style="margin:0;font-size:13px;color:#6b7280;">If you have any questions, reply to this email or speak with our team.</p>`,
  ].join("");

  const html = renderEmailShell({
    businessName,
    heading: "Set up Direct Debit for your membership",
    bodyHtml,
  });

  const sent = await sendEmailForTenant(tenant.id, {
    to: email,
    subject: `${businessName}: set up Direct Debit for automatic membership renewals`,
    html,
  });
  if (!sent.ok) return { ok: false, error: sent.error };

  try {
    await logActivity(
      "membership.gocardless_link_emailed",
      `Direct Debit setup link emailed to ${detail.clientName} (${detail.membershipName})`,
      { clientMembershipId: detail.id, clientId: detail.clientId },
    );
  } catch {
    // Logging failure does not undo the sent email.
  }

  return { ok: true };
}
