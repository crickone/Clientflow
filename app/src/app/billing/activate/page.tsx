import { redirect } from "next/navigation";

import { requireUserPage, getCurrentMembership } from "@/lib/auth";
import { getBilling } from "@/lib/billing/engine";
import { computeVat } from "@/lib/billing/money";
import { getVatRateBp } from "@/lib/billing/settings";
import { ADDON_CATALOG, isAddonActive, setAddonStatus } from "@/lib/billing/addons";
import { getEffectiveMonthlyPriceCents } from "@/lib/billing/adjustments";
import { addMonthClamped, dublinDayOfMonth, dublinToday } from "@/lib/billing/dates";
import { startCapture } from "@/lib/billing/capture";
import { getTenantRegionFor } from "@/lib/locale/regionStore";
import { formatRegionalMoney, DEFAULT_REGION } from "@/lib/locale/region";
import { getFeatureFlags } from "@/lib/settings";
import { MODULE_CATALOG, isModuleOn } from "@/lib/features";
import { formatDate } from "@/lib/utils";
import {
  ActivatePlanStage,
  type ActivatePlanId,
  type ActivatePlanQuote,
  type PlanComparisonRow,
} from "@/components/billing/ActivatePlanStage";

export const dynamic = "force-dynamic";
export const metadata = { title: "Activate | AdonisAgent" };

export default async function ActivatePage(props: {
  searchParams: Promise<{ preview?: string }>;
}) {
  await requireUserPage();
  const m = getCurrentMembership();
  if (!m) redirect("/login");
  const sp = await props.searchParams;
  const isAdmin = m.role === "admin";
  const b = getBilling(m.tenant.id);
  const previewMode = isAdmin && sp.preview === "1" && (!b || b.status !== "pending_payment");
  if (!previewMode && (!b || b.status !== "pending_payment")) {
    redirect("/dashboard");
  }

  let region = DEFAULT_REGION;
  try {
    region = getTenantRegionFor(m.tenant.id);
  } catch {
    region = DEFAULT_REGION;
  }

  const baseNetCents = getEffectiveMonthlyPriceCents(m.tenant.id);
  const voiceAddonCents = ADDON_CATALOG.voice.defaultPriceCents;
  const vatRateBp = region.presetId === "IE" ? getVatRateBp() : region.defaultTaxRateBp;
  const vatLabel = `${vatRateBp / 100}% ${region.taxLabel}`;

  const baseCalc = computeVat(baseNetCents, vatRateBp);
  const voiceCalc = computeVat(baseNetCents + voiceAddonCents, vatRateBp);

  const today = dublinToday();
  const nextCharge = addMonthClamped(today, dublinDayOfMonth(today));

  const flags = getFeatureFlags();
  const includedCount = MODULE_CATALOG.filter((mod) => isModuleOn(flags, mod.key)).length;
  const voiceAlreadyOn = isAddonActive(m.tenant.id, "voice");

  const plans: [ActivatePlanQuote, ActivatePlanQuote] = [
    {
      id: "platform",
      name: "Adonis Platform",
      eyebrow: "Complete gym & clinic OS",
      netFormatted: formatRegionalMoney(baseNetCents, region),
      grossFormatted: formatRegionalMoney(baseCalc.grossCents, region, { alwaysShowDecimals: true }),
      vatLabel,
      highlights: [
        `All ${includedCount} active modules included`,
        "Unlimited members, staff & bookings",
        "Stripe cards + GoCardless Direct Debit",
      ],
    },
    {
      id: "platform_voice",
      name: "Platform + Voice AI",
      eyebrow: "Full OS + 24/7 AI phone",
      featuredCap: "Most complete · Includes AI phone",
      netFormatted: formatRegionalMoney(baseNetCents + voiceAddonCents, region),
      grossFormatted: formatRegionalMoney(voiceCalc.grossCents, region, { alwaysShowDecimals: true }),
      vatLabel,
      highlights: [
        "Everything in Adonis Platform",
        "24/7 AI receptionist & instant lead callbacks",
        "60 AI call minutes/mo + transcripts included",
      ],
    },
  ];

  const comparisonRows: PlanComparisonRow[] = [
    {
      feature: "Members, staff & bookings",
      platform: "Unlimited (0% per-member fees)",
      platformVoice: "Unlimited (0% per-member fees)",
    },
    {
      feature: "Scheduling & hybrid timetable",
      platform: "Classes, 1-to-1 rooms & hybrid mode",
      platformVoice: "Classes, 1-to-1 rooms & hybrid mode",
    },
    {
      feature: "Payments & Direct Debit",
      platform: "Stripe + GoCardless (SEPA & Bacs)",
      platformVoice: "Stripe + GoCardless (SEPA & Bacs)",
    },
    {
      feature: "Branded member app",
      platform: "Included (bookings, workouts, credits)",
      platformVoice: "Included (bookings, workouts, credits)",
    },
    {
      feature: "AI Content Studio & Inbox AI",
      platform: "Included",
      platformVoice: "Included",
    },
    {
      feature: "Accounting & payroll exports",
      platform: "Xero, QuickBooks & Payroll CSV",
      platformVoice: "Xero, QuickBooks & Payroll CSV",
    },
    {
      feature: "24/7 AI Voice Agent (Gemini Live)",
      platform: "Add anytime later",
      platformVoice: "Included (outbound + inbound)",
    },
    {
      feature: "Call recording, transcripts & minutes",
      platform: "Not included",
      platformVoice: "60 minutes/mo + full transcripts",
    },
    {
      feature: "Migration & onboarding support",
      platform: "Guided CSV & billing migration",
      platformVoice: "White-glove setup + voice script tuning",
    },
  ];

  async function activateWithPlan(planId: ActivatePlanId) {
    "use server";
    const mm = getCurrentMembership();
    if (!mm || mm.role !== "admin") redirect("/login");
    const curBilling = getBilling(mm.tenant.id);
    if (!curBilling || curBilling.status !== "pending_payment") {
      redirect("/dashboard");
    }
    if (planId === "platform_voice") {
      setAddonStatus(mm.tenant.id, "voice", "active");
    } else if (isAddonActive(mm.tenant.id, "voice")) {
      setAddonStatus(mm.tenant.id, "voice", "cancelled");
    }
    const { redirectUrl } = await startCapture(mm.tenant.id, "activate");
    redirect(redirectUrl);
  }

  return (
    <ActivatePlanStage
      tenantName={m.tenant.name}
      isAdmin={isAdmin}
      previewMode={previewMode}
      nextChargeFormatted={formatDate(nextCharge)}
      plans={plans}
      defaultPlan={voiceAlreadyOn ? "platform_voice" : "platform"}
      comparisonRows={comparisonRows}
      onActivate={activateWithPlan}
    />
  );
}
