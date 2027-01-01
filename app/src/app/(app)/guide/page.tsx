import { sql } from "drizzle-orm";

import { getCurrentMembership, requireUserPage } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { db, schema } from "@/lib/db";
import { getTenantRegion } from "@/lib/locale/regionStore";
import { getIntegrationTiles } from "@/lib/onboarding/connections";
import { getSchedulingMode, getVenueType } from "@/lib/settings";
import { HowToGuide } from "@/components/guide/HowToGuide";

export const dynamic = "force-dynamic";
export const metadata = { title: "How to guide | AdonisAgent" };

export default async function GuidePage() {
  await requireUserPage();
  const membership = getCurrentMembership();
  const tenantId = membership?.tenant.id ?? 0;
  const profile = getBusinessProfile();
  const venueType = getVenueType();
  const schedulingMode = getSchedulingMode();
  const region = getTenantRegion();
  const tiles = getIntegrationTiles(tenantId, "/settings/connections");
  const connectedCount = tiles.filter((t) => t.connected).length;

  let clientCount = 0;
  try {
    clientCount = db.select({ n: sql<number>`count(*)` }).from(schema.clients).get()?.n ?? 0;
  } catch {
    clientCount = 0;
  }

  const venueLabel =
    schedulingMode === "hybrid"
      ? "Hybrid Gym + Clinic"
      : venueType === "gaa_club"
        ? "GAA Club"
        : venueType === "gym"
          ? "Gym & Studio"
          : "Wellness Clinic";

  return (
    <HowToGuide
      businessName={profile.businessName || membership?.tenant.name || "your workspace"}
      venueLabel={venueLabel}
      schedulingMode={schedulingMode}
      currency={region.currency}
      connectedCount={connectedCount}
      totalConnections={tiles.length}
      clientCount={clientCount}
    />
  );
}
