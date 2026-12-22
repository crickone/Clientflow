import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { ChevronRight, Clock, MapPin, Shield, Sparkles } from "lucide-react";

import { memberCheckin } from "@/lib/checkins";
import { GaaRsvpButtons } from "@/components/clientapp/GaaRsvpButtons";
import { listClientGaaEvents, listClientPublishedTeamSheets } from "@/lib/gaa/store";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import { buildBiometricRecommendations } from "@/lib/clientapp/biometricCoach";
import { BiometricActionsCard } from "@/components/clientapp/BiometricActionsCard";
import { DayOneWelcomeCard } from "@/components/clientapp/home/DayOneWelcomeCard";
import { UsualWeekCard } from "@/components/clientapp/UsualWeekCard";
import { monthlyRecapTeaser } from "@/lib/clientapp/monthlyRecap";
import { usualWeekSuggestions } from "@/lib/clientapp/usualWeek";
import { businessContact } from "@/lib/agreements";
import { isModuleOn } from "@/lib/features";
import { getFeatureFlagsForTenant, getSchedulingModeForTenant } from "@/lib/settings";
import { assignedNutritionPlans, assignedWorkoutPrograms, clientDashboard } from "@/lib/clientApp";
import { memberHabits } from "@/lib/habits";
import { WEEKDAYS } from "@/lib/memberChoicesModel";

import { requireClientPage } from "@/lib/clientAuth";
import { QuietRow } from "@/components/clientapp/programs/kit";
import { HomeButtons } from "@/components/clientapp/home/HomeButtons";
import { HomeHero } from "@/components/clientapp/home/HomeHero";
import { HomeStrength } from "@/components/clientapp/home/HomeStrength";
import { HomeTiles } from "@/components/clientapp/home/HomeTiles";
import { ReadinessRingCard } from "@/components/clientapp/ReadinessRingCard";
import { clockLabel, dublinHour, featureButtons, greeting, heroChips, homeTiles, pickHero, roundTotal, strengthTrend } from "@/components/clientapp/home/homeModel";
import { connectionsFor, recentDays } from "@/lib/wearables/store";
import { PROVIDER_NAME } from "@/lib/wearables/model";
import { buildReadinessSnapshot } from "@/lib/wearables/readiness";
import { memberSeesPrograms } from "@/lib/programs/access";
import { enrolmentCounts, liveEnrolment, planFor, programWeek } from "@/lib/programs/enrolments";
import { sessionCount, weekLabel } from "@/lib/programs/planner";
import { kgToUnit } from "@/lib/programs/units";
import { dayLabel } from "@/components/clientapp/ui";
import { todayIso } from "@/lib/timetable";
import { mealsForDay } from "@/lib/meals";
import { dayTotals } from "@/lib/mealsModel";
import { trainingOverview } from "@/lib/trainingOverview";
import { dateKey } from "@/lib/trainingProgress";
import { openSession } from "@/lib/workoutLog";

export const dynamic = "force-dynamic";

