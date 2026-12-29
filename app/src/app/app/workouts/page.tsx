import Link from "next/link";
import { BookOpen, CalendarDays, ChevronRight, Dumbbell, History, TrendingUp } from "lucide-react";

import { requireClientPage } from "@/lib/clientAuth";
import { MyProgramCard } from "@/components/clientapp/MyProgramCard";
import { PkCard, PkHeader, PkSection, QuietRow, StatStrip } from "@/components/clientapp/programs/kit";
import { liveStripItems, showsNoProgramRow } from "@/components/clientapp/programs/screenModel";
import { chartKind } from "@/lib/programs/progressSeries";
import { memberSeesPrograms } from "@/lib/programs/access";
import { liveEnrolment, programWeek } from "@/lib/programs/enrolments";
import { LIFT_LABEL } from "@/lib/programs/types";
import { formatMax } from "@/lib/programs/units";
import { assignedWorkoutPrograms } from "@/lib/clientApp";
import { assignedClientCircuits } from "@/lib/coaching/assignments";
import { listSessions, openSession, sessionSummary } from "@/lib/workoutLog";
import { trainingOverview } from "@/lib/trainingOverview";
import { dateKey, WEEKDAY_SHORT } from "@/lib/trainingProgress";
import { WeekStrip } from "@/components/clientapp/WeekStrip";
import { StartWorkoutButton } from "@/components/clientapp/StartWorkoutButton";
import { StartCircuitButton } from "@/components/clientapp/StartCircuitButton";
import { QuickSkipButton } from "@/components/clientapp/QuickSkipButton";

export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<string, string> = { simple: "Simple", detailed: "Detailed", upload: "Document" };

function when(ms: number) {
  return new Date(ms).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Dublin" });
}

