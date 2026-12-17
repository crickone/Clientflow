"use client";

import { ExerciseColumnHeads } from "@/components/workout/ExerciseColumnHeads";
import { useDraft } from "@/components/workout/useDraft";
import { DraftNotice, DraftSaved } from "@/components/workout/DraftNotice";
import { useCallback, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronDown, Copy, Link2, ListChecks, Play, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/DropdownMenu";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { Tooltip } from "@/components/ui/Tooltip";
import { ExercisePreviewModal } from "@/components/workout/ExercisePreviewModal";
import { saveProgramAction } from "@/app/workout/actions";
import {
  BLOCK_TYPE_LABEL,
  CARDIO_MODALITY_LABEL,
  CIRCUIT_MODE_LABEL,
  blankDay,
  blankExercise,
  copyWeek,
  dayVolume,
  MAX_LOAD_LENGTH,
  normaliseWeeks,
  PROGRAM_LIMITS,
  SECTIONS,
  weekCount,
  type BlockType,
  type CardioModality,
  type CircuitMode,
  type ExerciseInput,
  type ProgramInput,
  type Section,
  type WorkoutDayInput,
} from "@/lib/workoutModel";
import type { ExerciseLibRow } from "@/lib/exerciseLibrary";
import { groupLabels, groupName, groupSize, searchExercises } from "@/lib/workoutGroupsModel";
import { exerciseHasVideo } from "@/lib/youtube";


export function DetailedBuilder({ initial, exercises, draftKey }: { initial: ProgramInput; exercises: ExerciseLibRow[]; draftKey?: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [program, setProgram] = useState<ProgramInput>(() => withDays({ ...initial, days: normaliseWeeks(initial.days) }));
  // dayIdx indexes the flat program.days; the selected week is that day's week.
  const [dayIdx, setDayIdx] = useState(0);
  const [tagsText, setTagsText] = useState(initial.tags.join(", "));
  const [focused, setFocused] = useState<number | null>(null); // flat exercise index in the active day
  const [preview, setPreview] = useState<ExerciseLibRow | null>(null);
  const [saving, start] = useTransition();

  // Lines "Build from this file" could not place in the program. Kept with
  // the draft until dismissed; never saved with the program.
  const [unplaced, setUnplaced] = useState<string[]>([]);
  // The file name when this draft came from "Build from this file", until dismissed.
  const [imported, setImported] = useState<string | null>(null);

  const applyDraft = useCallback((d: BuilderDraft) => {
    setProgram(withDays(d.program));
    setTagsText(d.tagsText);
    setUnplaced(Array.isArray(d.unplaced) ? d.unplaced.filter((u) => typeof u === "string") : []);
    setImported(typeof d.imported === "string" && d.imported ? d.imported : null);
  }, []);
  // `unplaced` and `imported` join the draft only while set, so an ordinary
  // draft keeps exactly its old shape.
  const draftValue: BuilderDraft = {
    program,
    tagsText,
    ...(unplaced.length ? { unplaced } : {}),
    ...(imported ? { imported } : {}),
  };
  const draft = useDraft<BuilderDraft>(draftKey ?? null, draftValue, applyDraft, normaliseDraft);

  const days = program.days;
  // The program always has a day (withDays), so `day` is always set.
  const idx = Math.max(0, Math.min(dayIdx, days.length - 1));
  const day = days[idx] ?? FALLBACK_DAY;
  const volume = dayVolume(day);

  // Weeks. `days` stays flat and ordered by week, so a week is a run of it.
  const week = day.week;
  const weeks = weekCount(days);
  const weekIdxs = days.flatMap((d, i) => (d.week === week ? [i] : []));
  const firstOfWeek = weekIdxs[0];
  const lastOfWeek = weekIdxs[weekIdxs.length - 1];
  const L = PROGRAM_LIMITS;
  const addDayBlock =
    weekIdxs.length >= L.maxDaysPerWeek
      ? `A week can have at most ${L.maxDaysPerWeek} days.`
      : days.length >= L.maxDays
        ? `A program can have at most ${L.maxDays} days.`
        : null;
  const emptyWeekBlock = days.length + 1 > L.maxDays ? `A program can have at most ${L.maxDays} days.` : null;
  const copyWeekBlock = days.length + weekIdxs.length > L.maxDays ? `Copying this week would pass ${L.maxDays} days.` : null;

  const mutateDay = (di: number, fn: (d: WorkoutDayInput) => WorkoutDayInput) =>
    setProgram((p) => ({ ...p, days: p.days.map((d, i) => (i === di ? fn(d) : d)) }));
  const setDay = (patch: Partial<WorkoutDayInput>) => mutateDay(idx, (d) => ({ ...d, ...patch }));
  const setExercise = (fi: number, patch: Partial<ExerciseInput>) =>
    mutateDay(idx, (d) => ({ ...d, exercises: d.exercises.map((e, j) => (j === fi ? { ...e, ...patch } : e)) }));

  const addDay = () => {
    if (addDayBlock) return;
    const at = lastOfWeek + 1;
    const fresh = blankDay(`Day ${weekIdxs.length + 1}`, week);
    setProgram((p) => ({ ...p, days: [...p.days.slice(0, at), fresh, ...p.days.slice(at)] }));
    setDayIdx(at);
  };
  const duplicateDay = () => {
    if (addDayBlock) return;
    const copy: WorkoutDayInput = JSON.parse(JSON.stringify({ ...day, id: undefined, name: `${day.name} (copy)` }));
    const at = lastOfWeek + 1;
    setProgram((p) => ({ ...p, days: [...p.days.slice(0, at), copy, ...p.days.slice(at)] }));
    setDayIdx(at);
  };
  // A week keeps at least one day; to drop the last one, remove the week.
  const removeDay = (di: number) => {
    if (weekIdxs.length <= 1 || !weekIdxs.includes(di)) return;
    setProgram((p) => ({ ...p, days: p.days.filter((_, i) => i !== di) }));
    if (di < idx) setDayIdx(idx - 1);
    else if (di === idx) setDayIdx(di === firstOfWeek ? di : di - 1);
  };
  const selectWeek = (w: number) => {
    const first = days.findIndex((d) => d.week === w);
    if (first >= 0) setDayIdx(first);
  };
  const addEmptyWeek = () => {
    if (emptyWeekBlock) return;
    setProgram((p) => ({ ...p, days: [...p.days, blankDay("Day 1", weeks + 1)] }));
    setDayIdx(days.length);
  };
  const addCopiedWeek = () => {
    if (copyWeekBlock) return;
    setProgram((p) => ({ ...p, days: copyWeek(p.days, week) }));
    setDayIdx(days.length);
  };
  const removeWeek = async () => {
    if (weeks <= 1) return;
    const exerciseCount = weekIdxs.reduce((n, i) => n + days[i].exercises.length, 0);
    const ok = await confirm({
      title: `Remove week ${week}?`,
      body: `Its ${weekIdxs.length} day${weekIdxs.length === 1 ? "" : "s"} and ${exerciseCount} exercise${exerciseCount === 1 ? "" : "s"} are removed. Later weeks move up one. Nothing is deleted until you save.`,
      confirmLabel: "Remove week",
      destructive: true,
    });
    if (!ok) return;
    const next = normaliseWeeks(days.filter((d) => d.week !== week));
    setProgram((p) => ({ ...p, days: next }));
    setDayIdx(Math.max(0, next.findIndex((d) => d.week === Math.min(week, weekCount(next)))));
  };
  const addExercise = (section: Section) => {
    setProgram((p) => ({
      ...p,
      days: p.days.map((d, i) => (i === idx ? { ...d, exercises: [...d.exercises, blankExercise(section)] } : d)),
    }));
    setFocused(day.exercises.length);
  };
  const removeExercise = (fi: number) =>
    mutateDay(idx, (d) => ({ ...d, exercises: d.exercises.filter((_, j) => j !== fi) }));

  const submit = (close: boolean) => {
    if (!program.title.trim()) return toast.error("Enter a program title.");
    start(async () => {
      const res = await saveProgramAction({
        ...program,
        tags: tagsText.split(",").map((t) => t.trim()).filter(Boolean),
      });
      if (res.ok) {
        draft.clear();
        toast.success("Program saved.");
        if (close) router.push("/workout");
        else router.replace(`/workout/${res.id}`);
        router.refresh();
      } else toast.error(res.error);
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {imported ? (
        <ImportNotice
          file={imported}
          lines={unplaced}
          onDismiss={() => {
            setImported(null);
            setUnplaced([]);
          }}
        />
      ) : (
        <>
          <DraftNotice restoredAt={draft.restoredAt} onDiscard={draft.discard} />
          {unplaced.length > 0 && <ImportNotice file={null} lines={unplaced} onDismiss={() => setUnplaced([])} />}
        </>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Button variant="ghost" size="icon" onClick={() => router.push("/workout")} aria-label="Back">
          <ArrowLeft size={16} />
        </Button>
        <h1 style={{ margin: 0, fontFamily: "var(--font-heading), sans-serif", fontSize: 24, textTransform: "uppercase" }}>
          {initial.id ? "Edit" : "Create a"} Program
        </h1>
      </div>

      {/* meta */}
      <div style={card}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          <div>
            <Label htmlFor="dp-title" srOnly>Program title *</Label>
            <Input
              id="dp-title"
              value={program.title === "New Program" ? "" : program.title}
              onChange={(e) => setProgram((p) => ({ ...p, title: e.target.value }))}
              placeholder="Program title *"
            />
          </div>
          <div>
            <Label htmlFor="dp-tags" srOnly>Tags</Label>
            <Input id="dp-tags" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="Tags (comma separated)" />
          </div>
        </div>
        <div>
          <Label htmlFor="dp-overview" srOnly>Program overview</Label>
          <Textarea id="dp-overview" value={program.summary ?? ""} onChange={(e) => setProgram((p) => ({ ...p, summary: e.target.value }))} rows={2} placeholder="Program overview" />
        </div>

        {/* weeks */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {weeks > 1 &&
            Array.from({ length: weeks }, (_, k) => k + 1).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => selectWeek(w)}
                aria-pressed={w === week}
                style={{ ...tabStyle(w === week), font: "inherit", fontSize: 13, color: w === week ? "var(--accent-ink)" : "var(--text-secondary)" }}
              >
                Week {w}
              </button>
            ))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Plus size={14} /> Add week <ChevronDown size={14} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                disabled={Boolean(emptyWeekBlock)}
                title={emptyWeekBlock ?? undefined}
                onSelect={addEmptyWeek}
                style={emptyWeekBlock ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                Empty week
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={Boolean(copyWeekBlock)}
                title={copyWeekBlock ?? undefined}
                onSelect={addCopiedWeek}
                style={copyWeekBlock ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                Copy of week {week}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {weeks > 1 && (
            <Button variant="ghost" size="sm" onClick={removeWeek}>
              <Trash2 size={14} /> Remove week {week}
            </Button>
          )}
        </div>

        {/* day tabs: the selected week's days */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {weekIdxs.map((i, n) => {
            const d = days[i];
            const active = i === idx;
            return (
              <div
                key={i}
                tabIndex={0}
                onClick={() => setDayIdx(i)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setDayIdx(i);
                  }
                }}
                style={tabStyle(active)}
              >
                <span style={{ fontSize: 13, color: active ? "var(--accent-ink)" : "var(--text-secondary)" }}>{d.name || `Day ${n + 1}`}</span>
                {weekIdxs.length > 1 && (
                  <button onClick={(e) => { e.stopPropagation(); removeDay(i); }} aria-label="Remove day" style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", display: "inline-flex" }}>
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
          <Button variant="outline" size="sm" onClick={addDay} disabled={Boolean(addDayBlock)} title={addDayBlock ?? undefined}>
            <Plus size={14} /> Add New Day
          </Button>
          <Button variant="ghost" size="sm" onClick={duplicateDay} disabled={Boolean(addDayBlock)} title={addDayBlock ?? undefined}>
            <Copy size={14} /> Duplicate Day
          </Button>
        </div>

        <div style={{ maxWidth: 420 }}>
          <Label htmlFor="day-name" srOnly>Day name *</Label>
          <Input id="day-name" value={day.name} onChange={(e) => setDay({ name: e.target.value })} placeholder="Day name *" />
        </div>

        {volume.length > 0 && (
          <div>
            <Label>Total volume sets</Label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
              {volume.map((v) => (
                <span key={v.group} style={{ fontSize: 12, padding: "3px 9px", borderRadius: 999, background: "rgba(34,197,94,0.12)", color: "#22c55e" }}>
                  {v.group} {v.sets}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* sections */}
      {SECTIONS.map((sec) => {
        const rows = day.exercises.map((ex, i) => ({ ex, i })).filter((x) => x.ex.section === sec.key);
        const labels = groupLabels(rows.map((r) => r.ex));
        return (
          <div key={sec.key} style={card}>
            <div style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-secondary)", fontFamily: "var(--font-mono), monospace" }}>
              {sec.label}
            </div>
            {rows.length === 0 && (
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>No exercises in this section yet.</div>
            )}
            {rows.length > 0 && (
              // Horizontal scroll on narrow screens instead of crushing the name
              // column (same pattern the *View list tables use — grep overflowX).
              // paddingBottom+marginBottom cancel out for layout (net-zero height
              // contribution below) but extend this scroll container's own clip
              // box downward, so the name-search dropdown (position:absolute,
              // up to ~240px tall) doesn't get cut off when it opens on the last
              // row — overflow-x:auto here forces overflow-y to compute as "auto"
              // too (an axis can't stay "visible" once the other isn't), which
              // would otherwise clip it.
              <div style={{ overflowX: "auto", paddingBottom: 260, marginBottom: -260 }}>
                <div style={{ minWidth: 740, display: "flex", flexDirection: "column", gap: 14 }}>
                  <ExerciseColumnHeads withLoad />
                  {rows.map(({ ex, i }, li) => (
                    <ExerciseRow
                      key={i}
                      letter={labels[li] ?? "•"}
                      canJoin={li > 0}
                      groupTag={groupTagAt(rows.map((r) => r.ex), li)}
                      ex={ex}
                      library={exercises}
                      focused={focused === i}
                      onFocus={() => setFocused(i)}
                      onBlur={() => setFocused((f) => (f === i ? null : f))}
                      onPatch={(patch) => setExercise(i, patch)}
                      onRemove={() => removeExercise(i)}
                      onPreview={setPreview}
                    />
                  ))}
                </div>
              </div>
            )}
            <div>
              <Button variant="ghost" size="sm" onClick={() => addExercise(sec.key)}>
                <Plus size={14} /> Add an Exercise
              </Button>
            </div>
          </div>
        );
      })}

      {/* instructions */}
      <div style={card}>
        <div>
          <Label htmlFor="day-instructions" srOnly>Instructions</Label>
          <Textarea id="day-instructions" value={day.instructions ?? ""} onChange={(e) => setDay({ instructions: e.target.value })} rows={3} placeholder="Instructions" />
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <DraftSaved savedAt={draft.savedAt} />
        <Button
          variant="ghost"
          onClick={() => {
            // Cancel means "throw this away", so it takes the draft with it.
            draft.clear();
            router.push("/workout");
          }}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button variant="outline" onClick={() => submit(false)} disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button onClick={() => submit(true)} disabled={saving}>
          Save &amp; Close
        </Button>
      </div>

      <ExercisePreviewModal exercise={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/** "Superset" or "Circuit" on the first exercise of a group, else null. */
function groupTagAt(rows: ExerciseInput[], li: number): string | null {
  if (rows[li].joined && li > 0) return null;
  if (!(li + 1 < rows.length && rows[li + 1].joined)) return null;
  return groupName(groupSize(rows, li));
}

function ExerciseRow({
  letter,
  canJoin,
  groupTag,
  ex,
  library,
  focused,
  onFocus,
  onBlur,
  onPatch,
  onRemove,
  onPreview,
}: {
  letter: string;
  canJoin: boolean;
  groupTag: string | null;
  ex: ExerciseInput;
  library: ExerciseLibRow[];
  focused: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onPatch: (patch: Partial<ExerciseInput>) => void;
  onRemove: () => void;
  onPreview: (lib: ExerciseLibRow) => void;
}) {
  const matches = useMemo(() => {
    const q = ex.name.trim().toLowerCase();
    if (!q) return [];
    return searchExercises(library, q, 7).filter((l) => l.name.toLowerCase() !== q).slice(0, 6);
  }, [ex.name, library]);
  const [showNotes, setShowNotes] = useState(Boolean(ex.notes));

  return (
    <div className="wbx-ex" data-joined={Boolean(ex.joined && canJoin)}>
      {canJoin && (
        <button
          type="button"
          className="wbx-join"
          data-on={Boolean(ex.joined)}
          onClick={() => onPatch({ joined: !ex.joined })}
          title={ex.joined ? "Unlink: do this on its own" : "Link to the exercise above: done back to back as a superset or circuit"}
        >
          <Link2 size={12} /> {ex.joined ? "Linked to the one above" : "Link to the one above"}
        </button>
      )}
      {groupTag && <span className="wbx-tag">{groupTag}: no rest between these, rest after the last</span>}
    <div style={{ border: "1px solid var(--hairline)", borderRadius: "var(--radius)", padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: "24px 1fr 70px 140px 170px 90px 30px", gap: 8, alignItems: "center" }}>
        <span style={{ fontFamily: "var(--font-mono), monospace", fontWeight: 600, color: "var(--text-tertiary)", textAlign: "center" }}>{letter}</span>
        <div style={{ position: "relative" }}>
          <Input
            value={ex.name}
            onChange={(e) => onPatch({ name: e.target.value, exerciseId: null })}
            onFocus={onFocus}
            onBlur={() => setTimeout(onBlur, 120)}
            placeholder="Exercise name…"
            style={{ height: 34 }}
          />
          {focused && matches.length > 0 && (
            <div style={dropdown}>
              {matches.map((m) => (
                <div
                  key={m.id}
                  role="option"
                  aria-selected={false}
                  className="pick-row"
                  style={dropItem}
                  // The whole row picks the exercise. onMouseDown + preventDefault
                  // keeps the name input focused (its onBlur would otherwise
                  // close this list before the pick lands).
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onPatch({ name: m.name, exerciseId: m.id, muscleGroups: m.muscleGroups });
                  }}
                >
                  <span style={{ minWidth: 0, flex: 1, overflow: "hidden" }}>
                    <span style={{ fontSize: 13, color: "var(--text-primary)" }}>{m.name}</span>
                    {m.muscleGroups.length > 0 && (
                      <span style={{ marginLeft: 8, fontSize: 11, color: "var(--text-tertiary)" }}>{m.muscleGroups.join(", ")}</span>
                    )}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                    {exerciseHasVideo(m) && (
                      <Tooltip label="Preview video">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Preview ${m.name}`}
                          // onMouseDown + preventDefault (not onClick): the name
                          // Input's onBlur fires on focus loss with a 120ms delay
                          // (see below) — preventing the default mousedown focus
                          // shift keeps the input focused, so `focused` never
                          // clears and this dropdown stays open. Same trick the
                          // Add button below already relied on.
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onPreview(m);
                          }}
                        >
                          <Play size={13} fill="currentColor" />
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <NumCell value={ex.sets} onChange={(v) => onPatch({ sets: v })} placeholder="Sets" />
        <Input value={ex.reps ?? ""} onChange={(e) => onPatch({ reps: e.target.value })} placeholder="Reps" style={{ height: 34 }} />
        <Input
          value={ex.load ?? ""}
          onChange={(e) => onPatch({ load: e.target.value })}
          placeholder="70% or RPE 8"
          aria-label="Load"
          maxLength={MAX_LOAD_LENGTH}
          style={{ height: 34 }}
        />
        <NumCell value={ex.restSeconds} onChange={(v) => onPatch({ restSeconds: v })} placeholder="Rest s" suffix="s" />
        <button onClick={onRemove} aria-label="Remove exercise" style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer" }}>
          <Trash2 size={14} />
        </button>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", paddingLeft: 32, alignItems: "center" }}>
        <div style={{ display: "inline-flex", borderRadius: 6, border: "1px solid var(--hairline)", overflow: "hidden" }}>
          {(["strength", "cardio", "circuit"] as BlockType[]).map((bt) => {
            const active = (ex.blockType ?? "strength") === bt;
            return (
              <button
                key={bt}
                type="button"
                onClick={() => onPatch({ blockType: bt })}
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  border: "none",
                  cursor: "pointer",
                  background: active ? "var(--text-primary)" : "transparent",
                  color: active ? "var(--surface-1)" : "var(--text-tertiary)",
                  fontWeight: active ? 600 : 400,
                }}
              >
                {BLOCK_TYPE_LABEL[bt]}
              </button>
            );
          })}
        </div>
        {ex.muscleGroups.map((g) => (
          <span key={g} style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 5, background: "var(--surface-2)", color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>
            {g}
          </span>
        ))}
        {!showNotes && (
          <button type="button" className="wbx-notebtn" onClick={() => setShowNotes(true)}>
            + Coaching note
          </button>
        )}
      </div>
      {(ex.blockType === "cardio" || ex.blockType === "circuit") && (
        <div
          style={{
            paddingLeft: 32,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(115px, 1fr))",
            gap: 8,
            alignItems: "end",
          }}
        >
          {ex.blockType === "cardio" ? (
            <label style={condLabel}>
              <span>Modality</span>
              <select
                value={ex.cardioModality ?? "run"}
                onChange={(e) => onPatch({ cardioModality: e.target.value as CardioModality })}
                style={condInput}
              >
                {(Object.keys(CARDIO_MODALITY_LABEL) as CardioModality[]).map((k) => (
                  <option key={k} value={k}>{CARDIO_MODALITY_LABEL[k]}</option>
                ))}
              </select>
            </label>
          ) : (
            <label style={condLabel}>
              <span>Circuit mode</span>
              <select
                value={ex.circuitMode ?? "rounds"}
                onChange={(e) => onPatch({ circuitMode: e.target.value as CircuitMode })}
                style={condInput}
              >
                {(Object.keys(CIRCUIT_MODE_LABEL) as CircuitMode[]).map((k) => (
                  <option key={k} value={k}>{CIRCUIT_MODE_LABEL[k]}</option>
                ))}
              </select>
            </label>
          )}
          {ex.blockType === "cardio" && (
            <label style={condLabel}>
              <span>Distance (m)</span>
              <input
                type="number"
                min={0}
                step={50}
                placeholder="e.g. 100 or 5000"
                value={ex.distanceM ?? ""}
                onChange={(e) => onPatch({ distanceM: e.target.value ? Number(e.target.value) : null })}
                style={condInput}
              />
            </label>
          )}
          <label style={condLabel}>
            <span>Duration (sec)</span>
            <input
              type="number"
              min={0}
              step={15}
              placeholder="e.g. 1200"
              value={ex.durationSec ?? ""}
              onChange={(e) => onPatch({ durationSec: e.target.value ? Number(e.target.value) : null })}
              style={condInput}
            />
          </label>
          <label style={condLabel}>
            <span>{ex.blockType === "circuit" ? "Rounds" : "Intervals"}</span>
            <input
              type="number"
              min={1}
              max={30}
              placeholder={ex.blockType === "circuit" ? "4" : "8"}
              value={ex.intervals ?? ""}
              onChange={(e) => onPatch({ intervals: e.target.value ? Number(e.target.value) : null })}
              style={condInput}
            />
          </label>
          <label style={condLabel}>
            <span>Work (sec)</span>
            <input
              type="number"
              min={0}
              step={5}
              placeholder="e.g. 30"
              value={ex.workSec ?? ""}
              onChange={(e) => onPatch({ workSec: e.target.value ? Number(e.target.value) : null })}
              style={condInput}
            />
          </label>
          {ex.blockType === "cardio" && (
            <label style={condLabel}>
              <span>Target pace / HR</span>
              <input
                type="text"
                placeholder="4:15/km or Z2"
                value={ex.targetPace ?? ""}
                onChange={(e) => onPatch({ targetPace: e.target.value || null })}
                style={condInput}
              />
            </label>
          )}
          <label style={condLabel}>
            <span>Target RPE</span>
            <input
              type="number"
              min={1}
              max={10}
              step={0.5}
              placeholder="8"
              value={ex.targetRpe ?? ""}
              onChange={(e) => onPatch({ targetRpe: e.target.value ? Number(e.target.value) : null })}
              style={condInput}
            />
          </label>
        </div>
      )}
      {showNotes && (
        <div style={{ paddingLeft: 32 }}>
          <Input
            value={ex.notes ?? ""}
            onChange={(e) => onPatch({ notes: e.target.value || null })}
            placeholder="Coaching note the member sees, e.g. 3 seconds down, pause at the bottom"
            style={{ height: 34 }}
            maxLength={500}
          />
        </div>
      )}
    </div>
    </div>
  );
}

function NumCell({ value, onChange, placeholder, suffix }: { value: number; onChange: (v: number) => void; placeholder?: string; suffix?: string }) {
  return (
    <div style={{ position: "relative" }}>
      <input
        type="number"
        min={0}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        placeholder={placeholder}
        style={{
          height: 34,
          width: "100%",
          textAlign: "left",
          padding: suffix ? "0 22px 0 10px" : "0 10px",
          borderRadius: "var(--radius)",
          border: "1px solid var(--hairline)",
          background: "var(--surface-2)",
          color: "var(--text-primary)",
          fontSize: 12.5,
          fontFamily: "var(--font-mono), monospace",
        }}
      />
      {suffix && <span style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: "var(--text-tertiary)" }}>{suffix}</span>}
    </div>
  );
}

/** A day or week tab, as the builder has always drawn the day tabs. */
function tabStyle(active: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "7px 12px",
    borderRadius: "var(--radius)",
    border: active ? "1px solid var(--accent)" : "1px solid var(--hairline)",
    background: active ? "var(--accent-soft)" : "transparent",
    cursor: "pointer",
  };
}

/** What the builder keeps as a draft. `unplaced` comes from "Build from this file". */
type BuilderDraft = { program: ProgramInput; tagsText: string; unplaced?: string[]; imported?: string };

const condLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 3,
  fontSize: 11,
  color: "var(--text-tertiary)",
};

const condInput: React.CSSProperties = {
  height: 32,
  width: "100%",
  padding: "0 8px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-2)",
  color: "var(--text-primary)",
  fontSize: 12,
};

/** The builder needs at least one day to show; a program with none gets one blank day. */
function withDays(p: ProgramInput): ProgramInput {
  return Array.isArray(p.days) && p.days.length > 0 ? p : { ...p, days: [blankDay()] };
}
const FALLBACK_DAY = blankDay();

/**
 * A stored draft from before weeks existed: every day lands in week 1. A
 * draft with no days gets one blank day back. An empty `unplaced` is dropped.
 */
function normaliseDraft(d: BuilderDraft): BuilderDraft {
  const { unplaced, imported, ...rest } = d;
  const days = Array.isArray(d.program?.days) ? normaliseWeeks(d.program.days) : [];
  const next: BuilderDraft = { ...rest, program: { ...d.program, days: days.length ? days : [blankDay()] } };
  if (Array.isArray(unplaced) && unplaced.length) next.unplaced = unplaced;
  if (typeof imported === "string" && imported) next.imported = imported;
  return next;
}

/** A program built from a file: where it came from and what the import could not place, until dismissed. */
function ImportNotice({ file, lines, onDismiss }: { file: string | null; lines: string[]; onDismiss: () => void }) {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "12px 12px 12px 14px",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius)",
        background: "var(--surface-1)",
        fontSize: 13.5,
        color: "var(--text-secondary)",
      }}
    >
      <ListChecks size={16} style={{ color: "var(--accent-ink)", flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        {file && <div style={{ color: "var(--text-primary)" }}>Built from {file}. Check it, then press Save.</div>}
        {lines.length > 0 && <div style={{ color: "var(--text-primary)", marginTop: file ? 6 : 0 }}>Check these before you save:</div>}
        {lines.length > 0 && <ul style={{ margin: "6px 0 0", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4, overflowWrap: "anywhere" }}>
          {lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>}
      </div>
      <Button variant="ghost" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

const card: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 14,
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  background: "var(--surface-1)",
  padding: 20,
};
const dropdown: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 4px)",
  left: 0,
  right: 0,
  zIndex: 20,
  background: "var(--surface-1)",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  boxShadow: "0 8px 28px rgba(0,0,0,0.28)",
  overflow: "hidden",
  maxHeight: 240,
  overflowY: "auto",
};
const dropItem: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  padding: "8px 12px",
  borderBottom: "1px solid var(--hairline)",
};
