import Link from "next/link";
import { bookedByPackage } from "@/lib/packageBalance";
import { sessionsLeft } from "@/lib/packageBalanceModel";
import { TrainingModeSwitch } from "@/components/clients/TrainingModeSwitch";
import { programsOn } from "@/lib/programs/access";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarPlus, Pencil, Star } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { DeleteClientButton } from "@/components/clients/DeleteClientButton";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/Tabs";
import {
  getClient,
  getClientStats,
  getTherapyMap,
  listClientAppointments,
  listClientMemberships,
  listClientPackages,
  listClientSessions,
} from "@/lib/queries";
import { getCurrentTenantDb } from "@/lib/db/tenant";
import { clientPaymentHistory } from "@/lib/receipts/store";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { STATE_LABEL as RECEIPT_STATE_LABEL } from "@/lib/receipts/model";
import { ClientPayments, type PaymentRowView } from "@/components/clients/ClientPayments";
import {
  formatDate,
  formatEur,
  formatTime,
  initialsOf,
} from "@/lib/utils";
import { getFeatureFlags, getSchedulingMode, getVenueType } from "@/lib/settings";
import { hasAppointments } from "@/lib/scheduling/mode";
import { isModuleOn } from "@/lib/features";
import { getVocab } from "@/lib/vocabulary";
import { listClientGaaEvents, listClientSquads } from "@/lib/gaa/store";
import { GAA_RSVP_LABEL } from "@/lib/gaa/model";
import { conversationThread } from "@/lib/conversation";
import { ClientConversation } from "@/components/messaging/ClientConversation";
import { CustomFieldsCard } from "@/components/people/CustomFieldsCard";
import { getClientCustomFieldsWithLeads, listCustomFields } from "@/lib/customFields/store";
import { getClientLogin } from "@/lib/clientapp/identity";
import { clientAppBaseUrl } from "@/lib/clientAppHost";
import { getBusinessProfile } from "@/lib/businessProfile";
import { ClientAppAccess } from "@/components/clients/ClientAppAccess";
import { ClientEmailPanel } from "@/components/clients/ClientEmailPanel";
import { listClientEmails } from "@/lib/clientEmail";
import { isEmailConfigured } from "@/lib/email";
import { getCurrentMembership } from "@/lib/auth";
import {
  assignedNutritionPlans as assignedNutrition,
  assignedWorkoutPrograms as assignedWorkouts,
  availableNutritionPlans as availableNutrition,
  availableWorkoutPrograms as availableWorkouts,
  clientMembership,
} from "@/lib/clientApp";
import { clientAgreementView, clientForms } from "@/lib/agreements";
import { ClientForms } from "@/components/clients/ClientForms";
import { clientHabitView } from "@/lib/habits";
import { coachCycleView } from "@/lib/cycle";
import { ClientCycle } from "@/components/clients/ClientCycle";
import { HabitGrid } from "@/components/clientapp/HabitGrid";
import { dateKey } from "@/lib/trainingProgress";
import { connectionsFor, recentDays } from "@/lib/wearables/store";
import { PROVIDER_NAME, sleepLabel } from "@/lib/wearables/model";
import { WearableSummary } from "@/components/clientapp/WearableSummary";
import { pendingRequest } from "@/lib/cancellations";
import { listCheckins } from "@/lib/checkins";
import { consentsFor } from "@/lib/marketingConsent";
import { CONSENT_CHANNELS, CONSENT_LABEL, photoNames } from "@/lib/memberChoicesModel";
import { CancelNoticeCard } from "@/components/clients/CancelNoticeCard";
import { PersonLinksCard } from "@/components/people/PersonLinksCard";
import { GhlImportCard } from "@/components/people/GhlImportCard";
import { getImportedPerson } from "@/lib/ghlImport/store";
import { mapEnabled } from "@/lib/adonisMap/access";
import { personLinksForClient } from "@/lib/adonisMap/decisions";
import { bodyScansEnabled, getScanProfile, listClientScans } from "@/lib/inbody/scans";
import { goalTarget } from "@/lib/goals";
import { ACTIVITY_BY_KEY, GOAL_BY_KEY } from "@/lib/goalsModel";
import { liftRecords, listSessions, openSession } from "@/lib/workoutLog";
import { getProgram } from "@/lib/workout";
import { dayLabel } from "@/lib/workoutModel";
import { ClientProgramPanel } from "@/components/clients/ClientProgramPanel";
import { programPanelData } from "@/lib/programs/staffView";
import { ClientWorkoutLog } from "@/components/clients/ClientWorkoutLog";
import { trainingOverview } from "@/lib/trainingOverview";
import { ClientBodyScans } from "@/components/clients/ClientBodyScans";
import { ClientBodyLogsCard } from "@/components/clients/ClientBodyLogsCard";
import { ProgressPhotoCompare, type CheckinPhotoEntry } from "@/components/clients/ProgressPhotoCompare";
import { listBodyLogs } from "@/lib/bodyLogs";
import { ClientJourney } from "@/components/clients/ClientJourney";
import { getClientJourney } from "@/lib/clientJourney";
import { classBookingsFor } from "@/lib/clientVisits";
import { listClientGymPackages } from "@/lib/sessionPackages";
import { listMemberships } from "@/lib/memberships";
import { todayIso } from "@/lib/timetable";
import { ClientAssignMembership } from "@/components/clients/ClientAssignMembership";
import { ClientOnboardingStrip } from "@/components/clients/ClientOnboardingStrip";
import { dailyTarget, mealCount, mealsBetween, targetSource } from "@/lib/meals";
import { weekOf } from "@/lib/mealsModel";
import { parseMedia } from "@/lib/inbox/mediaModel";
import { ClientNutrition } from "@/components/clients/ClientNutrition";

export const dynamic = "force-dynamic";

