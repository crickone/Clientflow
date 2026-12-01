import { PageHeader } from "@/components/layout/PageHeader";
import { requireUser } from "@/lib/auth";
import {
  addDaysIso,
  getWeekSessions,
  listBookableClients,
  todayIso,
  weekStartMonday,
} from "@/lib/timetable";
import { TimetableView } from "@/components/timetable/TimetableView";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ week?: string; view?: string; day?: string; session?: string }>;
}

export default async function TimetablePage(props: Props) {
  const searchParams = await props.searchParams;
  await requireUser();

  const today = todayIso();
  const view = searchParams.view === "day" ? "day" : "week";
  const dayIso = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.day ?? "")
    ? searchParams.day!
    : today;
  // No week in the link: the week holding the day asked for (a class link
  // from the Dashboard names only the day), else this week.
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.week ?? "")
    ? weekStartMonday(searchParams.week!)
    : weekStartMonday(view === "day" ? dayIso : today);
  // ?session=<id> opens that class's booking list (Dashboard class rows link here).
  const sessionParam = Number.parseInt(searchParams.session ?? "", 10);
  const initialSessionId = Number.isInteger(sessionParam) && sessionParam > 0 ? sessionParam : null;

  const sessions = getWeekSessions(weekStart);
  const clients = listBookableClients().map((c) => ({
    id: c.id,
    name: `${c.firstName} ${c.lastName ?? ""}`.trim(),
  }));

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Programs"
        title="Timetable"
        subtitle="Group classes & sessions — schedule once, book clients in."
      />
      <TimetableView
        weekStart={weekStart}
        prevWeek={addDaysIso(weekStart, -7)}
        nextWeek={addDaysIso(weekStart, 7)}
        today={today}
        view={view}
        dayIso={dayIso}
        sessions={sessions}
        clients={clients}
        initialSessionId={initialSessionId}
      />
    </div>
  );
}
