"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ListChecks, Minus, Play, Plus, Timer, Trash2, TrendingUp, Trophy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card, PageTitle, SectionTitle } from "@/components/clientapp/ui";
import {
  addWorkoutExerciseAction,
  discardWorkoutAction,
  finishWorkoutAction,
  removeWorkoutExerciseAction,
  saveWorkoutAction,
  type ExerciseHit,
  type FinishResult,
} from "@/app/app/actions";
import { ExercisePicker } from "@/components/clientapp/ExercisePicker";
import { ExerciseDemoModal, type DemoVideoTarget } from "@/components/clientapp/ExerciseDemoModal";
import { CircuitIntervalTimer } from "@/components/clientapp/CircuitIntervalTimer";
import { normalizeExerciseName } from "@/lib/workoutPreviewMedia";
import { BLOCK_TYPE_LABEL, CIRCUIT_MODE_LABEL, SECTIONS, formatConditioningTarget } from "@/lib/workoutModel";
import { groupLabels, groupName, groupSize, nextWeight, restsAfter } from "@/lib/workoutGroupsModel";
import {
  DEFAULT_REST_SECONDS,
  beatsPrevious,
  completeSet,
  durationLabel,
  parseReps,
  plannedFill,
  restLabel,
  targetRepsNumber,
  volumeKg,
  type LoggedSet,
  type SessionExercise,
  type SessionView,
} from "@/lib/workoutLogModel";
import { planSetLabel } from "@/lib/programs/planner";
import type { PlannedSet, WeightUnit } from "@/lib/programs/types";
import { formatSetIn, formatWeight, kgToUnit, parseRpe, parseWeightIn } from "@/lib/programs/units";

/** What the member is typing: raw strings, so "62." survives until it parses. */
interface DraftSet {
  w: string;
  r: string;
  rpe: string;
  dist: string;
  dur: string;
  rounds: string;
  pace: string;
  done: boolean;
}
type Draft = Record<number, DraftSet[]>;

/** Boxes show the member's unit; everything saved is kg. A kg member sees the exact stored kg; only pounds are converted. */
function toDraft(s: LoggedSet, unit: WeightUnit): DraftSet {
  return {
    w: s.weightKg === null ? "" : String(unit === "lb" ? kgToUnit(s.weightKg, "lb") : s.weightKg),
    r: s.reps === null ? "" : String(s.reps),
    rpe: s.rpe == null ? "" : String(s.rpe),
    dist: s.distanceM == null ? "" : String(s.distanceM),
    dur: s.durationSec == null ? "" : String(s.durationSec),
    rounds: s.roundsCompleted == null ? "" : String(s.roundsCompleted),
    pace: s.paceText ?? "",
    done: s.done,
  };
}
function toLogged(d: DraftSet, unit: WeightUnit): LoggedSet {
  const distN = d.dist.trim() ? Math.round(Number(d.dist.trim())) : null;
  const durN = d.dur.trim() ? Math.round(Number(d.dur.trim())) : null;
  const rndN = d.rounds.trim() ? Number(d.rounds.trim().replace(",", ".")) : null;
  return {
    weightKg: parseWeightIn(d.w, unit),
    reps: parseReps(d.r),
    done: d.done,
    rpe: parseRpe(d.rpe),
    distanceM: distN != null && Number.isFinite(distN) && distN >= 0 ? distN : null,
    durationSec: durN != null && Number.isFinite(durN) && durN >= 0 ? durN : null,
    roundsCompleted: rndN != null && Number.isFinite(rndN) && rndN >= 0 ? rndN : null,
    paceText: d.pace.trim() || null,
  };
}

