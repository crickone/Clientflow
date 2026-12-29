import "server-only";

import { setTenantCapCents } from "@/lib/ai/usage";
import { setPriceOverride } from "@/lib/billing/adjustments";
import { createBillingRow, logEvent, setBillingExempt } from "@/lib/billing/engine";
import { runWithTenant } from "@/lib/db/tenant";
import { GAA_CLUB_DEFAULT_MODULES, type FeatureFlags } from "@/lib/features";
import { getVenueTypeForTenant, setFeatureFlags, setSchedulingMode } from "@/lib/settings";
import type { VenueType } from "@/lib/vocabulary";

export type PlanKey =
  | "growth_layer"
  | "performance_os"
  | "hybrid_os"
  | "gaa_club"
  | "coach"
  | "book"
  | "studio"
  | "marketing"
  | "growth"
  | "custom";

export interface PlanPreset {
  key: Exclude<PlanKey, "custom">;
  name: string;
  tagline: string;
  /** Ex-VAT monthly subscription in cents (e.g. 9900 = €99/mo). */
  monthlyPriceCents: number;
  /** Included monthly AI credit allowance (free tranche) in cents (e.g. 2000 = €20/mo). */
  aiAllowanceCents: number;
  /** Recommended venue types for sorting/highlighting in the console. */
  venues: VenueType[];
  /** Explicit module preset applied on top of venue defaults. */
  modules: (venue: VenueType) => FeatureFlags;
}

const ALL_MODULES_OFF: FeatureFlags = {
  leads: false,
  communication: false,
  calendar: false,
  timetable: false,
  nutrition: false,
  workout: false,
  programs: false,
  forms: false,
  automations: false,
  products: false,
  staff: false,
  marketing: false,
  content_studio: false,
  email_campaigns: false,
  client_app: false,
  voucher_store: false,
  gaa: false,
};

export const PLAN_CATALOG: Record<Exclude<PlanKey, "custom">, PlanPreset> = {
  growth_layer: {
    key: "growth_layer",
    name: "Adonis Growth Layer",
    tagline: "Keep your existing booking OS: unified inbox, leads CRM, creative & video reels, 12-asset Campaign Kits, vouchers & Meta CAPI.",
    monthlyPriceCents: 24900, // €249/mo ex-VAT
    aiAllowanceCents: 3000, // €30/mo metered AI & media credit pool
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      ...ALL_MODULES_OFF,
      leads: true,
      communication: true,
      automations: true,
      marketing: true,
      content_studio: true,
      email_campaigns: true,
      forms: true,
      products: true,
      voucher_store: true,
      gaa: venue === "gaa_club",
    }),
  },
  performance_os: {
    key: "performance_os",
    name: "Adonis Performance OS",
    tagline: "Complete single-mode OS for independent SGPT gyms or multi-modality recovery clinics: ops, coaching, member PWA, creative & Meta CAPI.",
    monthlyPriceCents: 34900, // €349/mo ex-VAT
    aiAllowanceCents: 4000, // €40/mo metered AI & media credit pool
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      leads: true,
      communication: true,
      calendar: venue === "clinic",
      timetable: venue !== "clinic",
      nutrition: true,
      workout: true,
      programs: true,
      forms: true,
      automations: true,
      products: true,
      staff: true,
      marketing: true,
      content_studio: true,
      email_campaigns: true,
      client_app: true,
      voucher_store: true,
      gaa: venue === "gaa_club",
    }),
  },
  hybrid_os: {
    key: "hybrid_os",
    name: "Adonis Hybrid OS",
    tagline: "Flagship OS for performance gyms with recovery suites (sauna, cold plunge, HBOT, infrared, massage), Voice AI & priority support.",
    monthlyPriceCents: 49900, // €499/mo ex-VAT
    aiAllowanceCents: 6000, // €60/mo metered AI & media credit pool
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      leads: true,
      communication: true,
      calendar: true,
      timetable: true,
      nutrition: true,
      workout: true,
      programs: true,
      forms: true,
      automations: true,
      products: true,
      staff: true,
      marketing: true,
      content_studio: true,
      email_campaigns: true,
      client_app: true,
      voucher_store: true,
      gaa: venue === "gaa_club",
    }),
  },
  gaa_club: {
    key: "gaa_club",
    name: "Adonis GAA Club",
    tagline: "Squads, fixtures, 1–15 team sheets, cardio & circuits, player app, club memberships & Adonis AI.",
    monthlyPriceCents: 9900, // €99/mo ex-VAT
    aiAllowanceCents: 2000, // €20/mo included AI credits
    venues: ["gaa_club"],
    modules: () => ({ ...GAA_CLUB_DEFAULT_MODULES }),
  },
  coach: {
    key: "coach",
    name: "Adonis Coach",
    tagline: "Workouts, cardio & circuits, nutrition plans, check-ins, client app & inbox.",
    monthlyPriceCents: 2900,
    aiAllowanceCents: 500,
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      ...ALL_MODULES_OFF,
      workout: true,
      nutrition: true,
      forms: true,
      client_app: true,
      communication: true,
      products: true,
      gaa: venue === "gaa_club",
    }),
  },
  book: {
    key: "book",
    name: "Adonis Book",
    tagline: "Calendar or class timetable, memberships, packages, vouchers, client app & inbox.",
    monthlyPriceCents: 3900,
    aiAllowanceCents: 500,
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      ...ALL_MODULES_OFF,
      calendar: venue === "clinic",
      timetable: venue !== "clinic",
      products: true,
      voucher_store: venue === "clinic",
      forms: true,
      staff: true,
      client_app: true,
      communication: true,
      gaa: venue === "gaa_club",
    }),
  },
  studio: {
    key: "studio",
    name: "Adonis Studio",
    tagline: "All-in-one operations + coaching: bookings, memberships, workouts, nutrition & app.",
    monthlyPriceCents: 5900,
    aiAllowanceCents: 1000,
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      ...ALL_MODULES_OFF,
      calendar: venue === "clinic",
      timetable: venue !== "clinic",
      products: true,
      voucher_store: venue === "clinic",
      workout: true,
      nutrition: true,
      forms: true,
      staff: true,
      client_app: true,
      communication: true,
      automations: true,
      gaa: venue === "gaa_club",
    }),
  },
  marketing: {
    key: "marketing",
    name: "Adonis Marketing",
    tagline: "Keep existing POS — leads pipeline, follow-ups, email, ads, Content Studio & Adonis AI.",
    monthlyPriceCents: 7900,
    aiAllowanceCents: 1500,
    venues: ["gym", "clinic", "gaa_club"],
    modules: (venue) => ({
      ...ALL_MODULES_OFF,
      leads: true,
      communication: true,
      automations: true,
      marketing: true,
      content_studio: true,
      email_campaigns: true,
      forms: true,
      voucher_store: venue === "clinic",
      gaa: venue === "gaa_club",
    }),
  },
  growth: {
    key: "growth",
    name: "Adonis Growth",
    tagline: "Flagship all-in: bookings, coaching, leads, ads, Content Studio, website & full Adonis AI.",
    monthlyPriceCents: 12900,
    aiAllowanceCents: 2500,
    venues: ["gym", "clinic"],
    modules: (venue) => ({
      leads: true,
      communication: true,
      calendar: venue === "clinic",
      timetable: venue !== "clinic",
      nutrition: true,
      workout: true,
      programs: true,
      forms: true,
      automations: true,
      products: true,
      staff: true,
      marketing: true,
      content_studio: true,
      email_campaigns: true,
      client_app: true,
      voucher_store: true,
      gaa: venue === "gaa_club",
    }),
  },
};

