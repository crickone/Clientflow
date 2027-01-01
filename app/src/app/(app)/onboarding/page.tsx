import { redirect } from "next/navigation";

import { getCurrentMembership, requireAdminPage } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getTenantRegion } from "@/lib/locale/regionStore";
import { getIntegrationTiles } from "@/lib/onboarding/connections";
import { getSchedulingMode, getVenueType } from "@/lib/settings";
import {
  OnboardingWizard,
  type OnboardingStep,
} from "@/components/onboarding/OnboardingWizard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Welcome | AdonisAgent" };

export default async function OnboardingPage(props: {
  searchParams: Promise<{ step?: string; connected?: string; oauth_error?: string }>;
}) {
  await requireAdminPage();
  const membership = getCurrentMembership();
  if (!membership) redirect("/select-account");

  const sp = await props.searchParams;
  let initialStep: OnboardingStep = "venue";
  if (sp.step === "members") initialStep = "members";
  else if (sp.step === "tools" || sp.connected || sp.oauth_error) initialStep = "tools";

  const profile = getBusinessProfile();
  const venueType = getVenueType();
  const schedulingMode = getSchedulingMode();
  const region = getTenantRegion();
  const tiles = getIntegrationTiles(membership.tenant.id, "/onboarding?step=tools");

  return (
    <OnboardingWizard
      initialStep={initialStep}
      initialBusinessName={profile.businessName || membership.tenant.name}
      initialVenueType={venueType}
      initialSchedulingMode={schedulingMode}
      initialRegionPreset={region.presetId}
      tiles={tiles}
    />
  );
}
