import "server-only";

import { cache } from "react";
import { getCurrentTenant, getTenantById } from "@/lib/db/tenant";
import { readKey, readKeyForTenant, setKey } from "@/lib/settings";

/**
 * Editable business identity — the visible app name plus the details the AI
 * prompts reference. Stored as one JSON value in each tenant's OWN settings
 * table (per-tenant: readKey/readKeyForTenant are tenant-scoped). An un-set
 * profile falls back to the tenant's own registry name, never another tenant's
 * — see NEUTRAL_DEFAULT / resolveProfile.
 */
export interface BusinessProfile {
  businessName: string;
  /** Short descriptor, e.g. "a recovery & wellness business". */
  tagline: string;
  location: string;
  phone: string;
  website: string;
  email: string;
  /**
   * The page people sign up on. AI copy that can carry a link (blog posts,
   * emails) links THIS; social posts point at the link in bio instead, since a
   * post can't carry one. Blank means the copy asks for the sign-up without a
   * link rather than inventing a URL — see lib/ai/signoff.ts.
   */
  signupUrl: string;
  /** Free-text brief: what the business does, who it serves, what's distinctive. Feeds AI content. */
  brief: string;
  /** Optional extra tone notes, layered on top of the venue-type voice. */
  voiceNotes: string;
  /**
   * The "marketing brain" — a master prompt that dictates the industry, subject
   * matter, audience, content pillars and tone for ALL AI content generation.
   * When set, it becomes the authoritative voice block (overriding the generic
   * clinic/gym voice). This is what makes a gym account generate gym + nutrition
   * content instead of the wellness-clinic baseline.
   */
  marketingBrain: string;
  /** Policies the AI may reference (cancellation, payment, etc.). */
  policies: string;
  /** Key FAQs the AI can answer directly — grounds FAQ auto-replies. */
  faqs: { q: string; a: string }[];
}

/**
 * Neutral defaults for a tenant that has NOT filled in its business profile.
 * Everything blank except businessName, which is resolved to the tenant's OWN
 * registry name at read time (see resolveProfile). This is the tenant-isolation
 * guarantee: an un-configured tenant must NEVER inherit another tenant's
 * identity — name, phone, website, or address — anywhere the profile surfaces
 * (the chrome lockup, outbound client emails, the client app, AI content).
 */
const NEUTRAL_DEFAULT: BusinessProfile = {
  businessName: "",
  tagline: "",
  location: "",
  phone: "",
  website: "",
  email: "",
  signupUrl: "",
  brief: "",
  voiceNotes: "",
  marketingBrain: "",
  policies: "",
  faqs: [],
};

/**
 * Merge stored overrides onto the neutral baseline, then fall an unset
 * businessName back to the tenant's OWN registry name (`name`) — never a
 * hardcoded or other tenant's name. `name` comes from the control-plane tenant
 * row. There is deliberately no per-slug baseline: the original tenant used to
 * get a hardcoded Renova identity here, and that was one of the special cases
 * that made "which account am I in" impossible to answer (see
 * scripts/merge-renova-into-optimal-health.cjs).
 */
function resolveProfile(
  name: string | undefined,
  stored: Partial<BusinessProfile>,
): BusinessProfile {
  const merged = { ...NEUTRAL_DEFAULT, ...stored };
  if (!merged.businessName) merged.businessName = name ?? "";
  return merged;
}

export const getBusinessProfile = cache((): BusinessProfile => {
  const tenant = getCurrentTenant();
  const stored = readKey<Partial<BusinessProfile>>("business_profile", {});
  return resolveProfile(tenant.name, stored);
});

/** Business profile for an explicit tenant (background jobs). */
export function getBusinessProfileForTenant(tenantId: number): BusinessProfile {
  const tenant = getTenantById(tenantId);
  const stored = readKeyForTenant<Partial<BusinessProfile>>(tenantId, "business_profile", {});
  return resolveProfile(tenant?.name, stored);
}

export function setBusinessProfile(profile: BusinessProfile): void {
  setKey("business_profile", profile);
}

/**
 * The brief is "complete enough" to ground the AI inbox once the free-text
 * brief is filled. Until then, auto-reply stays disabled.
 */
export function isBriefComplete(): boolean {
  return getBusinessProfile().brief.trim().length > 0;
}

export function isBriefCompleteForTenant(tenantId: number): boolean {
  return getBusinessProfileForTenant(tenantId).brief.trim().length > 0;
}