export const PLAN_KEYS = [...Object.keys(PLAN_CATALOG), "custom"] as PlanKey[];

export function isPresetPlanKey(key: string): key is Exclude<PlanKey, "custom"> {
  return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key);
}

export function defaultPlanForVenue(venue: VenueType): Exclude<PlanKey, "custom"> {
  return venue === "gaa_club" ? "gaa_club" : "performance_os";
}

export interface ApplyPlanResult {
  planKey: PlanKey;
  planName: string;
  monthlyPriceCents: number;
  aiAllowanceCents: number;
  billingExempt: boolean;
}

/**
 * Apply a subscription plan preset (or custom price + AI allowance) to a tenant:
 *   1. Sets module feature flags for preset plans (preserving venue GAA defaults).
 *   2. Sets the tenant's monthly price override (`setPriceOverride`).
 *   3. Sets the tenant's included monthly AI credit tranche (`setTenantCapCents`).
 *   4. Optionally marks the tenant billing-exempt (e.g. free pilot).
 */
export function applyPlanToTenant(
  tenantId: number,
  input: {
    planKey: PlanKey;
    monthlyPriceCents?: number | null;
    aiAllowanceCents?: number | null;
    billingExempt?: boolean;
    actor: string;
  },
): ApplyPlanResult {
  const venue = getVenueTypeForTenant(tenantId);
  const preset = isPresetPlanKey(input.planKey) ? PLAN_CATALOG[input.planKey] : null;

  const monthlyPriceCents =
    input.monthlyPriceCents != null && Number.isInteger(input.monthlyPriceCents) && input.monthlyPriceCents >= 0
      ? input.monthlyPriceCents
      : (preset?.monthlyPriceCents ?? 9900);

  const aiAllowanceCents =
    input.aiAllowanceCents != null && Number.isInteger(input.aiAllowanceCents) && input.aiAllowanceCents >= 100
      ? Math.min(100_000, input.aiAllowanceCents)
      : (preset?.aiAllowanceCents ?? 2000);

  if (preset) {
    runWithTenant(tenantId, () => {
      setFeatureFlags(preset.modules(venue));
      if (preset.key === "hybrid_os") {
        setSchedulingMode("hybrid");
      }
    });
  }

  createBillingRow(tenantId);
  const priceRes = setPriceOverride(tenantId, monthlyPriceCents, input.actor);
  if (!priceRes.ok) {
    throw new Error(priceRes.error);
  }

  setTenantCapCents(tenantId, aiAllowanceCents);

  if (input.billingExempt === true) {
    setBillingExempt(tenantId, true, input.actor);
  } else if (input.billingExempt === false) {
    setBillingExempt(tenantId, false, input.actor);
  }

  const planName = preset?.name ?? "Custom";
  logEvent(
    tenantId,
    "plan_applied",
    {
      planKey: input.planKey,
      planName,
      monthlyPriceCents,
      aiAllowanceCents,
      billingExempt: Boolean(input.billingExempt),
    },
    input.actor,
  );

  return {
    planKey: input.planKey,
    planName,
    monthlyPriceCents,
    aiAllowanceCents,
    billingExempt: Boolean(input.billingExempt),
  };
}
