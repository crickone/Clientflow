import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { Calendar, ChevronRight, Clock, MapPin, Shield, Sparkles } from "lucide-react";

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
import { getClientAppHeroCovers } from "@/lib/clientapp/heroCover";
import { loadClinicHomeData } from "@/lib/clientapp/clinicHome";
import { bodyScansEnabled } from "@/lib/inbody/scans";
import { businessContact } from "@/lib/agreements";
import { isModuleOn } from "@/lib/features";
import { hasTimetable } from "@/lib/scheduling/mode";
import { getFeatureFlagsForTenant, getSchedulingModeForTenant, getVenueTypeForTenant } from "@/lib/settings";
import { assignedNutritionPlans, assignedWorkoutPrograms, clientDashboard, memberBookingStanding } from "@/lib/clientApp";
import { memberHabits } from "@/lib/habits";

import { requireClientPage } from "@/lib/clientAuth";
import { ClinicHomeExperience, type ClinicQuickLink } from "@/components/clientapp/home/ClinicHomeExperience";
import { HomeExperience } from "@/components/clientapp/home/HomeExperience";
import { HomeStrength } from "@/components/clientapp/home/HomeStrength";
import { ReadinessRingCard } from "@/components/clientapp/ReadinessRingCard";
import { clockLabel, dublinHour, greeting, heroChips, pickHero, roundTotal, strengthTrend } from "@/components/clientapp/home/homeModel";
import { buildSmartPills, type VenueMode } from "@/components/clientapp/home/smartPillsModel";
import type { ThisWeekScheduleProps } from "@/components/clientapp/ThisWeekSheet";
import { connectionsFor, recentDays } from "@/lib/wearables/store";
import { PROVIDER_NAME } from "@/lib/wearables/model";
import { buildReadinessSnapshot } from "@/lib/wearables/readiness";
import { memberSeesPrograms } from "@/lib/programs/access";
import { enrolmentCounts, liveEnrolment, planFor, programWeek } from "@/lib/programs/enrolments";
import { sessionCount, weekLabel } from "@/lib/programs/planner";
import { kgToUnit } from "@/lib/programs/units";
import { dayLabel } from "@/components/clientapp/ui";
import { todayIso } from "@/lib/timetable";
import { trainingOverview } from "@/lib/trainingOverview";
import { dateKey } from "@/lib/trainingProgress";
import { openSession } from "@/lib/workoutLog";

export const dynamic = "force-dynamic";

