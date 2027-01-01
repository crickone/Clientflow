"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { authDb } from "@/lib/db/control";
import { tenants } from "@/lib/db/schema";
import { getBusinessProfile, setBusinessProfile, type BusinessProfile } from "@/lib/businessProfile";
import { setReceiptsAutoEmail } from "@/lib/receipts/email";

/**
 * Save ONLY the fields that changed, merged into what is stored now.
 *
 * The form used to send the whole profile, so a stale copy of the page (the
 * browser's cached one after the brand interview saved, then an autofilled
 * phone number made it "dirty") wrote its empty brief and marketing brain
 * straight over the ones just saved. A patch can't clobber a field it
 * didn't touch.
 */
export async function updateBusinessProfile(patch: Partial<BusinessProfile>, opts?: { patchOnly?: boolean }) {
  await requireAdmin();
  // An out-of-date copy of the page (loaded before the patch form shipped)
  // sends the whole profile with no marker. Refuse it rather than let it write
  // old empty fields over newer ones; the page shows the error and a reload
  // fixes it.
  if (!opts?.patchOnly) {
    console.warn("[business-profile] refused a whole-profile save from an out-of-date page");
    return { ok: false as const, error: "This page is out of date. Reload it and make your change again." };
  }
  console.log(`[business-profile] patch: ${Object.keys(patch).join(",") || "(none)"}`);
  const current = getBusinessProfile();
  const str = (k: keyof BusinessProfile) => (typeof patch[k] === "string" ? (patch[k] as string).trim() : (current[k] as string));
  const clean: BusinessProfile = {
    ...current,
    businessName: str("businessName"),
    tagline: str("tagline"),
    location: str("location"),
    phone: str("phone"),
    website: str("website"),
    email: str("email"),
    signupUrl: typeof patch.signupUrl === "string" ? patch.signupUrl.trim() : current.signupUrl ?? "",
    brief: str("brief"),
    voiceNotes: str("voiceNotes"),
    marketingBrain: str("marketingBrain"),
    policies: str("policies"),
    faqs: Array.isArray(patch.faqs)
      ? patch.faqs.map((f) => ({ q: f.q.trim(), a: f.a.trim() })).filter((f) => f.q || f.a)
      : current.faqs,
  };
  setBusinessProfile(clean);

  // Keep the control-plane registry name (the account switcher + platform admin
  // read tenants.name) in sync with the business name so both match. The tenant
  // SLUG is never touched — only the display name; requireAdmin above scopes
  // this to the caller's own current tenant.
  const membership = getCurrentMembership();
  if (membership && clean.businessName) {
    authDb
      .update(tenants)
      .set({ name: clean.businessName })
      .where(eq(tenants.id, membership.tenant.id))
      .run();
  }

  // Identity feeds the chrome (metadata, sidebar, login) resolved in the layout.
  revalidatePath("/", "layout");
  return { ok: true as const };
}

/** "Email receipts automatically" (lib/receipts/email.ts), admin only. */
export async function setReceiptsAutoEmailAction(on: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Only an admin can change this." };
  }
  setReceiptsAutoEmail(on === true);
  revalidatePath("/settings/business");
  return { ok: true };
}
