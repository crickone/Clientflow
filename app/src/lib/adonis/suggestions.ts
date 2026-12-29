import "server-only";

import { eq } from "drizzle-orm";

import { controlSqlite } from "@/lib/db/control";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import {
  classSchedules,
  imageLibraryAssets,
  libraryFolders,
  packages,
  therapies,
} from "@/lib/db/schema";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getSchedulingModeForTenant, getVenueType } from "@/lib/settings";
import { hasAppointments, hasTimetable } from "@/lib/scheduling/mode";
import { buildAdonisSuggestions, type AdonisSuggestions } from "./suggestionsModel";

/**
 * Loads lightweight tenant signals (services/classes, video folders, connected
 * Meta/Google accounts, packages) and returns business-tailored Adonis prompts.
 */
export function getAdonisSuggestionsForTenant(tenantId: number): AdonisSuggestions {
  return runWithTenant(tenantId, () => {
    const db = getTenantDbById(tenantId);
    const profile = getBusinessProfile();
    const schedulingMode = getSchedulingModeForTenant(tenantId);

    const classNames = hasTimetable(schedulingMode)
      ? db
          .select({ name: classSchedules.name })
          .from(classSchedules)
          .where(eq(classSchedules.isActive, true))
          .all()
          .map((r) => r.name)
      : [];
    const therapyNames = hasAppointments(schedulingMode)
      ? db
          .select({ name: therapies.name })
          .from(therapies)
          .where(eq(therapies.isActive, true))
          .all()
          .map((r) => r.name)
      : [];
    const services = [...classNames, ...therapyNames];

    const videoRows = db
      .select({ folderId: imageLibraryAssets.folderId })
      .from(imageLibraryAssets)
      .where(eq(imageLibraryAssets.kind, "video"))
      .all();
    const folderIdsWithVideo = new Set(
      videoRows.map((r) => r.folderId).filter((id): id is number => id != null),
    );
    const videoFolders =
      folderIdsWithVideo.size > 0
        ? db
            .select({ id: libraryFolders.id, name: libraryFolders.name })
            .from(libraryFolders)
            .all()
            .filter((f) => folderIdsWithVideo.has(f.id))
            .map((f) => f.name)
        : [];

    const hasPackages = Boolean(
      db.select({ id: packages.id }).from(packages).limit(1).get(),
    );

    const hasMetaAds = Boolean(
      controlSqlite
        .prepare("SELECT 1 FROM facebook_ad_accounts WHERE tenant_id = ? LIMIT 1")
        .get(tenantId),
    );
    const hasGoogleBusiness = Boolean(
      controlSqlite
        .prepare("SELECT 1 FROM google_business_connections WHERE tenant_id = ? LIMIT 1")
        .get(tenantId),
    );

    return buildAdonisSuggestions({
      businessName: profile.businessName || "",
      city: profile.location?.split(",")[0]?.trim() || null,
      venueType: getVenueType(),
      schedulingMode,
      services,
      videoFolders,
      hasMetaAds,
      hasGoogleBusiness,
      hasPackages,
    });
  });
}