/** Home: Smart Functional Strip, open Mon to Sun week strip, full-bleed Hero Card with 1-tap Skip, and focused secondary highlights. */
export default async function ClientHome(props: {
  searchParams?: Promise<{ welcome?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const { clientId, client, tenantId } = requireClientPage();
  const programsVisible = memberSeesPrograms({ tenantId, client, clientId });
  const d = clientDashboard(clientId);
  const standing = memberBookingStanding(clientId);
  const t = trainingOverview(clientId);
  const today = dateKey(Date.now());
  const checkin = memberCheckin(clientId);
  const habits = memberHabits(clientId);
  const covers = getClientAppHeroCovers(tenantId);

  const cFlags = getFeatureFlagsForTenant(tenantId);
  const schedulingMode = getSchedulingModeForTenant(tenantId);
  const venueType = getVenueTypeForTenant(tenantId);
  const isClinic = venueType === "clinic" && schedulingMode === "appointments";
  const isHybrid = !isClinic && schedulingMode === "hybrid" && isModuleOn(cFlags, "calendar");
  const showClasses = isModuleOn(cFlags, "timetable") && hasTimetable(schedulingMode);
  const showFixtures = isModuleOn(cFlags, "gaa");
  const showWorkouts = !isClinic && isModuleOn(cFlags, "workout");
  const hasProgressTab = !showFixtures && !showClasses;

  // Dedicated Health & Wellness Clinic Home: Credits, Open/Unused Packages, Next Visit, and Therapy Equipment Cards
  if (isClinic) {
    const clinicData = loadClinicHomeData(tenantId, clientId);
    const now = Date.now();
    const todayDate = todayIso();
    const devices = connectionsFor(tenantId, clientId);
    const readiness = devices.length > 0 ? buildReadinessSnapshot(recentDays(tenantId, clientId, 7)) : null;
    const deviceLabel = devices.length === 1 ? PROVIDER_NAME[devices[0].provider] : devices.length > 1 ? "Wearables" : undefined;
    const activePkgsForCues = clinicData.credits.packages
      .filter((p) => !p.unlimited && p.remaining > 0)
      .map((p, idx) => ({
        id: idx + 1,
        name: p.name,
        remainingSessions: p.remaining,
        totalSessions: p.total,
        expiryDate: p.expiryDate ?? "",
      }));
    const actionCues = buildBiometricRecommendations({
      readiness,
      packages: activePkgsForCues,
      hasBookedToday: Boolean(clinicData.nextAppointment && clinicData.nextAppointment.date === todayDate),
      todayIso: todayDate,
      schedulingMode,
    });
    const recapTeaser = monthlyRecapTeaser(clientId, now);
    const scansOn = bodyScansEnabled(tenantId);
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
      <div style={{ display: "grid", gap: 14 }}>
        <ClinicHomeExperience
          greetingText={greeting(dublinHour(now), client.firstName)}
          dateLine={dateLine}
          quickLinks={quickLinks}
          clinic={clinicData}
        />

        {recapTeaser && (
          <Link
            href={`/app/recap?month=${encodeURIComponent(recapTeaser.monthKey)}`}
            className="pk-recap-teaser la-press"
          >
            <span className="pk-recap-teaser-icon" aria-hidden>
              <Sparkles size={16} strokeWidth={1.7} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="la-mono" style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: "var(--accent-ink)" }}>
                {recapTeaser.shortMonth} RECAP
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginTop: 1 }}>
                {recapTeaser.headline}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Tap to view and share your monthly summary
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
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
      </div>
    );
  }

  // A running DIY program leads; otherwise the coach's plan does (the same rule as Workouts).
  const view = programsVisible && showWorkouts ? liveEnrolment(clientId) : null;
  const diy = view && view.status === "active" ? view : null;
  const weekDays = showWorkouts ? (diy ? programWeek(diy) : t.plan?.days ?? null) : null;
  const planned = weekDays ? weekDays.filter((x) => x.status !== "rest").length : 0;
  const done = weekDays ? weekDays.filter((x) => x.status === "done").length : 0;
  const open = diy ? openSession(clientId) : null;
  const openIsProgram = !!diy && !!open && open.enrolmentId === diy.id;
  const next = d.nextClass;

  const unit = diy?.unit ?? "kg";
  const plan = diy ? planFor(diy) : null;
  const now = Date.now();
  const hero = showWorkouts
    ? pickHero({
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
              roundTotal: roundTotal({
                sessions: sessionCount(diy.template),
                lengthWeeks: diy.template.lengthWeeks,
                weeks: diy.template.weeks.length,
              }),
            }
          : null,
        next: !diy && t.next ? { programId: t.next.programId, dayPosition: t.next.dayPosition, dayName: t.next.dayName } : null,
        programsVisible,
        paused: view?.status === "paused",
      })
    : null;

  const nextWhen = next
    ? `${next.date === todayIso() ? "Today" : dayLabel(next.date, { weekday: "short" })} ${clockLabel(next.startTime)}`
    : null;
  const todayDate = todayIso();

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
  const featuredTeamSheet = gaaPublishedSheets.find((s) => s.eventId !== nextFixture?.id) ?? null;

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

  const hybridRecovery = isHybrid ? loadClinicHomeData(tenantId, clientId) : null;

  const actionCues = buildBiometricRecommendations({
    readiness,
    packages: activePkgs,
    hasBookedToday: Boolean(
      (next && next.date === todayDate) ||
        (hybridRecovery?.nextAppointment && hybridRecovery.nextAppointment.date === todayDate),
    ),
    todayIso: todayDate,
    schedulingMode,
  });

  // Magic Moment #1: Day 1 Welcome Card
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

  // Magic Moment #3: One-tap "Same as last week" rebooking (timetable tenants only)
  const usual = showClasses ? usualWeekSuggestions(clientId, now) : { slots: [], creditsLeft: null, hasLastWeekMatch: false };

  // Magic Moment #5: Monthly "Wrapped" recap teaser
  const recapTeaser = monthlyRecapTeaser(clientId, now);

  // Build "This Week" interactive sheet payload for DIY program OR coach plan
  const coachProgramMeta = !diy && t.next ? t.programs.find((p) => p.id === t.next!.programId) ?? null : null;
  const canSkipCoachPlan = Boolean(coachProgramMeta && coachProgramMeta.dayNames.length > 1);
  const weekSchedule: ThisWeekScheduleProps | null =
    showWorkouts && weekDays && weekDays.length > 0
      ? diy
        ? {
            programTitle: diy.template.name,
            days: weekDays,
            todayKey: today,
            scheduleKind: "program",
            weekdays: diy.weekdays,
            skipTarget: plan && !openIsProgram ? { kind: "program" } : null,
            coachPlan: null,
          }
        : t.plan && t.next
          ? {
              programTitle: t.plan.programTitle,
              days: weekDays,
              todayKey: today,
              scheduleKind: "coach",
              weekdays: t.plan.weekdays,
              skipTarget: canSkipCoachPlan
                ? { kind: "coach", programId: t.next.programId, dayPosition: t.next.dayPosition }
                : null,
              coachPlan: coachProgramMeta
                ? {
                    programId: t.next.programId,
                    currentDayPosition: t.next.dayPosition,
                    allDayNames: coachProgramMeta.dayNames,
                  }
                : null,
            }
          : null
      : null;

  const venueMode: VenueMode = showFixtures ? "gaa" : !showWorkouts ? "clinic" : "gym";
  const clinicCredits =
    standing.creditsLeft !== null
      ? standing.creditsLeft
      : activePkgs.length > 0
        ? activePkgs.reduce((sum, p) => sum + p.remainingSessions, 0)
        : null;

  const smartPills = buildSmartPills({
    venueMode,
    hasWeekSchedule: weekSchedule !== null,
    hasProgressTab,
    habits: habits ? { done: habits.tickedToday.size, total: habits.habits.length } : null,
    checkin: checkin ? { due: checkin.due, daysLate: checkin.daysLate } : null,
    creditsLeft: clinicCredits,
    canFreestyle: showWorkouts && !t.open && !openIsProgram,
    usualRebookCount: usual.slots.length,
    gaaTeamSheetsCount: gaaPublishedSheets.length,
  });

  const programName = diy ? diy.template.name : t.next ? t.next.programTitle : null;
  const dateLine = new Date(now).toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Dublin",
  });

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <HomeExperience
        pills={smartPills}
        weekDays={weekDays}
        todayKey={today}
        hero={hero}
        unit={unit}
        openDetail={t.open ? `${t.open.done} of ${t.open.total} sets done` : undefined}
        blockLine={
          diy?.assignedBy
            ? "Block finished. Your coach will set what comes next."
            : "Program done. Enter your new max to run it again."
        }
        coverPhoto={covers.homeHero}
        programName={programName}
        weekSchedule={weekSchedule}
        weekDone={done}
        weekPlanned={planned}
        streak={t.streak}
        canSkipCoachPlan={canSkipCoachPlan}
      />

      {/* Clinic hero when workouts module is off (e.g. Optimal Health recovery clinic) */}
      {!showWorkouts && (
        <section className="la-hero la-hero--compact" aria-label="Your clinic overview">
          {covers.homeHero && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={covers.homeHero} alt="" className="la-hero-photo" />
          )}
          <div className="la-hero-scrim" aria-hidden />
          <div className="la-hero-top">
            <span className="la-hero-badge">{dateLine}</span>
            {clinicCredits !== null && (
              <span className="la-hero-badge la-hero-badge--accent">
                {clinicCredits} {clinicCredits === 1 ? "credit" : "credits"}
              </span>
            )}
          </div>
          <div className="la-hero-bottom">
            <div>
              <h1 className="la-hero-title">{greeting(dublinHour(now), client.firstName)}</h1>
              <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.45, color: "rgba(255, 255, 255, 0.74)" }}>
                {standing.creditSummary ?? "Manage your sessions, receipts, and recovery progress."}
              </p>
            </div>
            <div className="la-hero-actions">
              <Link
                href={showClasses ? "/app/timetable" : "/app/membership"}
                className="btn btn--primary la-hero-cta la-press"
                style={{ textDecoration: "none", justifyContent: "center" }}
              >
                {showClasses ? "Book a session" : "View plan & credits"}
              </Link>
              <Link
                href="/app/concierge"
                className="la-hero-swap-btn la-press"
                style={{ textDecoration: "none" }}
              >
                Ask
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Compact upcoming class strip (keeps next booked class 1 glance away without crowding Home) */}
      {showClasses && next && nextWhen && (
        <Link href="/app/timetable" className="la-goal-strip la-press">
          <span
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: "var(--accent-soft)",
              border: "1px solid var(--accent-ring)",
              color: "var(--accent-ink)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Calendar size={16} strokeWidth={1.7} />
          </span>
          <div className="la-goal-copy">
            <div className="la-goal-title">{next.name}</div>
            <div className="la-goal-sub">
              Booked · {nextWhen}
              {d.weekBooked > 1 ? ` · ${d.weekBooked} classes this week` : ""}
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </Link>
      )}

      {/* Hybrid Recovery Suite strip: surfaces next 1:1 recovery visit or open recovery credits 1 tap from Gym Home */}
      {hybridRecovery && (hybridRecovery.therapies.length > 0 || hybridRecovery.massageBundle || hybridRecovery.nextAppointment) && (
        <Link href="/app/recovery" className="la-goal-strip la-press">
          <span
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: "var(--accent-soft)",
              border: "1px solid var(--accent-ring)",
              color: "var(--accent-ink)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Sparkles size={16} strokeWidth={1.7} />
          </span>
          <div className="la-goal-copy">
            <div className="la-goal-title">
              {hybridRecovery.nextAppointment
                ? hybridRecovery.nextAppointment.therapyNames.length > 0
                  ? hybridRecovery.nextAppointment.therapyNames.join(" + ")
                  : "Recovery session"
                : "Recovery Suite"}
            </div>
            <div className="la-goal-sub">
              {hybridRecovery.nextAppointment
                ? `${dayLabel(hybridRecovery.nextAppointment.date, { weekday: "short", day: "numeric", month: "short" })} · ${hybridRecovery.nextAppointment.startTime}${
                    hybridRecovery.credits.totalCreditsLeft > 0
                      ? ` · ${hybridRecovery.credits.totalCreditsLeft} credits left`
                      : ""
                  }`
                : hybridRecovery.credits.totalCreditsLeft > 0
                  ? `${hybridRecovery.credits.totalCreditsLeft} recovery ${hybridRecovery.credits.totalCreditsLeft === 1 ? "credit" : "credits"} ready · Tap to book`
                  : `${hybridRecovery.therapies.length + (hybridRecovery.massageBundle ? 1 : 0)} recovery rooms & therapies · Book live`}
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </Link>
      )}

      {nextFixture && (
        <div
          style={{
            padding: 15,
            borderRadius: "var(--radius-lg)",
            border: "1px solid var(--hairline)",
            background: "var(--surface-1)",
            display: "flex",
            flexDirection: "column",
            gap: 11,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span className="la-mono" style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--accent-ink)" }}>
              {nextFixture.date >= todayDate
                ? nextFixture.kind === "match"
                  ? "Next match"
                  : "Next pitch training"
                : "Recent fixture"}{" "}
              · {nextFixture.squadName}
            </span>
            <Link
              href="/app/fixtures"
              style={{ fontSize: 12, color: "var(--text-secondary)", textDecoration: "none" }}
            >
              All fixtures
            </Link>
          </div>
          <Link
            href={`/app/fixtures/${nextFixture.id}`}
            className="la-display"
            style={{
              fontSize: 20,
              color: "var(--text-primary)",
              textDecoration: "none",
            }}
          >
            {nextFixture.title}
          </Link>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Clock size={13} strokeWidth={1.7} style={{ color: "var(--text-tertiary)" }} />
              {dayLabel(nextFixture.date)} · {nextFixture.startTime}
              {nextFixture.meetTime ? ` (Meet ${nextFixture.meetTime})` : ""}
            </span>
            {nextFixture.venueName && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <MapPin size={13} strokeWidth={1.7} style={{ color: "var(--text-tertiary)" }} />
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
              <Shield size={14} strokeWidth={1.75} />
              {nextFixture.mySelectedSlot != null
                ? `View team sheet · You're #${nextFixture.mySelectedSlot}`
                : `View 1 to ${nextFixture.publishedTeamSheetFormat ?? 15} team sheet`}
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
          className="la-goal-strip la-press"
        >
          <span
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              background: "var(--accent-soft)",
              border: "1px solid var(--accent-ring)",
              color: "var(--accent-ink)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Shield size={16} strokeWidth={1.7} />
          </span>
          <div className="la-goal-copy">
            <div className="la-mono" style={{ fontSize: 10.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--accent-ink)" }}>
              Team sheet · {featuredTeamSheet.squadName}
            </div>
            <div className="la-goal-title" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {featuredTeamSheet.eventTitle ?? featuredTeamSheet.title}
            </div>
            <div className="la-goal-sub">
              {featuredTeamSheet.mySelectedSlot != null
                ? `Named at #${featuredTeamSheet.mySelectedSlot}`
                : featuredTeamSheet.eventDate
                  ? `${dayLabel(featuredTeamSheet.eventDate)} · ${featuredTeamSheet.format}-a-side lineup`
                  : `${featuredTeamSheet.format}-a-side lineup`}
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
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
        <div id="usual-week">
          <UsualWeekCard
            slots={usual.slots}
            creditsLeft={usual.creditsLeft}
            hasLastWeekMatch={usual.hasLastWeekMatch}
            todayIso={todayDate}
          />
        </div>
      )}

      {recapTeaser && (
        <Link
          href={`/app/recap?month=${encodeURIComponent(recapTeaser.monthKey)}`}
          className="pk-recap-teaser la-press"
        >
          <span className="pk-recap-teaser-icon" aria-hidden>
            <Sparkles size={16} strokeWidth={1.7} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="la-mono" style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: "var(--accent-ink)" }}>
              {recapTeaser.shortMonth} RECAP
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginTop: 1 }}>
              {recapTeaser.headline}
            </div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Tap to view and share your monthly summary
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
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

      <HomeStrength trend={trend} />
    </div>
  );
}
