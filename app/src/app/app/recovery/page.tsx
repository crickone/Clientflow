import { redirect } from "next/navigation";

import { ClinicHomeExperience, type ClinicQuickLink } from "@/components/clientapp/home/ClinicHomeExperience";
import { memberCheckin } from "@/lib/checkins";
import { loadClinicHomeData } from "@/lib/clientapp/clinicHome";
import { requireClientPage } from "@/lib/clientAuth";
import { isModuleOn } from "@/lib/features";
import { memberHabits } from "@/lib/habits";
import { bodyScansEnabled } from "@/lib/inbody/scans";
import { hasAppointments } from "@/lib/scheduling/mode";
import { getFeatureFlagsForTenant, getSchedulingModeForTenant } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * Dedicated Recovery Suite tab inside `/app` for Hybrid venues (performance
 * gyms offering 1:1 recovery rooms such as sauna, cold plunge, HBOT, infrared,
 * PEMF, and massage alongside coached group classes).
 */
export default async function ClientRecoveryPage() {
  const { clientId, tenantId } = requireClientPage();
  const cFlags = getFeatureFlagsForTenant(tenantId);
  const schedulingMode = getSchedulingModeForTenant(tenantId);

  if (!hasAppointments(schedulingMode) || !isModuleOn(cFlags, "calendar")) {
    redirect("/app");
  }

  const clinicData = loadClinicHomeData(tenantId, clientId);
  const checkin = memberCheckin(clientId);
  const habits = memberHabits(clientId);
  const scansOn = bodyScansEnabled(tenantId);
  const now = Date.now();
  const dateLine = new Date(now).toLocaleDateString("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Europe/Dublin",
  });

  const quickLinks: ClinicQuickLink[] = [
    { key: "receipts", href: "/app/receipts", label: "Receipts", icon: "receipts" },
    { key: "assistant", href: "/app/concierge", label: "Ask", icon: "assistant" },
  ];
  if (checkin) {
    quickLinks.push({
      key: "checkin",
      href: "/app/checkin",
      label: "Check-in",
      accent: checkin.due,
      dot: checkin.due,
      icon: "checkin",
    });
  }
  if (habits && habits.habits.length > 0) {
    quickLinks.push({
      key: "habits",
      href: "/app/habits",
      label: "Habits",
      count: `${habits.tickedToday.size}/${habits.habits.length}`,
      accent: habits.tickedToday.size === habits.habits.length,
      icon: "habits",
    });
  }
  if (scansOn) {
    quickLinks.push({ key: "scans", href: "/app/body", label: "Body Scans", icon: "scans" });
  }

  return (
    <ClinicHomeExperience
      greetingText="Recovery Suite"
      dateLine={dateLine}
      quickLinks={quickLinks}
      clinic={clinicData}
    />
  );
}
