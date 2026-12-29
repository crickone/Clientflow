"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import {
  setSchedulingMode,
  setVenueType,
  type SchedulingMode,
  type VenueType,
} from "@/lib/settings";
import { REGION_PRESETS, type RegionPresetId } from "@/lib/locale/region";
import { saveTenantRegion } from "@/lib/locale/regionStore";

export async function updateVenueType(value: VenueType) {
  await requireAdmin();
  const v: VenueType = value === "gym" || value === "gaa_club" ? value : "clinic";
  setVenueType(v);
  // Vocabulary is resolved in the root layout, so revalidate the whole tree.
  revalidatePath("/", "layout");
  return { ok: true as const, venueType: v };
}

export async function updateSchedulingMode(value: SchedulingMode) {
  await requireAdmin();
  const m: SchedulingMode =
    value === "hybrid" ? "hybrid" : value === "timetable" ? "timetable" : "appointments";
  setSchedulingMode(m);
  // Nav and /app shell resolve scheduling mode in the root layout, so revalidate the whole tree.
  revalidatePath("/", "layout");
  return { ok: true as const, schedulingMode: m };
}

export async function updateTenantRegion(input: {
  presetId: RegionPresetId;
  defaultTaxRateBp?: number;
}) {
  await requireAdmin();
  const presetId: RegionPresetId =
    input.presetId && input.presetId in REGION_PRESETS ? input.presetId : "IE";
  const region = saveTenantRegion({
    presetId,
    ...(typeof input.defaultTaxRateBp === "number" ? { defaultTaxRateBp: input.defaultTaxRateBp } : {}),
  });
  revalidatePath("/", "layout");
  revalidatePath("/settings/venue");
  revalidatePath("/reports");
  return { ok: true as const, region };
}
