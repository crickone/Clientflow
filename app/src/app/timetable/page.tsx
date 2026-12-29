import { requireUser } from "@/lib/auth";
import { listStaff } from "@/lib/staff";
import { getWeekSessions, listBookableClients } from "@/lib/timetable";
import { getGymBookingRules } from "@/lib/timetableRules";
import { dublinToday } from "@/lib/billing/dates";
import { resolveTimetableUrl } from "@/lib/classes/timetableUrl";
import { TimetableView } from "@/components/timetable/TimetableView";
import { ScheduleTabs } from "@/components/layout/ScheduleTabs";
import { getSchedulingMode, getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ week?: string; view?: string; day?: string; session?: string }>;
}

export default async function TimetablePage(props: Props) {
  const searchParams = await props.searchParams;
  await requireUser();

  // Irish date, so the phone list and its Europe/Dublin clock agree after midnight in summer.
  const today = dublinToday();
  // ?view=week|day keeps that view; no view is "auto" (week on wide screens,
  // one day's class rows on phones). ?session=<id> opens that class's booking
  // list (Dashboard class rows link here).
  const { mode, weekStart, dayIso, initialSessionId } = resolveTimetableUrl(searchParams, today);

  const sessions = getWeekSessions(weekStart);
  const clients = listBookableClients().map((c) => ({
    id: c.id,
    name: `${c.firstName} ${c.lastName ?? ""}`.trim(),
  }));
  const staffMembers = listStaff()
    .filter((s) => s.isActive)
    .map((s) => ({ id: s.id, name: s.name }));

  const modeSetting = getSchedulingMode();
  const vocab = getVocab(getVenueType());
  const bookingRules = getGymBookingRules();

  // The title lives in TimetableView's one toolbar row (no PageHeader band).
  return (
    <div className="workspace-tabs-wrap">
      <ScheduleTabs mode={modeSetting} bookingsLabel={vocab.bookings} />
      <div className="app-page">
        <TimetableView
          weekStart={weekStart}
          today={today}
          mode={mode}
          dayIso={dayIso}
          sessions={sessions}
          clients={clients}
          staffMembers={staffMembers}
          initialSessionId={initialSessionId}
          bookingRules={bookingRules}
        />
      </div>
    </div>
  );
}
