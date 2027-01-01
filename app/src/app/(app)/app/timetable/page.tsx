import { requireClientPage } from "@/lib/clientAuth";
import { clientWeek, memberBookingStanding } from "@/lib/clientApp";
import { usualWeekSuggestions } from "@/lib/clientapp/usualWeek";
import { addDaysIso, todayIso } from "@/lib/timetable";
import { TimetableClient } from "@/components/clientapp/TimetableClient";

export const dynamic = "force-dynamic";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export default async function ClientTimetablePage(props: { searchParams: Promise<{ week?: string }> }) {
  const searchParams = await props.searchParams;
  const { clientId } = requireClientPage();
  const base = ISO.test(searchParams.week ?? "") ? searchParams.week! : todayIso();
  const { weekStart, classes } = clientWeek(clientId, base);

  const standing = memberBookingStanding(clientId);
  const today = todayIso();
  const usual = standing.canBook
    ? usualWeekSuggestions(clientId, Date.now(), standing)
    : { slots: [], creditsLeft: null, hasLastWeekMatch: false };

  return (
    <TimetableClient
      weekStart={weekStart}
      today={today}
      prevWeek={addDaysIso(weekStart, -7)}
      nextWeek={addDaysIso(weekStart, 7)}
      classes={classes}
      canBook={standing.canBook}
      frozenBlocked={standing.frozenBlocked}
      creditSummary={standing.creditSummary}
      usualSlots={usual.slots}
      usualCreditsLeft={usual.creditsLeft}
      usualHasLastWeekMatch={usual.hasLastWeekMatch}
    />
  );
}
