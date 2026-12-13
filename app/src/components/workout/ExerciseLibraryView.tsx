"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Dumbbell,
  ListPlus,
  Mic,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Reveal, RevealGroup } from "@/components/motion/Reveal";
import { Sheet, SheetContent } from "@/components/ui/Sheet";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { VoiceWorkoutModal } from "@/components/workout/VoiceWorkoutModal";
import {
  bulkFindExerciseVideosAction,
  deleteExerciseAction,
  findExerciseVideoAction,
  quickCreateWorkoutAction,
  saveExerciseAction,
  toggleExerciseInProgramDayAction,
  toggleExerciseInWorkoutAction,
} from "@/app/workout/exercises/actions";
import type { ExerciseLibRow } from "@/lib/exerciseLibrary";
import type { ProgramTarget, WorkoutTarget } from "@/lib/exercisePlaylist";
import type { Section } from "@/lib/workoutModel";
import { parseYouTubeId, youtubeEmbedUrl } from "@/lib/youtube";

interface PopoverAnchor {
  exercise: ExerciseLibRow;
  top: number;
  left: number;
  placeAbove: boolean;
}

interface DraftQueueItem {
  exerciseId: number;
  name: string;
  section: Section;
}

const SECTION_OPTIONS: { value: Section; label: string }[] = [
  { value: "warmup", label: "Warm-up" },
  { value: "workout", label: "Workout" },
  { value: "cooldown", label: "Cool-down" },
];

