import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { requireAdminPage } from "@/lib/auth";
import { CardLabel } from "@/components/ui/Card";
import { getSchedulingMode, getVenueType } from "@/lib/settings";
import { getTenantRegion } from "@/lib/locale/regionStore";
import { VenueTypeForm } from "@/components/settings/VenueTypeForm";
import { SchedulingModeForm } from "@/components/settings/SchedulingModeForm";
import { RegionForm } from "@/components/settings/RegionForm";

export const dynamic = "force-dynamic";

export default async function VenueTypeSettingsPage() {
  await requireAdminPage();
  const current = getVenueType();
  const scheduling = getSchedulingMode();
  const region = getTenantRegion();

  return (
    <div className="app-page" style={{ maxWidth: 720 }}>
      <PageHeader
        eyebrow="Settings"
        title="Venue type"
        subtitle="Choose the vocabulary used across the app. The underlying data is identical — only the labels change."
      />
      <Card style={{ padding: 28 }}>
        <VenueTypeForm current={current} />
      </Card>

      <Card style={{ padding: 28, marginTop: 16 }}>
        <CardLabel>Scheduling</CardLabel>
        <p style={{ color: "var(--text-secondary)", fontSize: 14.5, lineHeight: 1.55, margin: "8px 0 18px" }}>
          Choose whether this business runs 1:1 appointments, a group class timetable, or Hybrid mode with both in one workspace.
        </p>
        <SchedulingModeForm current={scheduling} />
      </Card>

      <Card style={{ padding: 28, marginTop: 16 }}>
        <CardLabel>Region, currency &amp; VAT</CardLabel>
        <p style={{ color: "var(--text-secondary)", fontSize: 14.5, lineHeight: 1.55, margin: "8px 0 18px" }}>
          Sets your billing currency (EUR or GBP), Direct Debit scheme (SEPA Core or UK Bacs), local timezone, and default VAT rate for exports.
        </p>
        <RegionForm current={region} />
      </Card>
    </div>
  );
}