export default async function ClientWorkoutsPage() {
  const { clientId, client, tenantId } = requireClientPage();
  const programsVisible = memberSeesPrograms({ tenantId, client, clientId });
  const programs = assignedWorkoutPrograms(clientId);
  const assignedCircuits = assignedClientCircuits(clientId);
  const t = trainingOverview(clientId);
  const recent = listSessions(clientId, 3);
  const today = dateKey(Date.now());
  const plannedToday = t.plan?.days.find((d) => d.date === today && d.status === "today");

  // A running DIY program leads; otherwise the coach's plan does.
  const view = programsVisible ? liveEnrolment(clientId) : null;
  const diy = view && view.status === "active" ? view : null;
  const open = diy ? openSession(clientId) : null;
  const openIsProgram = !!diy && !!open && open.enrolmentId === diy.id;

  const weekDays = diy ? programWeek(diy) : t.plan?.days ?? null;
  const planned = weekDays ? weekDays.filter((d) => d.status !== "rest").length : 0;
  const done = weekDays ? weekDays.filter((d) => d.status === "done").length : 0;
  const thisWeek = t.weeks.at(-1)?.workouts ?? 0;
  const sessions = planned > 0 ? { value: `${done}/${planned}`, sub: "sessions" } : { value: String(thisWeek), sub: thisWeek === 1 ? "session" : "sessions" };

  const lift = diy && chartKind(diy.template) === "tm" ? diy.template.lifts.find((l) => diy.state.tms[l] !== undefined) : undefined;
  const headline =
    diy && lift
      ? { label: `${LIFT_LABEL[lift]} TM`, value: formatMax(diy.state.tms[lift]!, diy.unit) }
      : { label: "Last 30 days", value: String(t.workouts30), sub: t.workouts30 === 1 ? "workout" : "workouts" };

  const stripItems = liveStripItems([
    { label: "This week", value: sessions.value, sub: sessions.sub },
    headline,
    { label: "Streak", value: String(t.streak), sub: t.streak === 1 ? "week" : "weeks" },
  ]);

  const trainingDays = t.plan ? (t.plan.weekdays.length ? t.plan.weekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(", ") : "Set days") : null;
  const coachProgramMeta = t.next ? t.programs.find((p) => p.id === t.next!.programId) ?? null : null;
  const canSkipCoachPlan = Boolean(coachProgramMeta && coachProgramMeta.dayNames.length > 1);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <PkHeader title="Workouts" />

      {stripItems.length > 0 && <StatStrip items={stripItems} />}

      {weekDays && <WeekStrip days={weekDays} todayKey={today} />}

      {t.open && !openIsProgram && (
        <PkCard href={`/app/workouts/log/${t.open.id}`} accent>
          <div className="pk-row">
            <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
              <span className="la-mono" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--accent-ink)" }}>
                In progress
              </span>
              <h2 className="la-display" style={{ margin: 0, fontSize: 21, color: "var(--text-primary)" }}>
                {t.open.dayName}
              </h2>
              <span className="pk-small">
                {t.open.done} of {t.open.total} sets done
              </span>
            </div>
            <ChevronRight size={18} strokeWidth={1.7} className="pk-chev" aria-hidden />
          </div>
        </PkCard>
      )}

      {diy ? (
        <MyProgramCard clientId={clientId} variant="full" />
      ) : t.plan && t.next && !t.open ? (
        <PkCard>
          <div className="pk-row" style={{ alignItems: "flex-start" }}>
            <div style={{ display: "grid", gap: 3, minWidth: 0 }}>
              <span className="la-mono" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)" }}>
                {plannedToday ? "Today" : "Next up"} · {t.next.programTitle}
              </span>
              <h2 className="la-display" style={{ margin: 0, fontSize: 22, color: "var(--text-primary)" }}>
                {t.next.dayName}
              </h2>
            </div>
            {canSkipCoachPlan && (
              <QuickSkipButton
                target={{ kind: "coach", programId: t.next.programId, dayPosition: t.next.dayPosition }}
                variant="compact"
                label="Skip"
              />
            )}
          </div>
          <StartWorkoutButton programId={t.next.programId} dayPosition={t.next.dayPosition} label={`Start ${t.next.dayName}`} tall />
        </PkCard>
      ) : showsNoProgramRow({ coachPlan: !!t.plan, assignedPrograms: programs.length, enrolment: !!view }) ? (
        <QuietRow label="No program yet. Your coach can add one, or log your own." />
      ) : null}

      <div className="la-group">
        {!t.open && (
          <div style={{ padding: "0 14px", borderBottom: "1px solid var(--hairline)" }}>
            <StartWorkoutButton variant="row" label="Log your own workout" />
          </div>
        )}
        {programsVisible && (
          <Link href="/app/programs" className="la-group-row la-press">
            <div className="la-group-row-left">
              <BookOpen size={17} strokeWidth={1.6} className="la-group-icon" />
              <div>
                <div className="la-group-title">Program library</div>
                <div className="la-group-sub">{diy ? "Browse or switch program" : "Pick a structured program"}</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
          </Link>
        )}
        <Link href="/app/workouts/history" className="la-group-row la-press">
          <div className="la-group-row-left">
            <History size={17} strokeWidth={1.6} className="la-group-icon" />
            <div>
              <div className="la-group-title">Workout history</div>
              <div className="la-group-sub">{thisWeek > 0 ? `${thisWeek} logged this week` : "Past sessions and sets"}</div>
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
        </Link>
        <Link href="/app/progress" className="la-group-row la-press">
          <div className="la-group-row-left">
            <TrendingUp size={17} strokeWidth={1.6} className="la-group-icon" />
            <div>
              <div className="la-group-title">Strength progress</div>
              <div className="la-group-sub">Trends, estimated maxes and records</div>
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
        </Link>
        {trainingDays && !diy && (
          <Link href="/app/workouts/plan" className="la-group-row la-press">
            <div className="la-group-row-left">
              <CalendarDays size={17} strokeWidth={1.6} className="la-group-icon" />
              <div>
                <div className="la-group-title">Training days</div>
                <div className="la-group-sub">{trainingDays}</div>
              </div>
            </div>
            <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
          </Link>
        )}
      </div>

      {programs.length > 0 && (
        <PkSection label="Your programs">
          <div className="la-group">
            {programs.map((p) => (
              <Link key={p.id} href={`/app/workouts/${p.id}`} className="la-group-row la-press">
                <div className="la-group-row-left">
                  <Dumbbell size={16} strokeWidth={1.6} className="la-group-icon" />
                  <div style={{ minWidth: 0 }}>
                    <div className="la-group-title">{p.title}</div>
                    <div className="la-group-sub">{p.type === "detailed" ? "See every day" : TYPE_LABEL[p.type] ?? p.type}</div>
                  </div>
                </div>
                <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
              </Link>
            ))}
          </div>
        </PkSection>
      )}

      {assignedCircuits.length > 0 && (
        <PkSection label="Your circuits">
          <div style={{ display: "grid", gap: 8 }}>
            {assignedCircuits.map((c) => (
              <PkCard key={c.id}>
                <div className="pk-row" style={{ alignItems: "center" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>{c.name}</div>
                    <div className="pk-small">
                      {c.rounds} {c.rounds === 1 ? "round" : "rounds"}
                      {c.restBetweenSeconds > 0 ? ` · ${c.restBetweenSeconds}s rest` : ""}
                    </div>
                  </div>
                  <StartCircuitButton circuitId={c.id} />
                </div>
              </PkCard>
            ))}
          </div>
        </PkSection>
      )}

      {recent.length > 0 && (
        <PkSection label="Recent workouts">
          <div className="la-group">
            {recent.map((s) => {
              const sum = sessionSummary(s);
              return (
                <Link key={s.id} href={`/app/workouts/log/${s.id}`} className="la-group-row la-press">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="la-group-title">{s.dayName}</div>
                    <div className="la-group-sub la-mono">{when(s.finishedAt!)} · {sum.done} sets</div>
                  </div>
                  <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)" }} />
                </Link>
              );
            })}
          </div>
        </PkSection>
      )}
    </div>
  );
}