export default async function ClientProfile(
  props: {
    params: Promise<{ id: string }>;
    searchParams?: Promise<{ tab?: string; week?: string; new?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const venueType = getVenueType();
  const vocab = getVocab(venueType);
  const schedulingMode = getSchedulingMode();
  const id = Number(params.id);
  const client = await getClient(id);
  if (!client) notFound();
  const journey = getClientJourney(client.id);
  const imported = getImportedPerson({ clientId: client.id });
  const [stats, appointments, sessions, packages, therapyMap] =
    await Promise.all([
      getClientStats(id),
      listClientAppointments(id),
      listClientSessions(id),
      listClientPackages(id),
      getTherapyMap(),
    ]);
  // Every payment, online order and voucher sale, each with its receipt (lib/receipts).
  const tenantLocale = getTenantLocale();
  const paymentRows: PaymentRowView[] = clientPaymentHistory(getCurrentTenantDb(), id).map((r) => ({
    key: r.key,
    date: tenantLocale.formatShortDay(r.atMs),
    year: tenantLocale.localYear(r.atMs),
    what: r.what,
    method: r.method,
    amount: tenantLocale.formatCentsExact(r.amountCents),
    refunded: r.refundedCents > 0 ? tenantLocale.formatCentsExact(r.refundedCents) : null,
    state: r.state,
    stateLabel: RECEIPT_STATE_LABEL[r.state],
    receipt: r.receipt,
    noReceipt: r.noReceipt,
    issuable: r.issuable,
  }));
  // Sessions booked on each package but not done yet: held, so "left" is what can still be booked.
  const bookedOn = bookedByPackage(packages.map((p) => p.id));
  // Gym side: class bookings, memberships and class packages.
  const classBookings = classBookingsFor(id);
  const classesAttended = classBookings.filter((b) => b.status === "attended");
  const memberships = [...listClientMemberships(id)].sort((a, b) => {
    const rank = (s: string) => (s === "active" ? 0 : s === "ending" ? 1 : s === "frozen" ? 2 : 3);
    return rank(a.status) - rank(b.status) || b.startDate.localeCompare(a.startDate) || b.id - a.id;
  });
  const assignablePlans = listMemberships().map((p) => ({
    id: p.id,
    name: p.name,
    priceCents: p.priceCents,
    billingCount: p.billingCount,
    billingInterval: p.billingInterval,
  }));
  const gymPackages = listClientGymPackages(id);
  const bookingRows = [
    ...appointments.map((a) => ({ key: `a${a.id}`, date: a.date, time: a.startTime, appt: a, klass: null })),
    ...classBookings.map((b) => ({ key: `c${b.id}`, date: b.date, time: b.startTime, appt: null, klass: b })),
  ].sort((x, y) => y.date.localeCompare(x.date) || y.time.localeCompare(x.time));
  const sessionRows = [
    ...sessions.map((s) => ({ key: `s${s.id}`, date: s.date, session: s, klass: null })),
    ...classesAttended.map((b) => ({ key: `c${b.id}`, date: b.date, session: null, klass: b })),
  ].sort((x, y) => y.date.localeCompare(x.date));
  const planCount = packages.length + gymPackages.length + memberships.length;
  // The client owns the chat of every lead linked to it: their rows show here too, each message once.
  const messages = conversationThread({ type: "client", id }).map(({ pageId, real: _real, ...m }) => ({ ...m, id: pageId }));
  const clientEmailHistory = listClientEmails(id);
  const emailReady = isEmailConfigured();
  const clientLogin = getClientLogin(id);
  const assignedNut = assignedNutrition(id);
  const availNut = availableNutrition();
  const assignedWkWithDays = assignedWorkouts(id).map((w) => {
    const prog = w.type === "detailed" ? getProgram(w.id) : null;
    const days = prog?.days ?? [];
    return {
      ...w,
      days,
      dayOptions: days.length > 1 ? days.map((_, idx) => ({ position: idx, label: dayLabel(days, idx) })) : undefined,
    };
  });
  const assignedWk = assignedWkWithDays.map(({ days: _days, ...rest }) => rest);
  const availWk = availableWorkouts();
  const membership = getCurrentMembership();
  const businessName = getBusinessProfile().businessName;
  const appLoginUrl = membership ? `${clientAppBaseUrl(membership.tenant.id)}/app/login` : "/app/login";
  const flags = getFeatureFlags();
  const clientAppOn = isModuleOn(flags, "client_app");
  const nutritionOn = isModuleOn(flags, "nutrition");
  const workoutOn = isModuleOn(flags, "workout");
  const gaaOn = venueType === "gaa_club" && isModuleOn(flags, "gaa");
  const playerSquads = gaaOn ? listClientSquads(id) : [];
  const playerGaaEvents = gaaOn
    ? listClientGaaEvents(id, { limit: 40, includeClubFallback: false })
    : [];
  const programsEnabled = membership ? programsOn(membership.tenant.id) : false;
  const personLinks = membership && mapEnabled(membership.tenant.id) ? personLinksForClient(membership.tenant.id, id) : null;
  const activeMembership = clientMembership(id);
  const agreements = clientAgreementView(id);
  const memberForms = clientForms(id);
  const customFieldValues = getClientCustomFieldsWithLeads(id);
  const allCustomFields = listCustomFields();
  const habitView = clientHabitView(id);
  const cycleView = coachCycleView(id);
  const tenantIdForDevices = membership?.tenant.id ?? 0;
  const devices = connectionsFor(tenantIdForDevices, id);
  const deviceDays = devices.length ? recentDays(tenantIdForDevices, id, 14) : [];
  const agreedAll = agreements.docs.every((d) => d.current);
  const cancelNotice = pendingRequest(id);
  const consents = consentsFor(id, client.email);
  const checkins = listCheckins(id);
  const dayOf = (ms: number) => new Date(ms).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });
  const checkinPhotoEntries: CheckinPhotoEntry[] = checkins
    .map((c) => {
      const photos = c.answers
        .filter((a) => a.fieldType === "photo")
        .flatMap((a) =>
          photoNames(a.value).map((n) => ({
            name: n,
            label: a.label,
            url: `/api/checkins/photo?client=${id}&name=${encodeURIComponent(n)}`,
          })),
        );
      return { checkinId: c.id, dateLabel: dayOf(c.at), formTitle: c.formTitle, photos };
    })
    .filter((e) => e.photos.length > 0);
  const bodyLogs = listBodyLogs(id);
  const showScans = membership ? bodyScansEnabled(membership.tenant.id) : false;
  const showBodyTab = showScans || bodyLogs.length > 0;
  const scans = showScans ? listClientScans(id) : [];
  const scanProfile = showScans ? getScanProfile(id) : null;
  const clientGoal = goalTarget(id);
  const allWorkoutSessions = listSessions(id, 1000);
  const workoutSessions = allWorkoutSessions.slice(0, 60);
  const openWorkout = openSession(id);
  const programPanel = programsEnabled ? programPanelData(id) : null;
  const hasProgram = programPanel !== null;
  const showWorkoutLog = assignedWk.length > 0 || workoutSessions.length > 0 || openWorkout !== null || hasProgram || programsEnabled;
  const lifts = showWorkoutLog ? liftRecords(id) : [];
  const training = showWorkoutLog
    ? trainingOverview(id, Date.now(), {
        assignedPrograms: assignedWkWithDays,
        sessions: allWorkoutSessions,
        open: openWorkout,
      })
    : null;
  const mealsLogged = mealCount(id);
  const showNutrition = mealsLogged > 0 || assignedNut.length > 0 || clientGoal !== null;
  const todayKey = dateKey(Date.now());
  const nutWeek = weekOf(searchParams?.week && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.week) && searchParams.week <= todayKey ? searchParams.week : todayKey);
  const nutMeals = showNutrition ? mealsBetween(id, nutWeek[0], nutWeek[6]) : [];
  const nutTarget = showNutrition ? dailyTarget(id) : null;
  const nutSource = showNutrition ? targetSource(id) : null;

  const lastSeen = stats.lastVisit ? formatDate(stats.lastVisit) : null;
  const appState = !clientLogin
    ? "No app login"
    : !clientLogin.isActive
      ? "App disabled"
      : clientLogin.lastLoginAt
        ? `In the app ${relativeDay(clientLogin.lastLoginAt)}`
        : clientLogin.mustChangePassword
          ? "App invite sent"
          : "Never opened the app";
  const appTone = clientLogin?.isActive && clientLogin.lastLoginAt ? "green" : clientLogin?.isActive && clientLogin.mustChangePassword ? "amber" : "neutral";
  const activeMembershipTone = !activeMembership
    ? "neutral"
    : activeMembership.status === "active"
      ? "green"
      : "amber";
  const activeMembershipLabel = !activeMembership
    ? "No membership"
    : activeMembership.status === "frozen"
      ? `${activeMembership.name} (Frozen)`
      : activeMembership.status === "ending"
        ? `${activeMembership.name} (Ending)`
        : activeMembership.name;
  const cleanLast = client.lastName && !/^[-—–]+$/.test(client.lastName.trim()) ? client.lastName.trim() : "";
  const fullName = `${client.firstName ?? ""} ${cleanLast}`.trim() || "No name";
  const defaultTab = searchParams?.tab && TAB_KEYS.has(searchParams.tab) ? searchParams.tab : "journey";

  const justCreated = searchParams?.new === "1";
  const createdRecently =
    client.createdAt instanceof Date
      ? Date.now() - client.createdAt.getTime() < 48 * 60 * 60 * 1000
      : false;
  const showOnboardingStrip =
    justCreated ||
    (createdRecently && (!activeMembership || assignedWk.length === 0 || bookingRows.length === 0));

  return (
    <div className="app-page cp">
      <Link href="/clients" className="cp-back">
        <ArrowLeft size={14} /> {vocab.members}
      </Link>

      <header className="cp-head">
        <div className="cp-who">
          <span className="cp-avatar" aria-hidden>
            {initialsOf(client.firstName, cleanLast)}
          </span>
          <div className="cp-who-text">
            <h1 className="cp-name">
              {fullName}
            </h1>
            <p className="cp-origin">
              {vocab.member}
              {stats.firstVisit ? ` since ${formatDate(stats.firstVisit)}` : ""}
              {lastSeen ? ` · last in ${lastSeen}` : " · not in yet"}
            </p>
            <div className="cp-chips">
              <Badge tone={activeMembershipTone}>{activeMembershipLabel}</Badge>
              <Badge tone={appTone}>{appState}</Badge>
              {clientGoal && <Badge tone="neutral">Goal: {GOAL_BY_KEY[clientGoal.goal.goal].label}</Badge>}
              {agreements.on && <Badge tone={agreedAll ? "green" : "neutral"}>{agreedAll ? "Agreed to terms" : "Terms not agreed"}</Badge>}
              {cancelNotice && <Badge tone="amber">Asked to cancel</Badge>}
              {programsEnabled && <TrainingModeSwitch clientId={id} mode={client.trainingMode} />}
            </div>
          </div>
        </div>
        <div className="cp-actions">
          {gaaOn ? (
            <Link href="/fixtures">
              <Button variant="outline">
                <CalendarPlus size={14} />
                Fixtures & training
              </Button>
            </Link>
          ) : schedulingMode === "hybrid" ? (
            <>
              <Link href={`/appointments/new?client=${id}`}>
                <Button>
                  <CalendarPlus size={14} />
                  Book 1:1
                </Button>
              </Link>
              <Link href="/timetable">
                <Button variant="outline">
                  <CalendarPlus size={14} />
                  Timetable
                </Button>
              </Link>
            </>
          ) : hasAppointments(schedulingMode) ? (
            <Link href={`/appointments/new?client=${id}`}>
              <Button>
                <CalendarPlus size={14} />
                Book
              </Button>
            </Link>
          ) : (
            <Link href="/timetable">
              <Button variant="outline">
                <CalendarPlus size={14} />
                Timetable
              </Button>
            </Link>
          )}
          <Link href={`/clients/${id}/edit`}>
            <Button variant="outline">
              <Pencil size={14} />
              Edit
            </Button>
          </Link>
          <DeleteClientButton
            clientId={id}
            clientName={fullName}
            appointmentCount={appointments.length}
            packageCount={planCount}
          />
        </div>
      </header>

      {showOnboardingStrip && (
        <ClientOnboardingStrip
          clientId={id}
          clientName={`${client.firstName} ${client.lastName}`.trim()}
          clientEmail={client.email}
          justCreated={justCreated}
          today={todayIso()}
          clientAppOn={clientAppOn}
          hasAppLogin={Boolean(clientLogin?.isActive)}
          appLoginStatusLabel={
            clientLogin?.lastLoginAt
              ? "App active"
              : clientLogin?.mustChangePassword
                ? "App invite sent"
                : "App login ready"
          }
          hasMembership={Boolean(activeMembership)}
          membershipLabel={activeMembership ? activeMembershipLabel : null}
          plans={assignablePlans}
          workoutOn={workoutOn}
          hasProgram={assignedWk.length > 0 || Boolean(programPanel?.live)}
          programLabel={assignedWk[0]?.title ?? programPanel?.live?.name ?? null}
          programs={availWk.map((w) => ({ id: w.id, title: w.title }))}
          hasBooking={gaaOn ? playerSquads.length > 0 : bookingRows.length > 0}
          bookHref={gaaOn ? "/squads" : schedulingMode === "appointments" ? `/appointments/new?client=${id}` : "/timetable"}
          bookLabel={gaaOn ? "Add to a squad" : schedulingMode === "appointments" ? "Book intro session" : "Book intro class"}
          bookDoneLabel={gaaOn ? (playerSquads[0] ? `Squad: ${playerSquads[0].name}` : "In squad") : "Session booked"}
        />
      )}

      <div className="cp-grid">
      <Tabs defaultValue={defaultTab} className="cp-main">
        <TabsList>
          <TabsTrigger value="journey">Journey</TabsTrigger>
          <TabsTrigger value="appointments">
            {vocab.bookings} <Count n={gaaOn ? playerGaaEvents.length : bookingRows.length} />
          </TabsTrigger>
          <TabsTrigger value="sessions">
            Sessions <Count n={sessionRows.length} />
          </TabsTrigger>
          <TabsTrigger value="packages">
            {vocab.plans} <Count n={planCount} />
          </TabsTrigger>
          <TabsTrigger value="payments">
            Payments <Count n={paymentRows.length} />
          </TabsTrigger>
          <TabsTrigger value="messages">
            Messages <Count n={messages.length} />
          </TabsTrigger>
          <TabsTrigger value="email">
            Email <Count n={clientEmailHistory.length} />
          </TabsTrigger>
          {(memberForms.length > 0 || agreements.on) && (
            <TabsTrigger value="forms">
              Forms <Count n={memberForms.length + (agreements.docs.some((d) => d.acceptedAt) ? 1 : 0)} />
            </TabsTrigger>
          )}
          {habitView && <TabsTrigger value="habits">Habits</TabsTrigger>}
          {cycleView && <TabsTrigger value="cycle">Cycle</TabsTrigger>}
          {devices.length > 0 && <TabsTrigger value="devices">Wearables</TabsTrigger>}
          {clientAppOn && <TabsTrigger value="app">Client app</TabsTrigger>}
          {checkins.length > 0 && (
            <TabsTrigger value="checkins">
              Check-ins <Count n={checkins.length} />
            </TabsTrigger>
          )}
          {showWorkoutLog && <TabsTrigger value="workouts">Workout log <Count n={workoutSessions.length} /></TabsTrigger>}
          {showNutrition && <TabsTrigger value="nutrition">Nutrition <Count n={mealsLogged} /></TabsTrigger>}
          {showBodyTab && (
            <TabsTrigger value="scans">
              {showScans ? "Body scans" : "Body"} <Count n={scans.length + bodyLogs.length} />
            </TabsTrigger>
          )}
        </TabsList>

        {showNutrition && (
          <TabsContent value="nutrition">
            {mealsLogged === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                {assignedNut.length > 0 && (
                  <Card style={{ padding: 16 }}>
                    <CardLabel>Assigned nutrition plan{assignedNut.length === 1 ? "" : "s"}</CardLabel>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
                      {assignedNut.map((p) => (
                        <Link
                          key={p.id}
                          href={`/nutrition/${p.id}`}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "8px 10px",
                            borderRadius: "var(--radius)",
                            border: "1px solid var(--hairline)",
                            background: "var(--surface-2)",
                            color: "var(--text-primary)",
                            fontSize: 13.5,
                            fontWeight: 500,
                            textDecoration: "none",
                          }}
                        >
                          <span>{p.title}</span>
                          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>Open plan →</span>
                        </Link>
                      ))}
                    </div>
                  </Card>
                )}
                <Empty message="No meals logged yet. Members log meals from the Nutrition tab in their app, by photo or by hand." />
              </div>
            ) : (
              <ClientNutrition
                clientId={id}
                week={nutWeek}
                today={todayKey}
                meals={nutMeals}
                target={nutTarget}
                targetFrom={nutSource?.kind === "goal" ? `their goal (${nutSource.label.toLowerCase()})` : nutSource?.kind === "plan" ? "their nutrition plan" : null}
                plans={assignedNut.map((p) => p.title)}
              />
            )}
          </TabsContent>
        )}

        {showWorkoutLog && training && (
          <TabsContent value="workouts">
            {programPanel && <ClientProgramPanel clientId={id} data={programPanel} />}
            {programsEnabled && !programPanel && (
              <section className="dp" aria-label="Programs">
                <div className="dp-eyebrow">Programs</div>
                <p className="dp-sub">No program yet.</p>
                <div className="dp-forms">
                  <Link href={`/clients/${id}/program/assign`}>
                    <Button type="button" variant="secondary">
                      Set a program
                    </Button>
                  </Link>
                </div>
              </section>
            )}
            <ClientWorkoutLog sessions={workoutSessions} records={lifts} open={openWorkout} overview={training} />
          </TabsContent>
        )}

        {showBodyTab && (
          <TabsContent value="scans">
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {bodyLogs.length > 0 && <ClientBodyLogsCard logs={bodyLogs} />}
              {showScans && scanProfile && (
                <ClientBodyScans
                  clientId={id}
                  scans={scans}
                  inbodyUserId={scanProfile.inbodyUserId}
                  consentAt={scanProfile.consentAt}
                  isAdmin={membership?.role === "admin"}
                  goal={
                    clientGoal
                      ? {
                          label: GOAL_BY_KEY[clientGoal.goal.goal].label,
                          activity: `${ACTIVITY_BY_KEY[clientGoal.goal.activity].label} ${ACTIVITY_BY_KEY[clientGoal.goal.activity].sub}`,
                          calories: clientGoal.target.calories,
                          protein: clientGoal.target.protein,
                          carbs: clientGoal.target.carbs,
                          fat: clientGoal.target.fat,
                          setAt: clientGoal.goal.setAt,
                        }
                      : null
                  }
                />
              )}
            </div>
          </TabsContent>
        )}

        <TabsContent value="journey">
          <ClientJourney events={journey} />
        </TabsContent>

        <TabsContent value="appointments">
          {gaaOn ? (
            playerGaaEvents.length === 0 ? (
              <Empty message="No fixtures or pitch sessions yet. Add this player to a squad to see their club schedule here." />
            ) : (
              <div className="dt-wrap">
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Time</th>
                      <th>Fixture / session</th>
                      <th>Squad</th>
                      <th>Availability</th>
                    </tr>
                  </thead>
                  <tbody>
                    {playerGaaEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td>
                          <Link href={`/fixtures/${ev.id}`}>{formatDate(ev.date)}</Link>
                        </td>
                        <td>{formatTime(ev.startTime)}</td>
                        <td>
                          <Link href={`/fixtures/${ev.id}`} style={{ fontWeight: 500 }}>
                            {ev.title}
                          </Link>
                        </td>
                        <td>{ev.squadName}</td>
                        <td>
                          <Badge
                            tone={
                              ev.myRsvp === "in"
                                ? "green"
                                : ev.myRsvp === "doubtful"
                                  ? "amber"
                                  : ev.myRsvp === "out"
                                    ? "red"
                                    : "neutral"
                            }
                          >
                            {ev.myRsvp ? GAA_RSVP_LABEL[ev.myRsvp] : "Pending"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : bookingRows.length === 0 ? (
            <Empty message={`No ${vocab.bookings.toLowerCase()} yet.`} />
          ) : (
            <div className="dt-wrap">
              <table className="dt">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Time</th>
                    <th>{vocab.services}</th>
                    <th className="dt-num">Price</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {bookingRows.map(({ key, appt: a, klass }) => {
                    if (klass) {
                      return (
                        <tr key={key}>
                          <td>{formatDate(klass.date)}</td>
                          <td>{formatTime(klass.startTime)}</td>
                          <td>{klass.name}</td>
                          <td className="dt-num" />
                          <td>
                            <StatusBadge status={klass.status} />
                          </td>
                        </tr>
                      );
                    }
                    if (!a) return null;
                    const tids: number[] = JSON.parse(a.therapyIds || "[]");
                    return (
                      <tr key={key}>
                        <td>
                          <Link href={`/appointments/${a.id}`}>
                            {formatDate(a.date)}
                          </Link>
                        </td>
                        <td>{formatTime(a.startTime)}</td>
                        <td>
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                            {tids.map((tid) => {
                              const t = therapyMap.get(tid);
                              if (!t) return null;
                              return (
                                <Badge key={tid} colour={t.colourHex}>
                                  {t.name}
                                </Badge>
                              );
                            })}
                          </div>
                        </td>
                        <td className="dt-num">{formatEur(a.totalPriceEur)}</td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="sessions">
          {sessionRows.length === 0 ? (
            <Empty message="No completed sessions yet." />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {sessionRows.map(({ key, session: s, klass }) => {
                if (klass) {
                  return (
                    <Card key={key}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <Badge>{klass.name}</Badge>
                        <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                          {formatDate(klass.date)} · {formatTime(klass.startTime)}
                        </span>
                      </div>
                    </Card>
                  );
                }
                if (!s) return null;
                const t = therapyMap.get(s.therapyId);
                const outcomeRating = s.outcomeRating ?? 0;
                return (
                  <Card key={key}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 8,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {t && <Badge colour={t.colourHex}>{t.name}</Badge>}
                        <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                          {formatDate(s.date)} · {s.durationMinutes}min
                        </span>
                      </div>
                      {outcomeRating > 0 && (
                        <span
                          style={{ display: "flex", alignItems: "center", gap: 1, color: "var(--text-tertiary)" }}
                          aria-label={`${outcomeRating} out of 5`}
                        >
                          {Array.from({ length: 5 }, (_, i) => (
                            <Star key={i} size={12} fill={i < outcomeRating ? "currentColor" : "none"} />
                          ))}
                        </span>
                      )}
                    </div>
                    {s.therapistNotes && (
                      <div style={{ color: "var(--text-secondary)", fontSize: 14, whiteSpace: "pre-wrap" }}>
                        {s.therapistNotes}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="packages">
          {assignablePlans.length > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                {activeMembership
                  ? `Current plan: ${activeMembershipLabel}`
                  : `No active ${vocab.plan.toLowerCase()} yet.`}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Link href="/memberships" style={{ fontSize: 12.5, color: "var(--text-tertiary)", textDecoration: "none" }}>
                  Manage all plans →
                </Link>
                <ClientAssignMembership
                  clientId={id}
                  clientName={`${client.firstName} ${client.lastName}`.trim()}
                  plans={assignablePlans}
                  today={todayIso()}
                />
              </div>
            </div>
          )}
          {planCount === 0 ? (
            <Empty message={`No ${vocab.plans.toLowerCase()} purchased.`} />
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
                gap: 16,
              }}
            >
              {memberships.map((m) => (
                <Card key={`m${m.id}`}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                    <Badge>Membership</Badge>
                    <Badge
                      tone={
                        m.status === "active"
                          ? "green"
                          : m.status === "frozen"
                            ? "info"
                            : m.status === "ending"
                              ? "amber"
                              : m.status === "expired"
                                ? "red"
                                : "neutral"
                      }
                    >
                      {m.status === "active"
                        ? "Active"
                        : m.status === "frozen"
                          ? "Frozen"
                          : m.status === "ending"
                            ? "Ending"
                            : m.status === "expired"
                              ? "Expired"
                              : "Cancelled"}
                    </Badge>
                  </div>
                  <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>{m.membershipName}</div>
                  <div
                    style={{
                      marginTop: 12,
                      display: "flex",
                      justifyContent: "space-between",
                      color: "var(--text-tertiary)",
                      fontSize: 12,
                    }}
                  >
                    <span>Since {formatDate(m.startDate)}, {formatEur(m.priceCents / 100)}</span>
                    {m.status === "active" && m.nextBillingDate && <span>Next bill {formatDate(m.nextBillingDate)}</span>}
                    {m.status === "frozen" && m.nextBillingDate && <span>Resumes {formatDate(m.nextBillingDate)}</span>}
                    {m.status === "ending" && m.endDate && <span>Ends {formatDate(m.endDate)}</span>}
                  </div>
                </Card>
              ))}
              {gymPackages.map((g) => {
                const pct = g.unlimitedSessions || g.sessionsTotal <= 0 ? 0 : Math.min(100, (g.sessionsUsed / g.sessionsTotal) * 100);
                return (
                  <Card key={`g${g.id}`}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                      <Badge>Package</Badge>
                      <Badge tone={g.status === "active" ? "green" : g.status === "expired" ? "red" : "neutral"}>
                        {g.status === "active" ? (g.activated ? "Active" : "Not started") : g.status === "expired" ? "Expired" : "Cancelled"}
                      </Badge>
                    </div>
                    <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>{g.packageName}</div>
                    {!g.unlimitedSessions && (
                      <div
                        style={{
                          margin: "12px 0",
                          height: 6,
                          background: "var(--surface-2)",
                          borderRadius: "var(--radius)",
                          overflow: "hidden",
                        }}
                      >
                        <div style={{ width: `${pct}%`, height: "100%", background: "var(--text-primary)" }} />
                      </div>
                    )}
                    <div
                      style={{
                        marginTop: g.unlimitedSessions ? 12 : 0,
                        display: "flex",
                        justifyContent: "space-between",
                        color: "var(--text-tertiary)",
                        fontSize: 12,
                      }}
                    >
                      <span>{g.unlimitedSessions ? `Unlimited, ${g.sessionsUsed} used` : `${g.sessionsUsed} / ${g.sessionsTotal} used`}</span>
                      {g.endDate && <span>Use by {formatDate(g.endDate)}</span>}
                    </div>
                  </Card>
                );
              })}
              {packages.map((p) => {
                const t = therapyMap.get(p.therapyId);
                const pct = Math.min(100, (p.sessionsUsed / p.totalSessions) * 100);
                const expired = p.expiryDate < new Date().toISOString().slice(0, 10);
                const usedUp = p.sessionsUsed >= p.totalSessions;
                return (
                  <Card key={p.id}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: 10,
                      }}
                    >
                      {t && <Badge colour={t.colourHex}>{t.name}</Badge>}
                      {usedUp ? (
                        <Badge>Used</Badge>
                      ) : expired ? (
                        <Badge tone="red">Expired</Badge>
                      ) : p.isActive ? (
                        <Badge tone="green">Active</Badge>
                      ) : (
                        <Badge>Inactive</Badge>
                      )}
                    </div>
                    <div style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                      {p.packageName}
                    </div>
                    <div
                      style={{
                        margin: "12px 0",
                        height: 6,
                        background: "var(--surface-2)",
                        borderRadius: "var(--radius)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: "100%",
                          background: t?.colourHex ?? "var(--text-primary)",
                        }}
                      />
                    </div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        color: "var(--text-tertiary)",
                        fontSize: 12,
                      }}
                    >
                      <span>
                        {p.sessionsUsed} / {p.totalSessions} used
                        {(bookedOn.get(p.id) ?? 0) > 0 ? `, ${bookedOn.get(p.id)} booked` : ""}
                      </span>
                      <span>Use by {formatDate(p.expiryDate)}</span>
                    </div>
                    {!expired && p.isActive && sessionsLeft(p, bookedOn.get(p.id) ?? 0) > 0 && (
                      <div style={{ marginTop: 12 }}>
                        <Link href={`/appointments/new?client=${p.clientId}&therapy=${p.therapyId}`}>
                          <Button size="sm" variant="secondary">
                            Book a session ({sessionsLeft(p, bookedOn.get(p.id) ?? 0)} left)
                          </Button>
                        </Link>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="payments">
          <ClientPayments clientId={id} rows={paymentRows} thisYear={tenantLocale.localYear(Date.now())} hasEmail={!!client.email && emailReady} />
        </TabsContent>

        <TabsContent value="messages">
          <ClientConversation
            clientId={id}
            hasPhone={Boolean(client.phone)}
            initialMessages={messages.map((m) => ({
              id: m.id,
              direction: m.direction,
              channel: m.channel,
              content: m.content,
              status: m.status,
              aiGenerated: m.aiGenerated,
              sentAt: m.sentAt,
              createdAt: m.createdAt,
              ...(m.media ? { media: parseMedia(m.media) } : {}),
              ...(m.error ? { error: m.error } : {}),
            }))}
          />
        </TabsContent>

        <TabsContent value="email">
          <ClientEmailPanel
            clientId={id}
            clientEmail={client.email}
            emailReady={emailReady}
            history={clientEmailHistory}
          />
        </TabsContent>

        {checkins.length > 0 && (
          <TabsContent value="checkins">
            <div style={{ display: "grid", gap: 12 }}>
              {checkinPhotoEntries.length >= 2 && <ProgressPhotoCompare entries={checkinPhotoEntries} />}
              {checkins.map((c, i) => (
                <details key={c.id} className="ci-past" open={i === 0}>
                  <summary>
                    <b>{dayOf(c.at)}</b>
                    <span>{c.formTitle}</span>
                  </summary>
                  <div className="wq" style={{ padding: "4px 16px 14px" }}>
                    {c.answers
                      .filter((a) => a.fieldType !== "video")
                      .map((a) => (
                        <div key={a.questionId} className="wq-row">
                          <span className="wq-q">{a.label}</span>
                          {a.fieldType === "photo" ? (
                            <div className="ci-photos">
                              {photoNames(a.value).map((n) => (
                                <a key={n} href={`/api/checkins/photo?client=${id}&name=${encodeURIComponent(n)}`} target="_blank" rel="noreferrer">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img className="ci-thumb" src={`/api/checkins/photo?client=${id}&name=${encodeURIComponent(n)}`} alt={a.label} />
                                </a>
                              ))}
                              {photoNames(a.value).length === 0 && <span className="wq-a">No photo</span>}
                            </div>
                          ) : (
                            <span className="wq-a">{a.fieldType === "confirm" ? (a.value === "yes" ? "Ticked" : "Not ticked") : a.value || "No answer"}</span>
                          )}
                        </div>
                      ))}
                  </div>
                </details>
              ))}
            </div>
          </TabsContent>
        )}

        {(memberForms.length > 0 || agreements.on) && (
          <TabsContent value="forms">
            <ClientForms clientId={id} forms={memberForms} docs={agreements.docs} />
          </TabsContent>
        )}

        {habitView && (
          <TabsContent value="habits">
            <div className="bs-tiles" style={{ marginBottom: 16 }}>
              <div className="bs-tile">
                <span className="bs-tile-label">Last four weeks</span>
                <span className="bs-tile-value">{habitView.rate}%</span>
              </div>
              <div className="bs-tile">
                <span className="bs-tile-label">Current streak</span>
                <span className="bs-tile-value">{habitView.streak} day{habitView.streak === 1 ? "" : "s"}</span>
              </div>
              <div className="bs-tile">
                <span className="bs-tile-label">Habits</span>
                <span className="bs-tile-value">{habitView.habits.length}</span>
              </div>
            </div>
            <div className="wb-grid">
              <Card className="cp-card">
                <CardLabel>Every day</CardLabel>
                <HabitGrid days={habitView.days} today={dateKey(Date.now())} />
                {!habitView.everTicked && <p className="cp-notes">Nothing ticked yet. The habits show on their Home screen in the app.</p>}
              </Card>
              <Card className="cp-card">
                <CardLabel>By habit</CardLabel>
                <dl className="cp-facts">
                  {habitView.perHabit.map((p) => (
                    <div key={p.habit.id}>
                      <dt>{p.habit.label}</dt>
                      <dd>
                        {p.days} of {p.of} days
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </div>
          </TabsContent>
        )}

        {cycleView && (
          <TabsContent value="cycle">
            <ClientCycle view={cycleView} />
          </TabsContent>
        )}

        {devices.length > 0 && (
          <TabsContent value="devices">
            <p className="cp-origin" style={{ marginBottom: 12 }}>
              Connected: {devices.map((d) => `${PROVIDER_NAME[d.provider]}${d.lastError ? " (needs reconnecting)" : ""}`).join(", ")}
            </p>
            <div className="cp-stack">
              <Card className="cp-card">
                <CardLabel>Last 7 days</CardLabel>
                <WearableSummary days={deviceDays} today={dateKey(Date.now())} />
              </Card>
              <Card style={{ padding: 0, overflow: "hidden" }}>
                <table className="ib-table">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>Steps</th>
                      <th>Sleep</th>
                      <th>Resting HR</th>
                      <th>HRV</th>
                      <th>Readiness</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...deviceDays].reverse().map((d) => (
                      <tr key={d.day}>
                        <td>{formatDate(d.day)}</td>
                        <td>{d.steps?.toLocaleString("en-IE") ?? "-"}</td>
                        <td>{sleepLabel(d.sleepMinutes)}</td>
                        <td>{d.restingHr ? `${d.restingHr} bpm` : "-"}</td>
                        <td>{d.hrvMs ? `${d.hrvMs} ms` : "-"}</td>
                        <td>{d.readiness ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          </TabsContent>
        )}

        {clientAppOn && (
          <TabsContent value="app">
            <ClientAppAccess
              clientId={id}
              clientEmail={client.email}
              login={clientLogin}
              appLoginUrl={appLoginUrl}
              businessName={businessName}
              assignedNutrition={assignedNut}
              availableNutrition={availNut}
              assignedWorkouts={assignedWk}
              availableWorkouts={availWk}
              showNutrition={nutritionOn}
              showWorkouts={workoutOn}
              library={programsEnabled ? { runningName: programPanel?.live?.name ?? null, coachSet: programPanel?.live?.coachSet ?? false } : null}
            />
          </TabsContent>
        )}
      </Tabs>

      <aside className="cp-side">
        {cancelNotice && (
          <CancelNoticeCard clientId={id} requestId={cancelNotice.id} membershipName={cancelNotice.membershipName} when={dayOf(cancelNotice.requestedAt)} reason={cancelNotice.reason} />
        )}
        {personLinks && <PersonLinksCard linked={personLinks.linked} reviews={personLinks.reviews} />}

        <Card className="cp-card">
          <CardLabel>Details</CardLabel>
          <dl className="cp-facts">
            <div>
              <dt>Phone</dt>
              <dd><a href={`tel:${client.phone.replace(/[^\d+]/g, "")}`}>{client.phone}</a></dd>
            </div>
            {client.email && (
              <div>
                <dt>Email</dt>
                <dd><a href={`mailto:${client.email}`}>{client.email}</a></dd>
              </div>
            )}
            {client.dateOfBirth && (
              <div>
                <dt>Born</dt>
                <dd>{formatDate(client.dateOfBirth)}</dd>
              </div>
            )}
            {client.address && (
              <div>
                <dt>Address</dt>
                <dd>{client.address}</dd>
              </div>
            )}
            <div>
              <dt>GDPR consent</dt>
              <dd>{client.gdprConsent ? "Given" : "Not given"}</dd>
            </div>
          </dl>
        </Card>

        <Card className="cp-card">
          <CardLabel>With us</CardLabel>
          <dl className="cp-facts">
            <div>
              <dt>Sessions</dt>
              <dd>{stats.totalSessions}</dd>
            </div>
            <div>
              <dt>Spent</dt>
              <dd>{formatEur(stats.totalSpend)}</dd>
            </div>
            <div>
              <dt>First visit</dt>
              <dd>{stats.firstVisit ? formatDate(stats.firstVisit) : "Not yet"}</dd>
            </div>
            <div>
              <dt>Last visit</dt>
              <dd>{lastSeen ?? "Not yet"}</dd>
            </div>
            {stats.favouriteTherapy && (
              <div>
                <dt>Favourite {vocab.service.toLowerCase()}</dt>
                <dd>{stats.favouriteTherapy}</dd>
              </div>
            )}
            <div>
              <dt>Membership</dt>
              <dd>{activeMembership ? `${activeMembershipLabel}, ${formatEur(activeMembership.priceCents / 100)}` : "None"}</dd>
            </div>
            {clientGoal && (
              <div>
                <dt>Goal in the app</dt>
                <dd>{GOAL_BY_KEY[clientGoal.goal.goal].label}, {clientGoal.target.calories.toLocaleString("en-IE")} kcal</dd>
              </div>
            )}
          </dl>
        </Card>

        <Card className="cp-card">
          <CardLabel>News and offers</CardLabel>
          <dl className="cp-agree">
            {CONSENT_CHANNELS.map((ch) => {
              const c = consents[ch];
              return (
                <div key={ch}>
                  <dt>{CONSENT_LABEL[ch]}</dt>
                  <dd data-state={c?.granted ? "ok" : "missing"}>
                    {!c ? "Not asked" : c.granted ? `Yes, ${dayOf(c.at!)}` : c.source === "unsubscribe" ? "Unsubscribed" : `No, ${dayOf(c.at!)}`}
                  </dd>
                </div>
              );
            })}
          </dl>
        </Card>

        {(client.medicalNotes || client.emergencyContactName || client.emergencyContactPhone) && (
          <Card className="cp-card">
            <CardLabel>Care</CardLabel>
            {client.medicalNotes && (
              <p className="cp-notes">{client.medicalNotes}</p>
            )}
            {(client.emergencyContactName || client.emergencyContactPhone) && (
              <dl className="cp-facts">
                <div>
                  <dt>Emergency contact</dt>
                  <dd>
                    {client.emergencyContactName ?? ""}
                    {client.emergencyContactPhone ? (client.emergencyContactName ? ", " : "") + client.emergencyContactPhone : ""}
                  </dd>
                </div>
              </dl>
            )}
          </Card>
        )}

        <CustomFieldsCard
          entityType="client"
          entityId={id}
          values={customFieldValues}
          allFields={allCustomFields}
        />

        {imported && <GhlImportCard person={imported} />}
      </aside>
      </div>
    </div>
  );
}

const TAB_KEYS = new Set(["journey", "appointments", "sessions", "packages", "payments", "messages", "email", "forms", "habits", "cycle", "devices", "app", "checkins", "workouts", "nutrition", "scans"]);

/** A count beside a tab name, only when there is something to count. */
function Count({ n }: { n: number }) {
  return n > 0 ? <span className="tab-count">{n}</span> : null;
}

function relativeDay(ms: number): string {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return formatDate(new Date(ms).toISOString().slice(0, 10));
}

function Empty({ message }: { message: string }) {
  return (
    <div
      style={{
        padding: "48px 24px",
        background: "var(--surface-1)",
        border: "1px dashed var(--hairline)",
        borderRadius: "var(--radius)",
        color: "var(--text-tertiary)",
        fontSize: 14,
        textAlign: "center",
      }}
    >
      {message}
    </div>
  );
}
