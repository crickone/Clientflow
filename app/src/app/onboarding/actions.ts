"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { getBusinessProfile, setBusinessProfile } from "@/lib/businessProfile";
import { REGION_PRESETS, type RegionPresetId } from "@/lib/locale/region";
import { saveTenantRegion } from "@/lib/locale/regionStore";
import {
  setSchedulingMode,
  setVenueType,
  type SchedulingMode,
  type VenueType,
} from "@/lib/settings";
import { markOnboardingCompleted } from "@/lib/onboarding/state";

export async function saveOnboardingVenueAction(input: {
  businessName: string;
  venueType: VenueType;
  schedulingMode: SchedulingMode;
  regionPresetId: RegionPresetId;
}) {
  await requireAdmin();

  const name = input.businessName.trim();
  if (name) {
    const cur = getBusinessProfile();
    if (cur.businessName !== name) {
      setBusinessProfile({ ...cur, businessName: name });
    }
  }

  const venue: VenueType =
    input.venueType === "gym" || input.venueType === "gaa_club" ? input.venueType : "clinic";
  const mode: SchedulingMode =
    input.schedulingMode === "hybrid"
      ? "hybrid"
      : input.schedulingMode === "timetable"
        ? "timetable"
        : "appointments";
  const presetId: RegionPresetId =
    input.regionPresetId in REGION_PRESETS ? input.regionPresetId : "IE";

  setVenueType(venue);
  setSchedulingMode(mode);
  saveTenantRegion({ presetId });

  revalidatePath("/", "layout");
  revalidatePath("/onboarding");
  revalidatePath("/settings/venue");
  return { ok: true as const };
}

export async function completeOnboardingAction() {
  await requireAdmin();
  markOnboardingCompleted();
  revalidatePath("/dashboard");
  revalidatePath("/onboarding");
  return { ok: true as const };
}