/** Home: Day 1 welcome, usual-week 1-tap rebook, today's session, monthly recap teaser, four quick buttons and your strength. */
export default async function ClientHome(props: {
  searchParams?: Promise<{ welcome?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const { clientId, client, tenantId } = requireClientPage();
  const programsVisible = memberSeesPrograms({ tenantId, client, clientId });
  const d = clientDashboard(clientId);
  const t = trainingOverview(clientId);
  const today = dateKey(Date.now());
  const mealsToday = dayTotals(mealsForDay(clientId, today));
  const checkin = memberCheckin(clientId);
  const habits = memberHabits(clientId);

  // A running DIY program leads; otherwise the coach's plan does (the same rule as Workouts).
  const view = programsVisible ? liveEnrolment(clientId) : null;
  const diy = view && view.status === "active" ? view : null;
  const weekDays = diy ? programWeek(diy) : t.plan?.days ?? null;
  const planned = weekDays ? weekDays.filter((x) => x.status !== "rest").length : 0;
  const done = weekDays ? weekDays.filter((x) => x.status === "done").length : 0;
  // Only one workout can be open at a time. The program's own open session is the hero's Continue; any other open workout is the hero instead.
  const open = diy ? openSession(clientId) : null;
  const openIsProgram = !!diy && !!open && open.enrolmentId === diy.id;
  const next = d.nextClass;

  const unit = diy?.unit ?? "kg";
  const plan = diy ? planFor(diy) : null;
  const now = Date.now();
  const hero = pickHero({
    open: t.open && !openIsProgram ? { id: t.open.id, dayName: t.open.dayName } : null,
    program: diy
      ? {
          plan: plan
            ? {
                dayName: plan.dayName,
                weekLabel: weekLabel(diy.template, diy.state),
                chips: heroChips(plan.exercises, (kg) => String(kgToUnit(kg, unit))),
                today: !!weekDays?.some((x) => x.status === "today" && x.title !== null),
              }
            : null,
          inProgress: openIsProgram,
          sessionsDone: enrolmentCounts(diy.id).done,
          roundTotal: roundTotal({ sessions: sessionCount(diy.template), lengthWeeks: diy.template.lengthWeeks, weeks: diy.template.weeks.length }),
        }
      : null,
    next: !diy && t.next ? { programId: t.next.programId, dayPosition: t.next.dayPosition, dayName: t.next.dayName } : null,
    programsVisible,
    paused: view?.status === "paused",
  });
  const nextWhen = next ? `${next.date === todayIso() ? "Today" : dayLabel(next.date, { weekday: "short" })} ${clockLabel(next.startTime)}` : null;
  const tiles = homeTiles({ week: { done, planned }, streak: t.streak });
  const todayDate = todayIso();
  const cFlags = getFeatureFlagsForTenant(tenantId);
  const schedulingMode = getSchedulingModeForTenant(tenantId);
  const showClasses = isModuleOn(cFlags, "timetable") && schedulingMode === "timetable";
  const showFixtures = isModuleOn(cFlags, "gaa");

  const gaaEvents = showFixtures
    ? listClientGaaEvents(clientId, { limit: 40, includeClubFallback: true, includeCompleted: true })
    : [];
  const gaaPublishedSheets = showFixtures ? listClientPublishedTeamSheets(clientId, { limit: 10 }) : [];
  const upcomingGaaEvents = gaaEvents.filter(
    (e) => (e.status === "scheduled" || e.status === "postponed") && e.date >= todayDate,
  );
  const nextFixture =
    upcomingGaaEvents[0] ??
    [...gaaEvents].reverse().find((e) => e.publishedTeamSheetId != null) ??
    gaaEvents[gaaEvents.length - 1] ??
    null;
  const featuredTeamSheet =
    gaaPublishedSheets.find((s) => s.eventId !== nextFixture?.id) ?? null;

  const buttons = featureButtons({
    proteinToday: mealsToday.protein,
    nextClass: next && nextWhen ? { name: next.name, when: nextWhen } : null,
    showClasses,
    fixtures: showFixtures
      ? { upcomingCount: upcomingGaaEvents.length, teamSheetCount: gaaPublishedSheets.length }
      : null,
    checkin: checkin
      ? {
          due: checkin.due,
          daysLate: checkin.daysLate,
          dueSince: WEEKDAYS[checkin.weekday - 1],
          next: new Date(`${checkin.next}T12:00:00Z`).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }),
        }
      : null,
    habits: habits ? { done: habits.tickedToday.size, total: habits.habits.length } : null,
  });
  const trend = strengthTrend(t.strength, t.lifts.filter((l) => l.sessions > 1).length);
  const devices = connectionsFor(tenantId, clientId);
  const readiness = devices.length > 0 ? buildReadinessSnapshot(recentDays(tenantId, clientId, 7)) : null;
  const deviceLabel = devices.length === 1 ? PROVIDER_NAME[devices[0].provider] : devices.length > 1 ? "Wearables" : undefined;
  const activePkgs = db
    .select()
    .from(packages)
    .where(and(eq(packages.clientId, clientId), eq(packages.isActive, true)))
    .all()
    .map((p) => ({
      id: p.id,
      name: p.packageName,
      remainingSessions: Math.max(0, p.totalSessions - p.sessionsUsed),
      totalSessions: p.totalSessions,
      expiryDate: p.expiryDate,
    }));

  const actionCues = buildBiometricRecommendations({
    readiness,
    packages: activePkgs,
    hasBookedToday: Boolean(next && next.date === todayDate),
    todayIso: todayDate,
    schedulingMode,
  });

  // Magic Moment #1: Day 1 Welcome Card (explicit ?welcome=1 right after password setup,
  // or first-time member with zero sessions/bookings yet).
  const justActivated = searchParams.welcome === "1";
  const isFreshMember =
    justActivated || (d.totalAttended === 0 && t.totalWorkouts === 0 && d.upcomingCount === 0);
  let welcomeCard: {
    readyItems: string[];
    primaryAction: { label: string; href: string };
    secondaryAction: { label: string; href: string } | null;
  } | null = null;

  if (isFreshMember) {
    const readyItems: string[] = [];
    if (d.membership) {
      readyItems.push(
        d.membership.unlimitedSessions
          ? `${d.membership.name} · Unlimited classes`
          : `${d.membership.name} · ${Math.max(0, d.membership.sessionsQuantity - d.membership.sessionsUsed)} sessions ready`,
      );
    } else if (activePkgs.length > 0) {
      const totalLeft = activePkgs.reduce((sum, p) => sum + p.remainingSessions, 0);
      readyItems.push(`${activePkgs[0].name} · ${totalLeft} ${totalLeft === 1 ? "session" : "sessions"} ready`);
    }
    const wkPlans = assignedWorkoutPrograms(clientId);
    if (wkPlans.length > 0) {
      readyItems.push(`Workout plan ready: ${wkPlans[0].title}`);
    } else if (diy) {
      readyItems.push(`Program ready: ${diy.template.name}`);
    }
    const nutPlans = assignedNutritionPlans(clientId);
    if (nutPlans.length > 0) {
      readyItems.push(`Nutrition plan ready: ${nutPlans[0].title}`);
    }
    if (next && nextWhen) {
      readyItems.push(`First class booked: ${next.name} (${nextWhen})`);
    }
    if (showFixtures && nextFixture) {
      readyItems.push(`Fixture: ${nextFixture.title} (${dayLabel(nextFixture.date)})`);
    }
    if (showFixtures && gaaPublishedSheets.length > 0) {
      readyItems.push(`Published team sheet ready to view`);
    }

    const primaryAction =
      showFixtures && (nextFixture || gaaPublishedSheets.length > 0)
        ? { label: "View fixtures & team sheets", href: "/app/fixtures" }
        : showClasses && !next
          ? { label: "Book your first class", href: "/app/timetable" }
          : hero && (hero.kind === "program" || hero.kind === "plan")
            ? { label: "Start Day 1", href: hero.kind === "program" ? "/app/programs/mine" : "/app/workouts" }
            : { label: "Set your goal", href: "/app/goal" };

    const secondaryAction =
      primaryAction.href !== "/app/goal"
        ? { label: "Set your nutrition & training goal", href: "/app/goal" }
        : { label: "View your plan & credits", href: "/app/membership" };

    welcomeCard = { readyItems: readyItems.slice(0, 3), primaryAction, secondaryAction };
  }

  // Magic Moment #3: One-tap "Same as last week" rebooking (timetable tenants only).
  const usual = showClasses ? usualWeekSuggestions(clientId, now) : { slots: [], creditsLeft: null, hasLastWeekMatch: false };

  // Magic Moment #5: Monthly "Wrapped" recap teaser (when member has real activity).
  const recapTeaser = monthlyRecapTeaser(clientId, now);

  const dateLine = new Date(now).toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Dublin" });

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <header className="pk-greet">
        <div className="pk-greet-date">{dateLine}</div>
        <h1 className="pk-greet-title">{greeting(dublinHour(now), client.firstName)}</h1>
      </header>

      {nextFixture && (
        <div
          style={{
            padding: 16,
            borderRadius: "var(--radius-lg)",
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            display: "flex",
            flexDirection: "column",
            gap: 11,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--accent-ink)" }}>
              {nextFixture.date >= todayDate
                ? nextFixture.kind === "match"
                  ? "Next match"
                  : "Next pitch training"
                : "Recent fixture"}{" "}
              · {nextFixture.squadName}
            </span>
            <Link
              href="/app/fixtures"
              style={{ fontSize: 12.5, color: "var(--text-secondary)", textDecoration: "none" }}
            >
              All fixtures →
            </Link>
          </div>
          <Link
            href={`/app/fixtures/${nextFixture.id}`}
            style={{
              fontSize: 16.5,
              fontWeight: 600,
              color: "var(--text-primary)",
              textDecoration: "none",
              letterSpacing: "-0.015em",
            }}
          >
            {nextFixture.title}
          </Link>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Clock size={13} style={{ color: "var(--text-tertiary)" }} />
              {dayLabel(nextFixture.date)} · {nextFixture.startTime}
              {nextFixture.meetTime ? ` (Meet ${nextFixture.meetTime})` : ""}
            </span>
            {nextFixture.venueName && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <MapPin size={13} style={{ color: "var(--text-tertiary)" }} />
                {nextFixture.venueName}
              </span>
            )}
          </div>
          {nextFixture.isMySquad && nextFixture.status === "scheduled" && nextFixture.date >= todayDate && (
            <GaaRsvpButtons eventId={nextFixture.id} initialStatus={nextFixture.myRsvp} compact />
          )}
          {nextFixture.publishedTeamSheetId ? (
            <Link
              href={`/app/fixtures/${nextFixture.id}`}
              className="btn btn--primary btn--sm"
              style={{ width: "100%", justifyContent: "center", textDecoration: "none" }}
            >
              <Shield size={14} />
              {nextFixture.mySelectedSlot != null
                ? `View team sheet · You're #${nextFixture.mySelectedSlot}`
                : `View 1–${nextFixture.publishedTeamSheetFormat ?? 15} team sheet`}
            </Link>
          ) : (
            <Link
              href={`/app/fixtures/${nextFixture.id}`}
              className="btn btn--secondary btn--sm"
              style={{ width: "100%", justifyContent: "center", textDecoration: "none" }}
            >
              Fixture details
              <ChevronRight size={14} />
            </Link>
          )}
        </div>
      )}

      {featuredTeamSheet && (
        <Link
          href={
            featuredTeamSheet.eventId != null
              ? `/app/fixtures/${featuredTeamSheet.eventId}`
              : "/app/fixtures?tab=sheets"
          }
          style={{
            padding: "13px 15px",
            borderRadius: "var(--radius-lg)",
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            textDecoration: "none",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
            <span
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: "var(--accent-soft)",
                border: "1px solid var(--accent-ring)",
                color: "var(--accent-ink)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Shield size={17} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--accent-ink)" }}>
                Published team sheet · {featuredTeamSheet.squadName}
              </div>
              <div
                style={{
                  fontSize: 14.5,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {featuredTeamSheet.eventTitle ?? featuredTeamSheet.title}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {featuredTeamSheet.mySelectedSlot != null
                  ? `You're named at #${featuredTeamSheet.mySelectedSlot}`
                  : featuredTeamSheet.eventDate
                    ? `${dayLabel(featuredTeamSheet.eventDate)} · ${featuredTeamSheet.format}-a-side lineup`
                    : `${featuredTeamSheet.format}-a-side lineup`}
              </div>
            </div>
          </div>
          <ChevronRight size={17} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </Link>
      )}

      {welcomeCard && (
        <DayOneWelcomeCard
          storageKey={`adonis_welcome_seen:${tenantId}:${clientId}`}
          businessName={businessContact().name}
          firstName={client.firstName ?? ""}
          justActivated={justActivated}
          readyItems={welcomeCard.readyItems}
          primaryAction={welcomeCard.primaryAction}
          secondaryAction={welcomeCard.secondaryAction}
        />
      )}

      {usual.slots.length > 0 && (
        <UsualWeekCard
          slots={usual.slots}
          creditsLeft={usual.creditsLeft}
          hasLastWeekMatch={usual.hasLastWeekMatch}
          todayIso={todayDate}
        />
      )}

      {hero && (
        <HomeHero
          hero={hero}
          unit={unit}
          openDetail={t.open ? `${t.open.done} of ${t.open.total} sets done` : undefined}
          blockLine={diy?.assignedBy ? "Block finished. Your coach will set what comes next." : "Program done. Enter your new max to run it again."}
        />
      )}

      <HomeTiles tiles={tiles} />

      {recapTeaser && (
        <Link
          href={`/app/recap?month=${encodeURIComponent(recapTeaser.monthKey)}`}
          className="pk-recap-teaser"
        >
          <span className="pk-recap-teaser-icon" aria-hidden>
            <Sparkles size={16} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--accent-ink)", fontFamily: "var(--font-mono), monospace" }}>
              {recapTeaser.shortMonth} RECAP
            </div>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: "var(--text-primary)", marginTop: 1 }}>
              {recapTeaser.headline}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Tap to view &amp; share your monthly story card
            </div>
          </div>
          <ChevronRight size={17} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </Link>
      )}

      {readiness && (
        <ReadinessRingCard
          snapshot={readiness}
          deviceLabel={deviceLabel}
          href="/app/progress#biometrics"
        />
      )}

      {actionCues.length > 0 && <BiometricActionsCard cues={actionCues} />}

      <HomeButtons buttons={buttons} />

      <HomeStrength trend={trend} />

      {d.weekBooked > 0 && <QuietRow label="Classes this week" value={`${d.weekAttended} of ${d.weekBooked} attended`} />}
    </div>
  );
}
