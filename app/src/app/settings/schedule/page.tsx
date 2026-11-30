import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { ScheduleForm } from "@/components/settings/ScheduleForm";
import { getSettings } from "@/lib/settings";
import { requireAdminPage } from "@/lib/auth";
import { asc, eq } from "drizzle-orm";
import { DayLimitsCard } from "@/components/settings/DayLimitsCard";
import { db } from "@/lib/db";
import { therapies } from "@/lib/db/schema";
import { listDayLimits } from "@/lib/scheduling/dayLimitRepo";

export const dynamic = "force-dynamic";

export default async function SchedulePage() {
  await requireAdminPage();
  const settings = getSettings();
  const treatments = db
    .select({ id: therapies.id, name: therapies.name })
    .from(therapies)
    .where(eq(therapies.isActive, true))
    .orderBy(asc(therapies.name))
    .all();
  return (
    <div className="app-page" style={{ maxWidth: 880 }}>
      <PageHeader
        eyebrow="Settings"
        title="Schedule"
        subtitle="Opening hours, calendar grid, and how the booking flow handles overlap."
      />
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <ScheduleForm settings={settings} />
        <DayLimitsCard limits={listDayLimits()} therapies={treatments} />
      </div>
    </div>
  );
}