function clock(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * The member's workout log for one programme day: a row per set with what
 * they did last time, kg and reps boxes, and a tick. Ticking a blank set fills
 * it from last time (or the coach's target reps) and starts the rest timer.
 * Every change saves to the server shortly after; a finished workout can be
 * reopened from history and corrected.
 */
export function WorkoutLogger({
  session,
  previous,
  previousAt = {},
  unit = "kg",
  videos = {},
}: {
  session: SessionView;
  previous: Record<string, LoggedSet[]>;
  /** When each exercise was last done (the session "Last time" comes from). */
  previousAt?: Record<string, number>;
  /** The member's display unit. Weights are still saved in kg. */
  unit?: WeightUnit;
  /** Exercise demo video URLs keyed by normalized exercise name. */
  videos?: Record<string, string | null>;
}) {
  const [demoTarget, setDemoTarget] = useState<DemoVideoTarget | null>(null);
  const router = useRouter();
  const finishedAlready = session.finishedAt !== null;
  const draftOf = (s: LoggedSet) => toDraft(s, unit);
  const loggedOf = (d: DraftSet) => toLogged(d, unit);
  /** A DIY program session: show the plan and an RPE box. */
  const isProgram = session.exercises.some((e) => e.plan);
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(session.exercises.map((e) => [e.id, e.sets.map((s) => toDraft(s, unit))])));
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [now, setNow] = useState(() => Date.now());
  const [rest, setRest] = useState<{ until: number; total: number } | null>(null);
  const [confirm, setConfirm] = useState<"finish" | "discard" | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Extract<FinishResult, { ok: true }> | null>(null);
  const [exercises, setExercises] = useState<SessionExercise[]>(session.exercises);
  const [prevMap, setPrevMap] = useState(previous);
  const [prevAtMap, setPrevAtMap] = useState(previousAt);
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const [sessionRpe, setSessionRpe] = useState<number | null>(session.sessionRpe ?? null);

  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(draft);
  latest.current = draft;

  const payload = useCallback(
    () => Object.entries(latest.current).map(([id, sets]) => ({ id: Number(id), sets: sets.map((d) => toLogged(d, unit)) })),
    [unit],
  );

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    setSaveState("saving");
    const r = await saveWorkoutAction(session.id, payload()).catch(() => ({ ok: false }));
    if (!r.ok) dirty.current = true;
    setSaveState(r.ok ? "saved" : "error");
  }, [payload, session.id]);

  function update(exId: number, fn: (sets: DraftSet[]) => DraftSet[]) {
    setDraft((d) => ({ ...d, [exId]: fn(d[exId] ?? []) }));
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 800);
  }

  // Save on the way out: tab hidden, app switched, page left.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  // The clock only runs during a rest countdown.
  useEffect(() => {
    if (!rest) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [rest]);

  // The rest countdown survives a reload or the app being reopened mid-rest.
  const restKey = `wl-rest-${session.id}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(restKey) ?? "null") as { until: number; total: number } | null;
      if (saved && saved.until > Date.now()) setRest(saved);
    } catch {
      /* storage blocked */
    }
  }, [restKey]);
  useEffect(() => {
    try {
      if (rest) localStorage.setItem(restKey, JSON.stringify(rest));
      else localStorage.removeItem(restKey);
    } catch {
      /* storage blocked */
    }
  }, [rest, restKey]);

  useEffect(() => {
    if (rest && now >= rest.until) {
      setRest(null);
      try {
        navigator.vibrate?.([180, 80, 180]);
      } catch {
        /* not supported */
      }
      beep();
    }
  }, [now, rest]);

  /**
   * Tick a set. In a superset or circuit there's no rest mid-group: the app
   * jumps to the next exercise, and the group's rest starts after the last.
   * A blank weight takes the suggested next weight before last time's.
   */
  function tick(
    exId: number,
    i: number,
    restSeconds: number,
    targetReps: string | null,
    prev: LoggedSet | undefined,
    opts: { rests: boolean; nextId: number | null; suggestKg: number | null; plan?: PlannedSet },
  ) {
    const sets = draft[exId];
    const s = sets[i];
    if (s.done) {
      update(exId, (xs) => xs.map((x, k) => (k === i ? { ...x, done: false } : x)));
      return;
    }
    const base = !s.w && opts.suggestKg !== null && i === 0 ? { ...s, w: String(kgToUnit(opts.suggestKg, unit)) } : s;
    // A planned set fills from the plan: its weight, and its reps (the minimum on a + set). A set
    // planned with no weight takes last time's, then the set above, as a coach session does.
    const planned = opts.plan ? plannedFill(opts.plan, prev) : undefined;
    const filled = completeSet(
      loggedOf(base),
      planned ?? (prev && opts.suggestKg !== null ? { ...prev, weightKg: opts.suggestKg } : prev),
      i > 0 ? loggedOf(sets[i - 1]) : undefined,
      targetReps,
    );
    update(exId, (xs) => xs.map((x, k) => (k === i ? { ...draftOf(filled), rpe: x.rpe } : x)));
    if (finishedAlready) return;
    if (opts.rests && restSeconds > 0) setRest({ until: Date.now() + restSeconds * 1000, total: restSeconds });
    else if (!opts.rests && opts.nextId !== null) document.getElementById(`wl-ex-${opts.nextId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Warm-up and cool-down are a tick per exercise: one tap marks every set. */
  function tickAll(exId: number) {
    const allDone = (draft[exId] ?? []).every((x) => x.done);
    update(exId, (xs) => xs.map((x) => ({ ...x, done: !allDone })));
  }

  async function addExercise(hit: ExerciseHit) {
    setPicking(false);
    const r = await addWorkoutExerciseAction(session.id, hit);
    if (!r.ok) return void toast.error(r.error);
    setExercises((xs) => [...xs, r.exercise]);
    setDraft((d) => ({ ...d, [r.exercise.id]: r.exercise.sets.map(draftOf) }));
    if (r.previous.length) setPrevMap((m) => ({ ...m, [r.exercise.exerciseKey]: r.previous }));
    if (r.previousAt) setPrevAtMap((m) => ({ ...m, [r.exercise.exerciseKey]: r.previousAt! }));
    setTimeout(() => document.getElementById(`wl-ex-${r.exercise.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  }

  async function removeExercise(id: number) {
    setRemoving(null);
    const r = await removeWorkoutExerciseAction(session.id, id);
    if (!r.ok) return void toast.error("Couldn't remove that exercise.");
    setExercises((xs) => xs.filter((x) => x.id !== id));
    setDraft((d) => {
      const next = { ...d };
      delete next[id];
      return next;
    });
  }

  const all = exercises.flatMap((e) => draft[e.id] ?? []);
  const doneCount = all.filter((s) => s.done).length;
  const left = all.length - doneCount;

  async function finish() {
    setBusy(true);
    if (timer.current) clearTimeout(timer.current);
    dirty.current = false;
    const r = await finishWorkoutAction(session.id, payload(), { sessionRpe });
    setBusy(false);
    if (!r.ok) return void toast.error(r.error);
    if (finishedAlready) {
      toast.success("Changes saved");
      router.push("/app/workouts/history");
      return;
    }
    setRest(null);
    setResult(r);
    window.scrollTo({ top: 0 });
  }

  async function discard() {
    setBusy(true);
    if (timer.current) clearTimeout(timer.current);
    dirty.current = false;
    const r = await discardWorkoutAction(session.id);
    setBusy(false);
    if (!r.ok) return void toast.error("Couldn't delete this workout.");
    toast.success(finishedAlready ? "Workout deleted" : "Workout discarded");
    router.push(finishedAlready ? "/app/workouts/history" : "/app/workouts");
  }

  if (result) {
    const logged = exercises.map((e) => ({ sets: (draft[e.id] ?? []).map(loggedOf) }));
    const vol = volumeKg(logged);
    return (
      <div className="wl">
        <PageTitle sub={`${session.programTitle} · ${session.dayName}`}>Workout done</PageTitle>
        <Card style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, padding: 16 }}>
          <Stat label="Time" value={durationLabel(Date.now() - session.startedAt)} />
          <Stat label="Sets" value={String(doneCount)} />
          <Stat label="Lifted" value={vol > 0 ? `${vol.toLocaleString("en-IE")} kg` : "-"} />
        </Card>
        {result.program && (
          <Card style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>
              <ListChecks size={17} style={{ color: "var(--accent-ink)" }} />
              {result.program.finished ? "Program done" : "Your program"}
            </div>
            {result.program.reasons.length === 0 ? (
              <div style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>Nothing changes until your next session.</div>
            ) : (
              result.program.reasons.map((r, i) => (
                <div key={i} style={{ fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  {r}
                </div>
              ))
            )}
          </Card>
        )}
        {result.bests.length > 0 && (
          <Card style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>
              <Trophy size={17} style={{ color: "var(--accent-ink)" }} />
              New best{result.bests.length > 1 ? "s" : ""}
            </div>
            {result.bests.map((b) => (
              <div key={b.name} style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, color: "var(--text-secondary)" }}>
                <span>{b.name}</span>
                <span style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>{formatSetIn(b, unit)}</span>
              </div>
            ))}
          </Card>
        )}
        <div style={{ display: "grid", gap: 8 }}>
          <Button onClick={() => router.replace("/app/workouts/history")} style={{ width: "100%" }}>
            See my workout history
          </Button>
          <Button variant="secondary" onClick={() => router.replace(session.enrolmentId ? "/app/programs/mine" : "/app/workouts")} style={{ width: "100%" }}>
            {session.enrolmentId ? "Back to my program" : "Back to workouts"}
          </Button>
        </div>
      </div>
    );
  }

  const started = new Date(session.startedAt);
  const sub = finishedAlready
    ? `Logged ${started.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Dublin" })} · ${session.programTitle}`
    : session.programTitle;

  return (
    <div className="wl">
      <PageTitle sub={sub}>{session.dayName}</PageTitle>

      {SECTIONS.map((sec) => {
        const inSection = exercises.filter((e) => e.section === sec.key);
        if (inSection.length === 0) return null;
        return (
          <div key={sec.key} className="wl-section">
            {SECTIONS.filter((s) => exercises.some((e) => e.section === s.key)).length > 1 && <SectionTitle>{sec.label}</SectionTitle>}
            {inSection.map((ex, xi) => {
              const labels = groupLabels(inSection);
              const joinedHere = Boolean(ex.joined && xi > 0);
              const startsGroup = !joinedHere && xi + 1 < inSection.length && inSection[xi + 1].joined;
              const rests = restsAfter(inSection, xi);
              // The group's rest: the longest rest set on any exercise in it.
              let gStart = xi;
              while (gStart > 0 && inSection[gStart].joined) gStart--;
              const groupRest = Math.max(...inSection.slice(gStart, gStart + groupSize(inSection, xi)).map((e) => e.restSeconds));
              const sets = draft[ex.id] ?? [];
              const prev = prevMap[ex.exerciseKey] ?? [];
              const allDone = sets.length > 0 && sets.every((s) => s.done);
              if (sec.key !== "workout") {
                return (
                  <Card key={ex.id} style={{ padding: "12px 12px 12px 16px" }}>
                    <div className="wl-check" data-done={allDone}>
                      <div style={{ flex: 1, minWidth: 0, display: "grid", gap: 2 }}>
                        <span className="wl-ex-name" style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span>{ex.name}</span>
                          {videos[normalizeExerciseName(ex.name)] && (
                            <button
                              type="button"
                              onClick={() => setDemoTarget({ name: ex.name, videoUrl: videos[normalizeExerciseName(ex.name)]! })}
                              style={wlDemoBtn}
                            >
                              <Play size={10} fill="currentColor" aria-hidden />
                              Demo
                            </button>
                          )}
                        </span>
                        <span className="wl-ex-target">
                          {ex.targetSets > 1 ? `${ex.targetSets} sets` : ""}
                          {ex.targetSets > 1 && ex.targetReps ? " x " : ""}
                          {ex.targetReps ?? ""}
                          {ex.load ? `${ex.targetSets > 1 || ex.targetReps ? " · " : ""}${ex.load}` : ""}
                        </span>
                        {ex.notes && <span className="wl-ex-notes">{ex.notes}</span>}
                      </div>
                      <button type="button" className="wl-tick" aria-pressed={allDone} aria-label={allDone ? `Untick ${ex.name}` : `Tick off ${ex.name}`} onClick={() => tickAll(ex.id)}>
                        <Check size={18} strokeWidth={2.6} />
                      </button>
                    </div>
                  </Card>
                );
              }
              const plan = ex.plan ?? null;
              // A program session plans every weight; the "try X today" hint is for coach programs.
              const sug = plan ? null : nextWeight(prev, ex.targetReps);
              return (
                <div key={ex.id} className="wl-group" data-joined={joinedHere} data-ingroup={joinedHere || startsGroup}>
                {startsGroup && (
                  <div className="wl-grouptag">
                    {groupName(groupSize(inSection, xi))}: do {labels.slice(xi, xi + groupSize(inSection, xi)).join(", ")} back to back, then rest
                  </div>
                )}
                <Card style={{ padding: "14px 12px 10px", scrollMarginTop: 80 }}>
                  <span id={`wl-ex-${ex.id}`} />
                  <div className="wl-ex-head">
                    <div className="wl-ex-name" data-done={allDone}>
                      <span className="wl-label">{labels[xi]}</span>
                      {ex.name}
                      {allDone && <Check size={16} aria-label="All sets done" />}
                      {videos[normalizeExerciseName(ex.name)] && (
                        <button
                          type="button"
                          onClick={() => setDemoTarget({ name: ex.name, videoUrl: videos[normalizeExerciseName(ex.name)]! })}
                          style={wlDemoBtn}
                        >
                          <Play size={10} fill="currentColor" aria-hidden />
                          Demo
                        </button>
                      )}
                    </div>
                    <div className="wl-ex-target">
                      {(ex.blockType === "cardio" || ex.blockType === "circuit") && ex.cardioMeta
                        ? `${BLOCK_TYPE_LABEL[ex.blockType]} · ${formatConditioningTarget({ blockType: ex.blockType, sets: ex.targetSets, restSeconds: ex.restSeconds, ...ex.cardioMeta }) || `${ex.targetSets} rounds`}`
                        : (
                          <>
                            {ex.targetSets} {ex.targetSets === 1 ? "set" : "sets"}
                            {ex.targetReps ? ` x ${ex.targetReps}` : ""}
                            {ex.load ? ` · ${ex.load}` : ""}
                            {rests ? (groupRest > 0 ? ` · rest ${restLabel(groupRest)}` : "") : " · then straight on"}
                          </>
                        )}
                    </div>
                    {(ex.blockType === "cardio" || ex.blockType === "circuit") &&
                      ((ex.cardioMeta?.workSec ?? 0) > 0 || (ex.cardioMeta?.durationSec ?? 0) > 0 || ex.blockType === "circuit") && (
                        <div style={{ marginTop: 8 }}>
                          <CircuitIntervalTimer
                            workSec={ex.cardioMeta?.workSec || ex.cardioMeta?.durationSec || 45}
                            restSec={ex.restSeconds}
                            rounds={ex.cardioMeta?.intervals || ex.targetSets || 1}
                            modeLabel={
                              ex.cardioMeta?.circuitMode
                                ? CIRCUIT_MODE_LABEL[ex.cardioMeta.circuitMode]
                                : ex.blockType === "cardio"
                                  ? "Intervals"
                                  : "Circuit"
                            }
                          />
                        </div>
                      )}
                    {plan && plan.sets.some((p) => p.amrap) && !allDone && (
                      <div className="wl-ex-notes">Sets marked + are as many as you can. Type the reps you got.</div>
                    )}
                    {plan && plan.sets.some((p) => p.rpe !== null) && !allDone && (
                      <div className="wl-ex-notes">RPE is how hard a set feels: 10 is your limit, 8 leaves two reps in the tank. The weight shown is a suggestion.</div>
                    )}
                    {sug && !allDone && (
                      <div className="wl-next" data-change={sug.change}>
                        {sug.change === "up" ? <TrendingUp size={14} /> : null}
                        <span>
                          <b>{sug.change === "up" ? `Try ${formatWeight(sug.weightKg, unit)} today.` : `${formatWeight(sug.weightKg, unit)} again.`}</b> {sug.reason}
                        </span>
                      </div>
                    )}
                    {prevAtMap[ex.exerciseKey] && (
                      <div className="wl-ex-last">
                        Last time: {new Date(prevAtMap[ex.exerciseKey]).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Dublin" })}
                      </div>
                    )}
                    {ex.notes && <div className="wl-ex-notes">{ex.notes}</div>}
                  </div>

                  {ex.blockType === "cardio" || ex.blockType === "circuit" ? (
                    <>
                      <div className="wl-grid wl-grid-head" aria-hidden>
                        <span>{ex.blockType === "circuit" ? "Rnd" : "Int"}</span>
                        <span>{ex.blockType === "cardio" ? "Dist (m)" : "Rounds"}</span>
                        <span>Time (s)</span>
                        <span>RPE</span>
                        <span />
                      </div>
                      {sets.map((s, i) => (
                        <div key={i} className="wl-grid wl-set" data-done={s.done}>
                          <span className="wl-setno">{i + 1}</span>
                          {ex.blockType === "cardio" ? (
                            <input
                              className="wl-input"
                              inputMode="numeric"
                              aria-label={`${ex.name} interval ${i + 1} distance in metres`}
                              placeholder={ex.cardioMeta?.distanceM ? String(ex.cardioMeta.distanceM) : "m"}
                              value={s.dist}
                              onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, dist: e.target.value.replace(/\D/g, "").slice(0, 6) } : x)))}
                            />
                          ) : (
                            <input
                              className="wl-input"
                              inputMode="decimal"
                              aria-label={`${ex.name} block ${i + 1} rounds`}
                              placeholder={String(ex.cardioMeta?.intervals || ex.targetSets || 1)}
                              value={s.rounds}
                              onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, rounds: e.target.value.replace(/[^\d.,]/g, "").slice(0, 5) } : x)))}
                            />
                          )}
                          <input
                            className="wl-input"
                            inputMode="numeric"
                            aria-label={`${ex.name} interval ${i + 1} duration in seconds`}
                            placeholder={ex.cardioMeta?.workSec ? String(ex.cardioMeta.workSec) : ex.cardioMeta?.durationSec ? String(ex.cardioMeta.durationSec) : "sec"}
                            value={s.dur}
                            onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, dur: e.target.value.replace(/\D/g, "").slice(0, 5) } : x)))}
                          />
                          <input
                            className="wl-input"
                            inputMode="decimal"
                            aria-label={`${ex.name} interval ${i + 1} RPE 1 to 10`}
                            placeholder={ex.cardioMeta?.targetRpe ? String(ex.cardioMeta.targetRpe) : "1-10"}
                            value={s.rpe}
                            onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, rpe: e.target.value.replace(/[^\d.,]/g, "").slice(0, 4) } : x)))}
                          />
                          <button
                            type="button"
                            className="wl-tick"
                            aria-pressed={s.done}
                            aria-label={s.done ? `Untick ${i + 1}` : `Tick off ${i + 1}`}
                            onClick={() => {
                              update(ex.id, (xs) =>
                                xs.map((x, k) =>
                                  k === i
                                    ? {
                                        ...x,
                                        dist: !x.done && !x.dist && ex.cardioMeta?.distanceM ? String(ex.cardioMeta.distanceM) : x.dist,
                                        dur: !x.done && !x.dur && (ex.cardioMeta?.workSec || ex.cardioMeta?.durationSec) ? String(ex.cardioMeta?.workSec || ex.cardioMeta?.durationSec) : x.dur,
                                        done: !x.done,
                                      }
                                    : x,
                                ),
                              );
                              if (!s.done && groupRest > 0) setRest({ until: Date.now() + groupRest * 1000, total: groupRest });
                            }}
                          >
                            <Check size={18} strokeWidth={2.6} />
                          </button>
                        </div>
                      ))}
                    </>
                  ) : (
                    <>
                  <div className={`wl-grid wl-grid-head${isProgram ? " wl-grid--rpe" : ""}`} aria-hidden>
                    <span>Set</span>
                    <span>{plan ? "Plan" : "Last time"}</span>
                    <span>{unit}</span>
                    <span>Reps</span>
                    {isProgram && <span>RPE</span>}
                    <span />
                  </div>
                  {sets.map((s, i) => {
                    const p = prev[i] && prev[i].done ? prev[i] : undefined;
                    const ps = plan?.sets[i];
                    const beat = beatsPrevious(loggedOf(s), p);
                    const kgHint = ps && ps.kg !== null ? ps.kg : sug ? sug.weightKg : (p?.weightKg ?? null);
                    const repsHint = ps ? ps.reps : (p?.reps ?? targetRepsNumber(ex.targetReps));
                    return (
                      <div key={i} className={`wl-grid wl-set${isProgram ? " wl-grid--rpe" : ""}`} data-done={s.done} data-beat={beat}>
                        <span className="wl-setno">{i + 1}</span>
                        <span className="wl-prev">
                          {ps ? planSetLabel(ps, unit) : p && (p.weightKg !== null || p.reps !== null) ? formatSetIn(p, unit) : "-"}
                          {beat && !ps && <TrendingUp size={14} strokeWidth={2.5} aria-label="Beat last time" />}
                        </span>
                        <input
                          className="wl-input"
                          inputMode="decimal"
                          enterKeyHint="next"
                          aria-label={`${ex.name} set ${i + 1} weight in ${unit}`}
                          placeholder={kgHint !== null ? String(kgToUnit(kgHint, unit)) : ""}
                          value={s.w}
                          onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, w: e.target.value.replace(/[^\d.,]/g, "").slice(0, 6) } : x)))}
                        />
                        <input
                          className="wl-input"
                          inputMode="numeric"
                          enterKeyHint="done"
                          aria-label={`${ex.name} set ${i + 1} reps`}
                          placeholder={repsHint != null ? String(repsHint) : ""}
                          value={s.r}
                          onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, r: e.target.value.replace(/\D/g, "").slice(0, 3) } : x)))}
                        />
                        {isProgram && (
                          <input
                            className="wl-input"
                            inputMode="decimal"
                            aria-label={`${ex.name} set ${i + 1} effort, RPE 1 to 10, optional`}
                            placeholder={ps?.rpe != null ? String(ps.rpe) : ""}
                            value={s.rpe}
                            onChange={(e) => update(ex.id, (xs) => xs.map((x, k) => (k === i ? { ...x, rpe: e.target.value.replace(/[^\d.,]/g, "").slice(0, 4) } : x)))}
                          />
                        )}
                        <button
                          type="button"
                          className="wl-tick"
                          aria-pressed={s.done}
                          aria-label={s.done ? `Untick set ${i + 1}` : `Tick off set ${i + 1}`}
                          onClick={() =>
                            tick(ex.id, i, groupRest, ex.targetReps, p, { rests, nextId: rests ? null : (inSection[xi + 1]?.id ?? null), suggestKg: sug?.weightKg ?? null, plan: ps })
                          }
                        >
                          <Check size={18} strokeWidth={2.6} />
                        </button>
                      </div>
                    );
                  })}
                    </>
                  )}
                  <div className="wl-set-actions">
                    <button type="button" className="wl-link" onClick={() => update(ex.id, (xs) => (xs.length >= 20 ? xs : [...xs, { w: xs[xs.length - 1]?.w ?? "", r: "", rpe: "", dist: "", dur: "", rounds: "", pace: "", done: false }]))}>
                      <Plus size={14} /> Add set
                    </button>
                    {sets.length > 1 && !sets[sets.length - 1].done && (
                      <button type="button" className="wl-link" onClick={() => update(ex.id, (xs) => xs.slice(0, -1))}>
                        <Minus size={14} /> Remove last set
                      </button>
                    )}
                    {removing === ex.id ? (
                      <button type="button" className="wl-link wl-link-danger" style={{ marginLeft: "auto" }} onClick={() => removeExercise(ex.id)}>
                        Tap again to remove
                      </button>
                    ) : (
                      <button type="button" className="wl-link wl-link-quiet" style={{ marginLeft: "auto" }} aria-label={`Remove ${ex.name}`} onClick={() => setRemoving(ex.id)}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </Card>
                </div>
              );
            })}
          </div>
        );
      })}

      {exercises.length === 0 && (
        <Card style={{ display: "grid", gap: 6, textAlign: "center", padding: "22px 16px" }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>Add your first exercise</div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>Search the gym&rsquo;s library or type your own.</div>
        </Card>
      )}
      <Button variant="secondary" onClick={() => setPicking(true)} style={{ width: "100%" }}>
        <Plus size={16} /> Add exercise
      </Button>
      {picking && <ExercisePicker onClose={() => setPicking(false)} onPick={addExercise} />}

      {!finishedAlready && doneCount > 0 && (
        <Card style={{ display: "grid", gap: 8, padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>Session effort (RPE)</span>
            <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {sessionRpe ? `${sessionRpe} / 10` : "Optional · 1 easy – 10 max"}
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(10, 1fr)", gap: 4 }}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => {
              const active = sessionRpe === n;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSessionRpe(active ? null : n)}
                  style={{
                    height: 32,
                    borderRadius: 6,
                    border: active ? "1px solid var(--text-primary)" : "1px solid var(--hairline)",
                    background: active ? "var(--text-primary)" : "var(--surface-2)",
                    color: active ? "var(--surface-1)" : "var(--text-secondary)",
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      <div className="wl-footer">
        {confirm === "finish" ? (
          <Card style={{ display: "grid", gap: 10 }}>
            <div style={{ fontSize: 14, color: "var(--text-primary)" }}>
              {left} {left === 1 ? "set isn't" : "sets aren't"} ticked. Unticked sets are saved but don&rsquo;t count.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Keep going
              </Button>
              <Button onClick={finish} loading={busy}>
                Finish
              </Button>
            </div>
          </Card>
        ) : confirm === "discard" ? (
          <Card style={{ display: "grid", gap: 10 }}>
            <div style={{ fontSize: 14, color: "var(--text-primary)" }}>
              {finishedAlready ? "Delete this workout from your history?" : "Discard this workout? Nothing from it will be kept."}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={discard} loading={busy}>
                {finishedAlready ? "Delete" : "Discard"}
              </Button>
            </div>
          </Card>
        ) : (
          <>
            <Button onClick={() => (!finishedAlready && left > 0 && doneCount > 0 ? setConfirm("finish") : finish())} loading={busy} disabled={!finishedAlready && doneCount === 0} style={{ width: "100%" }}>
              {finishedAlready ? "Save changes" : doneCount === 0 ? "Tick off a set to finish" : "Finish workout"}
            </Button>
            <button type="button" className="wl-link wl-discard" onClick={() => setConfirm("discard")}>
              {finishedAlready ? "Delete this workout" : "Discard workout"}
            </button>
          </>
        )}
      </div>

      {!finishedAlready && (
        <div className="wl-bar" role="status" aria-live="polite">
          {rest ? (
            <>
              <span className="wl-bar-fill" style={{ transform: `scaleX(${Math.max(0, (rest.until - now) / (rest.total * 1000))})` }} />
              <Timer size={16} />
              <span className="wl-bar-main">Rest {clock(rest.until - now)}</span>
              <button type="button" className="wl-bar-btn" onClick={() => setRest((r) => (r ? { until: r.until - 15000, total: r.total } : r))}>
                -15
              </button>
              <button type="button" className="wl-bar-btn" onClick={() => setRest((r) => (r ? { until: r.until + 15000, total: r.total + 15 } : r))}>
                +15
              </button>
              <button type="button" className="wl-bar-btn" onClick={() => setRest(null)}>
                Skip
              </button>
            </>
          ) : (
            <>
              <span className="wl-bar-main">
                {doneCount} of {all.length} sets
              </span>
              <button
                type="button"
                className="wl-bar-btn wl-bar-rest"
                onClick={() => setRest({ until: Date.now() + DEFAULT_REST_SECONDS * 1000, total: DEFAULT_REST_SECONDS })}
                aria-label={`Start a ${restLabel(DEFAULT_REST_SECONDS)} rest`}
              >
                <Timer size={14} /> Rest
              </button>
              <span className="wl-bar-save">{saveState === "saving" ? "Saving" : saveState === "error" ? "Not saved yet" : saveState === "saved" ? "Saved" : ""}</span>
            </>
          )}
        </div>
      )}
      {finishedAlready && saveState === "error" && <div style={{ fontSize: 12.5, color: "var(--danger)" }}>Not saved. Check your connection.</div>}
      {finishedAlready && (
        <Link href="/app/workouts/history" className="wl-link" style={{ justifySelf: "center" }}>
          Back to history
        </Link>
      )}
      <ExerciseDemoModal target={demoTarget} onClose={() => setDemoTarget(null)} />
    </div>
  );
}

const wlDemoBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  padding: "2px 8px",
  borderRadius: 999,
  border: "1px solid var(--hairline-strong)",
  background: "var(--surface-2)",
  color: "var(--accent-ink)",
  fontSize: 11.5,
  fontWeight: 500,
  cursor: "pointer",
  marginLeft: 4,
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "grid", gap: 2, textAlign: "center" }}>
      <span style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>{value}</span>
      <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{label}</span>
    </div>
  );
}

/** Two short beeps when a rest ends. Quietly does nothing where audio isn't allowed. */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.25].forEach((at) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.2);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* no audio */
  }
}