export function ExerciseLibraryView({
  exercises,
  initialWorkouts = [],
  initialPrograms = [],
}: {
  exercises: ExerciseLibRow[];
  initialWorkouts?: WorkoutTarget[];
  initialPrograms?: ProgramTarget[];
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [editing, setEditing] = useState<ExerciseLibRow | null>(null);
  const [bulking, startBulk] = useTransition();

  // Live local mirrors of workouts & programs so + / check feedback is immediate.
  const [workouts, setWorkouts] = useState<WorkoutTarget[]>(initialWorkouts);
  const [programs, setPrograms] = useState<ProgramTarget[]>(initialPrograms);
  useEffect(() => setWorkouts(initialWorkouts), [initialWorkouts]);
  useEffect(() => setPrograms(initialPrograms), [initialPrograms]);

  // Spotify-style per-row "Add to workout or program" popover.
  const [popover, setPopover] = useState<PopoverAnchor | null>(null);

  // Quick Workout Builder dock (like building a Spotify playlist as you browse).
  // targetWorkoutId === null means we're composing a brand-new draft workout;
  // a number means taps go live straight into that existing workout.
  const [dockOpen, setDockOpen] = useState(false);
  const [dockExpanded, setDockExpanded] = useState(false);
  const [targetWorkoutId, setTargetWorkoutId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftSection, setDraftSection] = useState<Section>("workout");
  const [draftQueue, setDraftQueue] = useState<DraftQueueItem[]>([]);
  const [savingDraft, startSaveDraft] = useTransition();

  const exerciseById = useMemo(
    () => new Map(exercises.map((e) => [e.id, e])),
    [exercises],
  );

  // How many workouts/programs each exercise already belongs to.
  const membershipCountByExercise = useMemo(() => {
    const counts = new Map<number, number>();
    for (const w of workouts) {
      for (const id of w.exerciseIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const p of programs) {
      for (const d of p.days) {
        for (const id of d.exerciseIds) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [workouts, programs]);

  const activeWorkout = useMemo(
    () => (targetWorkoutId != null ? workouts.find((w) => w.id === targetWorkoutId) ?? null : null),
    [workouts, targetWorkoutId],
  );

  const activeExerciseSet = useMemo(() => {
    if (!dockOpen) return null;
    if (activeWorkout) return new Set(activeWorkout.exerciseIds);
    return new Set(draftQueue.map((i) => i.exerciseId));
  }, [dockOpen, activeWorkout, draftQueue]);

  const missingCount = useMemo(
    () => exercises.filter((e) => !parseYouTubeId(e.videoUrl)).length,
    [exercises],
  );

  const bulkFind = () => {
    const t = toast.loading(`Searching YouTube for ${Math.min(missingCount, 40)} exercise${missingCount === 1 ? "" : "s"}…`);
    startBulk(async () => {
      const res = await bulkFindExerciseVideosAction();
      toast.dismiss(t);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.found === 0) toast.info("No new videos found this run.");
      else toast.success(`Added ${res.found} video${res.found === 1 ? "" : "s"}${res.remaining > 0 ? ` — ${res.remaining} still missing (run again to continue).` : "."}`);
      router.refresh();
    });
  };

  const [activeCat, setActiveCat] = useState<string>("All");

  // Categories with counts, most-populated first (for the filter chips).
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of exercises) {
      const c = (e.category || "Uncategorised").trim() || "Uncategorised";
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [exercises]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return exercises.filter((e) => {
      const cat = (e.category || "Uncategorised").trim() || "Uncategorised";
      if (activeCat !== "All" && cat !== activeCat) return false;
      if (!query) return true;
      return (
        e.name.toLowerCase().includes(query) ||
        cat.toLowerCase().includes(query) ||
        e.muscleGroups.some((m) => m.toLowerCase().includes(query))
      );
    });
  }, [exercises, q, activeCat]);

  // Group the filtered exercises under their category (alphabetical headings).
  const groups = useMemo(() => {
    const m = new Map<string, ExerciseLibRow[]>();
    for (const e of filtered) {
      const c = (e.category || "Uncategorised").trim() || "Uncategorised";
      const arr = m.get(c);
      if (arr) arr.push(e);
      else m.set(c, [e]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  // Optimistic toggle into an existing standalone workout.
  const toggleInWorkout = async (workoutId: number, exercise: ExerciseLibRow, section: Section = "workout") => {
    const prev = workouts;
    const target = workouts.find((w) => w.id === workoutId);
    if (!target) return;
    const alreadyIn = target.exerciseIds.includes(exercise.id);
    setWorkouts((list) =>
      list.map((w) =>
        w.id !== workoutId
          ? w
          : {
              ...w,
              exerciseCount: Math.max(0, w.exerciseCount + (alreadyIn ? -1 : 1)),
              exerciseIds: alreadyIn
                ? w.exerciseIds.filter((id) => id !== exercise.id)
                : [...w.exerciseIds, exercise.id],
            },
      ),
    );
    const res = await toggleExerciseInWorkoutAction({
      workoutId,
      exerciseId: exercise.id,
      section,
    });
    if (!res.ok) {
      setWorkouts(prev);
      toast.error(res.error);
      return;
    }
    setWorkouts((list) =>
      list.map((w) =>
        w.id === res.workoutId
          ? { ...w, exerciseCount: res.exerciseCount, exerciseIds: res.exerciseIds }
          : w,
      ),
    );
    toast.success(
      res.added
        ? `Added ${exercise.name} to ${res.workoutName}`
        : `Removed ${exercise.name} from ${res.workoutName}`,
    );
  };

  // Optimistic toggle into a workout program day.
  const toggleInProgramDay = async (
    programId: number,
    dayId: number | null,
    exercise: ExerciseLibRow,
    section: Section = "workout",
  ) => {
    const prev = programs;
    if (dayId != null) {
      setPrograms((list) =>
        list.map((p) =>
          p.id !== programId
            ? p
            : {
                ...p,
                days: p.days.map((d) => {
                  if (d.id !== dayId) return d;
                  const exists = d.exerciseIds.includes(exercise.id);
                  return {
                    ...d,
                    exerciseIds: exists
                      ? d.exerciseIds.filter((id) => id !== exercise.id)
                      : [...d.exerciseIds, exercise.id],
                  };
                }),
              },
        ),
      );
    }
    const res = await toggleExerciseInProgramDayAction({
      programId,
      dayId,
      exerciseId: exercise.id,
      section,
    });
    if (!res.ok) {
      setPrograms(prev);
      toast.error(res.error);
      return;
    }
    setPrograms((list) =>
      list.map((p) => {
        if (p.id !== res.programId) return p;
        const hasDay = p.days.some((d) => d.id === res.dayId);
        const days = hasDay
          ? p.days.map((d) => (d.id === res.dayId ? { ...d, exerciseIds: res.exerciseIds } : d))
          : [...p.days, { id: res.dayId, week: res.week, name: res.dayName, exerciseIds: res.exerciseIds }];
        return { ...p, days };
      }),
    );
    toast.success(
      res.added
        ? `Added ${exercise.name} to ${res.programTitle} · ${res.dayName}`
        : `Removed ${exercise.name} from ${res.programTitle} · ${res.dayName}`,
    );
  };

  // Create a new workout (optionally seeded with one exercise from the row popover).
  const createWorkoutWithExercise = async (name: string, exercise?: ExerciseLibRow): Promise<WorkoutTarget | null> => {
    const res = await quickCreateWorkoutAction({
      name: name.trim(),
      items: exercise ? [{ exerciseId: exercise.id, section: "workout" }] : [],
    });
    if (!res.ok) {
      toast.error(res.error);
      return null;
    }
    setWorkouts((list) => [res.workout, ...list]);
    toast.success(
      exercise
        ? `Created "${res.workout.name}" with ${exercise.name}`
        : `Created workout "${res.workout.name}"`,
    );
    return res.workout;
  };

  const openPopoverFor = (exercise: ExerciseLibRow, btn: HTMLButtonElement) => {
    if (popover?.exercise.id === exercise.id) {
      setPopover(null);
      return;
    }
    const rect = btn.getBoundingClientRect();
    const popWidth = 310;
    const estHeight = 360;
    const placeAbove = rect.bottom + estHeight > window.innerHeight - 16 && rect.top > estHeight;
    const left = Math.max(12, Math.min(rect.right - popWidth, window.innerWidth - popWidth - 12));
    const top = placeAbove ? rect.top - 8 : rect.bottom + 8;
    setPopover({ exercise, top, left, placeAbove });
  };

  const handleRowPlusClick = (exercise: ExerciseLibRow, btn: HTMLButtonElement) => {
    if (dockOpen) {
      // Quick-build playlist mode: one tap adds/removes straight into the active workout!
      if (activeWorkout) {
        void toggleInWorkout(activeWorkout.id, exercise, draftSection);
      } else {
        setDraftQueue((prev) => {
          const exists = prev.some((i) => i.exerciseId === exercise.id);
          if (exists) {
            return prev.filter((i) => i.exerciseId !== exercise.id);
          }
          return [...prev, { exerciseId: exercise.id, name: exercise.name, section: draftSection }];
        });
      }
      return;
    }
    openPopoverFor(exercise, btn);
  };

  const openQuickWorkoutDock = () => {
    setPopover(null);
    setTargetWorkoutId(null);
    setDockOpen(true);
    setDockExpanded(false);
  };

  const saveDraftWorkout = (openAfter: boolean) => {
    const cleanName = draftName.trim();
    if (!cleanName) {
      toast.error("Name your workout first.");
      return;
    }
    startSaveDraft(async () => {
      const res = await quickCreateWorkoutAction({
        name: cleanName,
        items: draftQueue.map((i) => ({ exerciseId: i.exerciseId, section: i.section })),
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setWorkouts((list) => [res.workout, ...list]);
      setDraftQueue([]);
      setDraftName("");
      toast.success(
        `Saved "${res.workout.name}" (${res.workout.exerciseCount} exercise${res.workout.exerciseCount === 1 ? "" : "s"}).`,
      );
      if (openAfter) {
        router.push(`/workout/workouts/${res.workout.id}`);
      } else {
        setTargetWorkoutId(res.workout.id);
        router.refresh();
      }
    });
  };

  const dockCount = activeWorkout ? activeWorkout.exerciseCount : draftQueue.length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: dockOpen ? 104 : 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
          {exercises.length} exercise{exercises.length === 1 ? "" : "s"}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ position: "relative", width: 240 }}>
            <Search size={15} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-tertiary)" }} />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search exercises…" style={{ paddingLeft: 32 }} />
          </div>
          {missingCount > 0 && (
            <Button variant="ghost" onClick={bulkFind} disabled={bulking} title="Find a YouTube how-to video for every exercise that doesn't have one">
              <Sparkles size={15} /> {bulking ? "Finding…" : `Auto-find ${missingCount} video${missingCount === 1 ? "" : "s"}`}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => setVoiceOpen(true)}
            title="Speak or type a brief to build a workout from your exercise library"
          >
            <Mic size={15} /> Speak workout
          </Button>
          <Button
            variant={dockOpen ? "secondary" : "outline"}
            onClick={() => (dockOpen ? setDockOpen(false) : openQuickWorkoutDock())}
          >
            <ListPlus size={15} /> {dockOpen ? "Building workout…" : "Quick workout"}
          </Button>
          <Button onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus size={15} /> Add exercise
          </Button>
        </div>
      </div>

      {/* Category filter chips */}
      <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
        <CatChip label="All" count={exercises.length} active={activeCat === "All"} onClick={() => setActiveCat("All")} />
        {categories.map(([cat, n]) => (
          <CatChip key={cat} label={cat} count={n} active={activeCat === cat} onClick={() => setActiveCat(cat)} />
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Dumbbell size={32} strokeWidth={1.4} />}
          title={exercises.length === 0 ? "No exercises yet" : "No matches"}
          message={
            exercises.length === 0
              ? "Click Add exercise to build your library."
              : "No exercises match your search."
          }
        />
      ) : (
        <RevealGroup immediate style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {groups.map(([cat, items]) => (
            <Reveal key={cat}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{cat}</h3>
                  <span style={{ fontSize: 11, color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>{items.length}</span>
                </div>
                <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", overflow: "hidden" }}>
                  <div style={{ overflowX: "auto" }}>
                    <div style={{ minWidth: 680 }}>
                      <div style={{ ...row, ...headRow }}>
                        <div>Exercise</div>
                        <div>Equipment</div>
                        <div>Muscle groups</div>
                        <div style={{ textAlign: "right" }}>Actions</div>
                      </div>
                      {items.map((e) => {
                        const savedCount = membershipCountByExercise.get(e.id) ?? 0;
                        const isAdded = dockOpen
                          ? Boolean(activeExerciseSet?.has(e.id))
                          : savedCount > 0;
                        const addTitle = dockOpen
                          ? isAdded
                            ? `Remove from ${activeWorkout ? activeWorkout.name : draftName.trim() || "new workout"}`
                            : `Add to ${activeWorkout ? activeWorkout.name : draftName.trim() || "new workout"}`
                          : savedCount > 0
                            ? `In ${savedCount} workout/program target${savedCount === 1 ? "" : "s"} — click to manage`
                            : "Add to a workout or program";
                        return (
                          <div key={e.id} style={row}>
                            <button onClick={() => { setEditing(e); setOpen(true); }} style={{ display: "flex", alignItems: "center", gap: 8, textAlign: "left", background: "transparent", border: "none", cursor: "pointer", padding: 0, minWidth: 0 }}>
                              {parseYouTubeId(e.videoUrl) && (
                                <span title="Has video" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: 5, background: "#ff000018", color: "#ff3b30", flexShrink: 0 }}>
                                  <Play size={11} fill="currentColor" />
                                </span>
                              )}
                              <span style={{ fontSize: 14, color: "var(--text-primary)", fontWeight: 500 }}>{e.name}</span>
                            </button>
                            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{e.equipment || "—"}</div>
                            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                              {e.muscleGroups.length === 0 ? (
                                <span style={{ color: "var(--text-tertiary)", fontSize: 12.5 }}>—</span>
                              ) : (
                                e.muscleGroups.slice(0, 4).map((m) => (
                                  <span key={m} style={{ fontSize: 10.5, padding: "2px 8px", borderRadius: 5, background: "var(--surface-2)", color: "var(--text-secondary)", fontFamily: "var(--font-mono), monospace" }}>
                                    {m}
                                  </span>
                                ))
                              )}
                            </div>
                            <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
                              <button
                                type="button"
                                className={`ex-add-btn${isAdded ? " ex-add-btn--added" : ""}`}
                                aria-label={addTitle}
                                aria-pressed={isAdded}
                                title={addTitle}
                                onClick={(ev) => handleRowPlusClick(e, ev.currentTarget)}
                              >
                                {isAdded ? <Check size={14} strokeWidth={2.6} /> : <Plus size={14} strokeWidth={2.2} />}
                              </button>
                              <button onClick={() => { setEditing(e); setOpen(true); }} aria-label="Edit" style={iconBtn}>
                                <Pencil size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </Reveal>
          ))}
        </RevealGroup>
      )}

      {/* Spotify-style per-row "Add to workout or program" popover */}
      {popover && (
        <PlaylistPopover
          anchor={popover}
          workouts={workouts}
          programs={programs}
          onClose={() => setPopover(null)}
          onToggleWorkout={(wid) => void toggleInWorkout(wid, popover.exercise)}
          onToggleProgramDay={(pid, did) => void toggleInProgramDay(pid, did, popover.exercise)}
          onCreateWorkout={async (name) => {
            const created = await createWorkoutWithExercise(name, popover.exercise);
            return Boolean(created);
          }}
          onStartQuickBuild={(wId) => {
            setPopover(null);
            setTargetWorkoutId(wId);
            setDockOpen(true);
            setDockExpanded(false);
          }}
        />
      )}

      {/* Floating Quick Workout Builder dock */}
      {dockOpen && (
        <div
          className="ex-dock"
          style={{
            position: "fixed",
            left: "50%",
            bottom: 20,
            transform: "translateX(-50%)",
            width: "min(760px, calc(100vw - 32px))",
            zIndex: 60,
            borderRadius: 14,
            border: "1px solid var(--field-border)",
            background: "var(--surface-1)",
            boxShadow: "0 18px 50px rgba(0,0,0,0.42)",
            overflow: "hidden",
          }}
        >
          {dockExpanded && (
            <div
              style={{
                maxHeight: 220,
                overflowY: "auto",
                borderBottom: "1px solid var(--hairline)",
                padding: "10px 14px",
                background: "var(--surface-2)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              {activeWorkout ? (
                activeWorkout.exerciseIds.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", padding: "4px 0" }}>
                    No exercises yet — tap + beside any exercise above.
                  </div>
                ) : (
                  activeWorkout.exerciseIds.map((exId, idx) => {
                    const ex = exerciseById.get(exId);
                    return (
                      <div key={exId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
                        <span style={{ color: "var(--text-primary)" }}>
                          <span style={{ color: "var(--text-tertiary)", marginRight: 8, fontFamily: "var(--font-mono), monospace", fontSize: 11 }}>{idx + 1}.</span>
                          {ex?.name ?? `Exercise #${exId}`}
                        </span>
                        {ex && (
                          <button
                            type="button"
                            onClick={() => void toggleInWorkout(activeWorkout.id, ex)}
                            aria-label={`Remove ${ex.name}`}
                            style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: 4 }}
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })
                )
              ) : draftQueue.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", padding: "4px 0" }}>
                  No exercises added yet — tap + beside any exercise above.
                </div>
              ) : (
                draftQueue.map((item, idx) => (
                  <div key={item.exerciseId} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
                    <span style={{ color: "var(--text-primary)" }}>
                      <span style={{ color: "var(--text-tertiary)", marginRight: 8, fontFamily: "var(--font-mono), monospace", fontSize: 11 }}>{idx + 1}.</span>
                      {item.name}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 11, color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>{item.section}</span>
                      <button
                        type="button"
                        onClick={() => setDraftQueue((q) => q.filter((i) => i.exerciseId !== item.exerciseId))}
                        aria-label={`Remove ${item.name}`}
                        style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: 4 }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          <div style={{ padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <select
              aria-label="Target workout"
              value={targetWorkoutId == null ? "__new__" : String(targetWorkoutId)}
              onChange={(e) => {
                const v = e.target.value;
                setTargetWorkoutId(v === "__new__" ? null : Number(v));
              }}
              style={{
                background: "var(--surface-2)",
                border: "1px solid var(--hairline)",
                borderRadius: 8,
                padding: "7px 10px",
                color: "var(--text-primary)",
                fontSize: 12.5,
                fontFamily: "inherit",
                maxWidth: 180,
              }}
            >
              <option value="__new__">+ New workout</option>
              {workouts.map((w) => (
                <option key={w.id} value={String(w.id)}>
                  {w.name} ({w.exerciseCount})
                </option>
              ))}
            </select>

            {activeWorkout == null && (
              <Input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draftName.trim()) {
                    e.preventDefault();
                    saveDraftWorkout(false);
                  }
                }}
                placeholder="Workout name (e.g. Upper Body Push)…"
                autoFocus
                style={{ flex: "1 1 180px", padding: "8px 12px", fontSize: 13.5 }}
              />
            )}

            <select
              aria-label="Section for added exercises"
              value={draftSection}
              onChange={(e) => setDraftSection(e.target.value as Section)}
              style={{
                background: "var(--surface-2)",
                border: "1px solid var(--hairline)",
                borderRadius: 8,
                padding: "7px 9px",
                color: "var(--text-secondary)",
                fontSize: 12,
                fontFamily: "inherit",
              }}
            >
              {SECTION_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setDockExpanded((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "6px 10px",
                borderRadius: 999,
                border: "1px solid var(--hairline)",
                background: dockCount > 0 ? "color-mix(in srgb, var(--success) 16%, transparent)" : "var(--surface-2)",
                color: dockCount > 0 ? "var(--success)" : "var(--text-secondary)",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <span>{dockCount} {dockCount === 1 ? "exercise" : "exercises"}</span>
              {dockExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            </button>

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
              {activeWorkout ? (
                <Link href={`/workout/workouts/${activeWorkout.id}`}>
                  <Button size="sm">
                    Open workout <ArrowUpRight size={13} />
                  </Button>
                </Link>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={savingDraft || !draftName.trim()}
                    onClick={() => saveDraftWorkout(false)}
                  >
                    {savingDraft ? "Saving…" : "Save"}
                  </Button>
                  <Button
                    size="sm"
                    disabled={savingDraft || !draftName.trim()}
                    onClick={() => saveDraftWorkout(true)}
                  >
                    Save & edit
                  </Button>
                </>
              )}
              <button
                type="button"
                onClick={() => setDockOpen(false)}
                aria-label="Close quick workout builder"
                style={{ ...iconBtn, width: 28, height: 28, border: "none" }}
              >
                <X size={15} />
              </button>
            </div>
          </div>
          {dockCount === 0 && (
            <div style={{ padding: "0 14px 10px", fontSize: 11.5, color: "var(--text-tertiary)" }}>
              Tap the <strong style={{ color: "var(--text-secondary)" }}>+</strong> button beside any exercise to add it straight into this workout.
            </div>
          )}
        </div>
      )}

      <ExerciseSheet
        open={open}
        editing={editing}
        onClose={() => setOpen(false)}
        onSaved={() => { setOpen(false); router.refresh(); }}
      />

      <VoiceWorkoutModal
        open={voiceOpen}
        onOpenChange={setVoiceOpen}
        exercises={exercises}
        onSavedWorkout={(w) => setWorkouts((list) => [w, ...list])}
      />
    </div>
  );
}

function PlaylistPopover({
  anchor,
  workouts,
  programs,
  onClose,
  onToggleWorkout,
  onToggleProgramDay,
  onCreateWorkout,
  onStartQuickBuild,
}: {
  anchor: PopoverAnchor;
  workouts: WorkoutTarget[];
  programs: ProgramTarget[];
  onClose: () => void;
  onToggleWorkout: (workoutId: number) => void;
  onToggleProgramDay: (programId: number, dayId: number | null) => void;
  onCreateWorkout: (name: string) => Promise<boolean>;
  onStartQuickBuild: (workoutId: number | null) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [busyCreate, setBusyCreate] = useState(false);
  const [expandedProgId, setExpandedProgId] = useState<number | null>(
    programs.length === 1 ? programs[0].id : null,
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    const t = window.setTimeout(() => document.addEventListener("mousedown", onClick), 0);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(t);
      document.removeEventListener("mousedown", onClick);
    };
  }, [onClose]);

  const q = filter.trim().toLowerCase();
  const visibleWorkouts = useMemo(
    () => (q ? workouts.filter((w) => w.name.toLowerCase().includes(q)) : workouts),
    [workouts, q],
  );
  const visiblePrograms = useMemo(
    () =>
      q
        ? programs.filter(
            (p) =>
              p.title.toLowerCase().includes(q) ||
              p.days.some((d) => d.name.toLowerCase().includes(q)),
          )
        : programs,
    [programs, q],
  );

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || busyCreate) return;
    setBusyCreate(true);
    const ok = await onCreateWorkout(newName.trim());
    setBusyCreate(false);
    if (ok) {
      setNewName("");
      setCreating(false);
    }
  };

  const exId = anchor.exercise.id;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Add ${anchor.exercise.name} to workout or program`}
      className="ex-popover"
      style={{
        position: "fixed",
        top: anchor.top,
        left: anchor.left,
        transform: anchor.placeAbove ? "translateY(-100%)" : undefined,
        transformOrigin: anchor.placeAbove ? "bottom right" : "top right",
        width: 310,
        maxHeight: "min(440px, calc(100vh - 32px))",
        display: "flex",
        flexDirection: "column",
        zIndex: 80,
        background: "var(--surface-1)",
        border: "1px solid var(--field-border)",
        borderRadius: 12,
        boxShadow: "0 16px 44px rgba(0,0,0,0.45)",
        overflow: "hidden",
      }}
    >
      <div style={{ padding: "10px 12px 8px", borderBottom: "1px solid var(--hairline)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            Add &ldquo;{anchor.exercise.name}&rdquo;
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: 2 }}>
            <X size={14} />
          </button>
        </div>
        <div style={{ position: "relative" }}>
          <Search size={13} style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: "var(--text-tertiary)" }} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Find a workout or program…"
            autoFocus
            style={{
              width: "100%",
              background: "var(--surface-2)",
              border: "1px solid var(--hairline)",
              borderRadius: 8,
              padding: "7px 10px 7px 28px",
              color: "var(--text-primary)",
              fontSize: 12.5,
              outline: "none",
              fontFamily: "inherit",
            }}
          />
        </div>
      </div>

      <div style={{ overflowY: "auto", padding: 6, display: "flex", flexDirection: "column", gap: 2 }}>
        {/* Inline "+ New workout" quick creator */}
        {creating ? (
          <form onSubmit={submitCreate} style={{ display: "flex", gap: 6, padding: "4px 4px 6px" }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New workout name…"
              autoFocus
              style={{
                flex: 1,
                minWidth: 0,
                background: "var(--field-bg)",
                border: "1px solid var(--accent)",
                borderRadius: 8,
                padding: "6px 10px",
                color: "var(--text-primary)",
                fontSize: 12.5,
                outline: "none",
                fontFamily: "inherit",
              }}
            />
            <Button size="sm" type="submit" disabled={busyCreate || !newName.trim()}>
              {busyCreate ? "…" : "Add"}
            </Button>
          </form>
        ) : (
          <button
            type="button"
            className="ex-popover-item"
            onClick={() => setCreating(true)}
            style={{ fontWeight: 500 }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span style={{ width: 22, height: 22, borderRadius: 6, background: "var(--accent-soft)", color: "var(--accent-ink)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <Plus size={13} />
              </span>
              <span>New workout</span>
            </span>
          </button>
        )}

        {/* Standalone workouts */}
        <div style={popSectionLabel}>Workouts</div>
        {visibleWorkouts.length === 0 ? (
          <div style={{ padding: "6px 10px", fontSize: 12, color: "var(--text-tertiary)" }}>
            {workouts.length === 0 ? "No workouts yet — create one above." : "No matching workouts."}
          </div>
        ) : (
          visibleWorkouts.map((w) => {
            const added = w.exerciseIds.includes(exId);
            return (
              <div key={w.id} style={{ display: "flex", alignItems: "center", gap: 2 }}>
                <button
                  type="button"
                  className="ex-popover-item"
                  onClick={() => onToggleWorkout(w.id)}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis" }}>{w.name}</span>
                    <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                      {w.exerciseCount} exercise{w.exerciseCount === 1 ? "" : "s"}
                    </span>
                  </span>
                  <CheckCircle checked={added} />
                </button>
                <button
                  type="button"
                  onClick={() => onStartQuickBuild(w.id)}
                  title={`Keep adding exercises to ${w.name}`}
                  style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: "6px 6px", borderRadius: 6 }}
                >
                  <ListPlus size={13} />
                </button>
              </div>
            );
          })
        )}

        {/* Workout programs & days */}
        <div style={{ ...popSectionLabel, marginTop: 6 }}>Programs</div>
        {visiblePrograms.length === 0 ? (
          <div style={{ padding: "6px 10px", fontSize: 12, color: "var(--text-tertiary)" }}>
            {programs.length === 0 ? "No active programs yet." : "No matching programs."}
          </div>
        ) : (
          visiblePrograms.map((p) => {
            const isExpanded = expandedProgId === p.id || Boolean(q);
            const inProgram = p.days.some((d) => d.exerciseIds.includes(exId));
            return (
              <div key={p.id}>
                <button
                  type="button"
                  className="ex-popover-item"
                  onClick={() => {
                    if (p.days.length === 0) {
                      onToggleProgramDay(p.id, null);
                    } else {
                      setExpandedProgId((cur) => (cur === p.id ? null : p.id));
                    }
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                    {p.days.length > 0 ? (
                      isExpanded ? <ChevronDown size={13} style={{ flexShrink: 0, color: "var(--text-tertiary)" }} /> : <ChevronRight size={13} style={{ flexShrink: 0, color: "var(--text-tertiary)" }} />
                    ) : (
                      <Plus size={13} style={{ flexShrink: 0, color: "var(--text-tertiary)" }} />
                    )}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {p.title}
                    </span>
                  </span>
                  {p.days.length === 0 ? (
                    <span style={{ fontSize: 11, color: "var(--text-tertiary)", flexShrink: 0 }}>+ Day 1</span>
                  ) : inProgram ? (
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: "var(--success)", flexShrink: 0 }} title="Added to at least one day" />
                  ) : (
                    <span style={{ fontSize: 11, color: "var(--text-tertiary)", flexShrink: 0 }}>{p.days.length}d</span>
                  )}
                </button>
                {isExpanded && p.days.length > 0 && (
                  <div style={{ paddingLeft: 18, display: "flex", flexDirection: "column", gap: 1 }}>
                    {p.days.map((d) => {
                      const added = d.exerciseIds.includes(exId);
                      const multiWeek = p.days.some((x) => x.week > 1);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          className="ex-popover-item"
                          onClick={() => onToggleProgramDay(p.id, d.id)}
                          style={{ padding: "6px 10px", fontSize: 12.5 }}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text-secondary)" }}>
                            {multiWeek ? `W${d.week} · ` : ""}{d.name}
                          </span>
                          <CheckCircle checked={added} />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function CheckCircle({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        width: 20,
        height: 20,
        borderRadius: 999,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        border: checked ? "1.5px solid var(--success)" : "1.5px solid var(--field-border)",
        background: checked ? "var(--success)" : "transparent",
        color: checked ? "#06140c" : "var(--text-tertiary)",
        transition: "background-color 140ms ease, border-color 140ms ease",
      }}
    >
      {checked ? <Check size={12} strokeWidth={2.8} /> : <Plus size={11} strokeWidth={2.2} />}
    </span>
  );
}

function ExerciseSheet({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: ExerciseLibRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, start] = useTransition();
  const [finding, startFind] = useTransition();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [muscles, setMuscles] = useState("");
  const [equipment, setEquipment] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [instructions, setInstructions] = useState("");

  const [seed, setSeed] = useState<number | "new" | null>(null);
  const key = editing ? editing.id : "new";
  if (open && seed !== key) {
    setSeed(key);
    setName(editing?.name ?? "");
    setCategory(editing?.category ?? "");
    setMuscles((editing?.muscleGroups ?? []).join(", "));
    setEquipment(editing?.equipment ?? "");
    setVideoUrl(editing?.videoUrl ?? "");
    setImageUrl(editing?.imageUrl ?? "");
    setInstructions(editing?.instructions ?? "");
  }
  if (!open && seed !== null) setSeed(null);

  const submit = () => {
    if (!name.trim()) return toast.error("Give the exercise a name.");
    start(async () => {
      const res = await saveExerciseAction({
        id: editing?.id,
        name,
        category: category || null,
        muscleGroups: muscles.split(",").map((m) => m.trim()).filter(Boolean),
        equipment: equipment || null,
        videoUrl: videoUrl || null,
        imageUrl: imageUrl || null,
        instructions: instructions || null,
      });
      if (res.ok) {
        toast.success(editing ? "Exercise updated." : "Exercise added.");
        onSaved();
      } else toast.error(res.error);
    });
  };

  const autoFind = () => {
    if (!name.trim()) return toast.error("Enter the exercise name first.");
    startFind(async () => {
      const res = await findExerciseVideoAction(name.trim());
      if (res.ok) {
        setVideoUrl(res.url);
        toast.success(`Found: ${res.title}${res.channel ? ` — ${res.channel}` : ""}`);
      } else {
        toast.error(res.error);
      }
    });
  };

  const videoId = parseYouTubeId(videoUrl);

  const remove = () => {
    if (!editing) return;
    start(async () => {
      await deleteExerciseAction(editing.id);
      toast.success("Exercise deleted.");
      onSaved();
    });
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={editing ? "Edit exercise" : "Add exercise"} width={460}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <Label htmlFor="ex-name" srOnly>Name</Label>
            <Input id="ex-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoFocus />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <Label htmlFor="ex-cat" srOnly>Category</Label>
              <Input id="ex-cat" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" />
            </div>
            <div>
              <Label htmlFor="ex-equip" srOnly>Equipment</Label>
              <Input id="ex-equip" value={equipment} onChange={(e) => setEquipment(e.target.value)} placeholder="Equipment" />
            </div>
          </div>
          <div>
            <Label htmlFor="ex-muscles" srOnly>Muscle groups</Label>
            <Input id="ex-muscles" value={muscles} onChange={(e) => setMuscles(e.target.value)} placeholder="Muscle groups (comma separated)" />
            <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 4 }}>Used to compute total volume sets in programs.</div>
          </div>
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Label htmlFor="ex-video">Video</Label>
              <button
                type="button"
                onClick={autoFind}
                disabled={finding || !name.trim()}
                style={{
                  display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 600,
                  padding: "4px 9px", borderRadius: 6, cursor: name.trim() ? "pointer" : "not-allowed",
                  border: "1px solid var(--hairline)", background: "var(--surface-2)", color: "var(--text-secondary)",
                  opacity: finding ? 0.6 : 1,
                }}
              >
                <Sparkles size={12} /> {finding ? "Searching…" : "Auto-find on YouTube"}
              </button>
            </div>
            {videoId && (
              <div style={{ marginTop: 8, marginBottom: 8, position: "relative", width: "100%", paddingTop: "56.25%", borderRadius: "var(--radius)", overflow: "hidden", border: "1px solid var(--hairline)", background: "#000" }}>
                <iframe
                  src={youtubeEmbedUrl(videoId)}
                  title="Exercise video preview"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: "none" }}
                />
              </div>
            )}
            <Input id="ex-video" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="Paste a YouTube link, or use Auto-find" />
            <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 4 }}>
              {videoId ? "YouTube video will embed in the exercise." : "Paste any YouTube link and it embeds automatically."}
            </div>
          </div>
          <div>
            <Label htmlFor="ex-image" srOnly>Image URL</Label>
            <Input id="ex-image" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="Image URL" />
          </div>
          <div>
            <Label htmlFor="ex-instr" srOnly>Instructions</Label>
            <Textarea id="ex-instr" value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={3} placeholder="Instructions" />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 4 }}>
            {editing ? (
              <Button variant="ghost" onClick={remove} disabled={pending} aria-label="Delete exercise">
                <Trash2 size={14} />
              </Button>
            ) : (
              <span />
            )}
            <div style={{ display: "flex", gap: 10 }}>
              <Button variant="ghost" onClick={onClose} disabled={pending}>Cancel</Button>
              <Button onClick={submit} disabled={pending}>{pending ? "Saving…" : editing ? "Save" : "Add exercise"}</Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CatChip({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 11px", borderRadius: 999,
        fontSize: 12.5, fontWeight: active ? 600 : 500, cursor: "pointer",
        border: `1px solid ${active ? "var(--accent)" : "var(--hairline)"}`,
        background: active ? "color-mix(in srgb, var(--accent) 15%, transparent)" : "transparent",
        color: active ? "var(--accent)" : "var(--text-secondary)",
      }}
    >
      {label}
      <span style={{ fontSize: 10.5, opacity: 0.75, fontFamily: "var(--font-mono), monospace" }}>{count}</span>
    </button>
  );
}

const popSectionLabel: React.CSSProperties = {
  padding: "6px 10px 3px",
  fontSize: 10.5,
  textTransform: "uppercase",
  letterSpacing: "0.07em",
  color: "var(--text-tertiary)",
  fontFamily: "var(--font-mono), monospace",
};
const row: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1.6fr 1fr 1.6fr 0.7fr",
  gap: 12,
  padding: "11px 16px",
  borderBottom: "1px solid var(--hairline)",
  alignItems: "center",
  fontSize: 13,
};
const headRow: React.CSSProperties = {
  background: "var(--surface-1)",
  fontSize: 10.5,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--text-tertiary)",
  fontFamily: "var(--font-mono), monospace",
};
const iconBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 30,
  height: 30,
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "transparent",
  color: "var(--text-secondary)",
  cursor: "pointer",
};
