import { requireClientPage } from "@/lib/clientAuth";
import { clientMembership, clientWeek } from "@/lib/clientApp";
import { usualWeekSuggestions } from "@/lib/clientapp/usualWeek";
import { isBookableStatus } from "@/lib/memberships/standing";
import { listClientGymPackages } from "@/lib/sessionPackages";
import { addDaysIso, todayIso } from "@/lib/timetable";
import { TimetableClient } from "@/components/clientapp/TimetableClient";

export const dynamic = "force-dynamic";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export default async function ClientTimetablePage(props: { searchParams: Promise<{ week?: string }> }) {
  const searchParams = await props.searchParams;
  const { clientId } = requireClientPage();
  const base = ISO.test(searchParams.week ?? "") ? searchParams.week! : todayIso();
  const { weekStart, classes } = clientWeek(clientId, base);

  const m = clientMembership(clientId);
  const activePackages = listClientGymPackages(clientId).filter(
    (p) => p.status === "active" && (p.unlimitedSessions || p.sessionsUsed < p.sessionsTotal),
  );
  const hasBookableMembership = m !== null && isBookableStatus(m.status);
  const hasBookablePackage = activePackages.length > 0;
  const canBook = hasBookableMembership || hasBookablePackage;
  const frozenBlocked = !canBook && m?.status === "frozen";

  const pkgUnlimited = activePackages.some((p) => p.unlimitedSessions);
  const pkgRemaining = activePackages.reduce(
    (sum, p) => sum + Math.max(0, p.sessionsTotal - p.sessionsUsed),
    0,
  );

  let creditSummary: string | null = null;
  if (hasBookableMembership && m) {
    if (m.unlimitedSessions) {
      creditSummary = `${m.name} · Unlimited sessions`;
    } else {
      const left = Math.max(0, m.sessionsQuantity - m.sessionsUsed);
      const baseText = `${left} of ${m.sessionsQuantity} sessions left this period`;
      creditSummary = hasBookablePackage
        ? pkgUnlimited
          ? `${baseText} (+ unlimited package)`
          : `${baseText} (+ ${pkgRemaining} package ${pkgRemaining === 1 ? "credit" : "credits"})`
        : baseText;
    }
  } else if (hasBookablePackage) {
    creditSummary = pkgUnlimited
      ? "Active package · Unlimited sessions"
      : `${pkgRemaining} session ${pkgRemaining === 1 ? "credit" : "credits"} remaining`;
  }

  const today = todayIso();
  const usual = canBook ? usualWeekSuggestions(clientId) : { slots: [], creditsLeft: null, hasLastWeekMatch: false };

  return (
    <TimetableClient
      weekStart={weekStart}
      today={today}
      prevWeek={addDaysIso(weekStart, -7)}
      nextWeek={addDaysIso(weekStart, 7)}
      classes={classes}
      canBook={canBook}
      frozenBlocked={frozenBlocked}
      creditSummary={creditSummary}
      usualSlots={usual.slots}
      usualCreditsLeft={usual.creditsLeft}
      usualHasLastWeekMatch={usual.hasLastWeekMatch}
    />
  );
}
