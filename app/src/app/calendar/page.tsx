import Link from "next/link";
import { CalendarDays } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { requireUserPage } from "@/lib/auth";
import { listEventsInRange } from "@/lib/calendar";
import { getSchedulingMode, getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";
import { CalendarView } from "@/components/calendar/CalendarView";

export const dynamic = "force-dynamic";

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DAY = 86_400_000;

export default async function CalendarPage(
  props: {
    searchParams: Promise<{ m?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  await requireUserPage();

  const todayIso = new Date().toISOString().slice(0, 10);
  const param = /^\d{4}-\d{2}$/.test(searchParams.m ?? "") ? searchParams.m! : todayIso.slice(0, 7);
  const [y, m] = param.split("-").map(Number); // m: 1-12

  const first = new Date(Date.UTC(y, m - 1, 1));
  const firstWeekday = (first.getUTCDay() + 6) % 7; // Monday = 0
  const gridStart = new Date(Date.UTC(y, m - 1, 1 - firstWeekday));
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart.getTime() + i * DAY);
    const iso = d.toISOString().slice(0, 10);
    return { date: iso, day: d.getUTCDate(), inMonth: d.getUTCMonth() === m - 1, isToday: iso === todayIso };
  });

  const events = listEventsInRange(cells[0].date, cells[41].date);
  const prevMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const nextMonth = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);

  const mode = getSchedulingMode();
  const vocab = getVocab(getVenueType());
  const scheduleHref = mode === "appointments" ? "/appointments" : "/timetable";
  const scheduleLabel = mode === "appointments" ? vocab.bookings : "Timetable";

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Schedule"
        title="Diary"
        subtitle={`Your own meetings, reminders and events. ${vocab.member} bookings are under ${scheduleLabel}.`}
        actions={
          <Link href={scheduleHref}>
            <Button variant="ghost">
              <CalendarDays size={15} /> {scheduleLabel}
            </Button>
          </Link>
        }
      />
      <CalendarView
        label={`${MONTH_NAMES[m - 1]} ${y}`}
        prevMonth={prevMonth}
        nextMonth={nextMonth}
        thisMonth={todayIso.slice(0, 7)}
        today={todayIso}
        cells={cells}
        events={events}
      />
    </div>
  );
}
