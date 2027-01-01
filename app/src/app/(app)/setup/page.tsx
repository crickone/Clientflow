import Link from "next/link";
import { Sparkles } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { requireAdminPage } from "@/lib/auth";
import { getSetupSummary } from "@/lib/setup/steps";
import { getVenueType, getSchedulingMode } from "@/lib/settings";
import { getBusinessProfile } from "@/lib/businessProfile";
import { SetupChecklist } from "@/components/setup/SetupChecklist";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  await requireAdminPage();
  const summary = getSetupSummary();
  const isAdmin = true;
  const profile = getBusinessProfile();
  const venue = getVenueType();

  const heading =
    venue === "gaa_club"
      ? {
          title: "Set up your club",
          subtitle: "Everything your management team and players need to get running. Each step ticks itself off once it is done.",
        }
      : venue === "gym"
        ? {
            title: "Set up your gym",
            subtitle: "Everything your gym needs to run classes, coaching and members. Each step ticks itself off once it is done.",
          }
        : {
            title: "Set up your clinic",
            subtitle: "Everything your clinic needs to take bookings and run smoothly. Each step ticks itself off once it is done.",
          };

  return (
    <div className="app-page">
      <PageHeader
        title={heading.title}
        subtitle={heading.subtitle}
        actions={
          <Link href="/onboarding" className="btn btn--primary btn--sm">
            <Sparkles size={14} /> Launch guided setup
          </Link>
        }
      />
      <SetupChecklist
        summary={summary}
        isAdmin={isAdmin}
        venue={venue}
        scheduling={getSchedulingMode()}
        businessDefaults={{
          businessName: profile.businessName,
          tagline: profile.tagline,
          location: profile.location,
          phone: profile.phone,
          website: profile.website,
        }}
      />
    </div>
  );
}
