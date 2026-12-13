"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Mic, Play, Sparkles, Square } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Textarea } from "@/components/ui/Input";
import { useVoiceInput } from "@/components/messaging/useVoiceInput";
import { generateVoiceWorkoutAction } from "@/app/workout/exercises/actions";
import { saveWorkoutAction } from "@/app/workout/workouts/actions";
import type { ExerciseLibRow } from "@/lib/exerciseLibrary";
import type { WorkoutTarget } from "@/lib/exercisePlaylist";
import type { Section, WorkoutInput } from "@/lib/workoutModel";
import { parseYouTubeId } from "@/lib/youtube";

const EXAMPLE_BRIEFS = [
  "45-min lower body session for a beginner with knee issues, focus on glutes & hamstrings",
  "30-min upper body push/pull dumbbell session for an intermediate member",
  "Full body strength & mobility circuit, 40 minutes, minimal equipment",
];

const SECTION_LABEL: Record<Section, string> = {
  warmup: "Warm-up",
  workout: "Workout",
  cooldown: "Cool-down",
};

export function VoiceWorkoutModal({
  open,
  onOpenChange,
  exercises,
  /** When provided (Workout Builder), loads the draft directly into the editor instead of saving immediately. */
  onApplyDraft,
  /** When saving directly (Exercise Library), notifies parent of the newly saved workout. */
  onSavedWorkout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exercises: ExerciseLibRow[];
  onApplyDraft?: (draft: WorkoutInput) => void;
  onSavedWorkout?: (workout: WorkoutTarget) => void;
}) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [draft, setDraft] = useState<WorkoutInput | null>(null);
  const [stats, setStats] = useState<{ lib: number; videos: number } | null>(null);
  const [generating, startGen] = useTransition();
  const [saving, startSave] = useTransition();

  const videoSet = new Set(
    exercises.filter((e) => Boolean(parseYouTubeId(e.videoUrl))).map((e) => e.id),
  );

  const runGenerate = (text: string) => {
    const clean = text.trim();
    if (clean.length < 4) {
      toast.error("Speak or type a short workout brief first.");
      return;
    }
    startGen(async () => {
      const res = await generateVoiceWorkoutAction(clean);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setDraft(res.draft);
      setStats({ lib: res.matchedLibraryCount, videos: res.matchedVideoCount });
    });
  };

  const voice = useVoiceInput((transcript) => {
    const next = prompt.trim() ? `${prompt.trim()} ${transcript}` : transcript;
    setPrompt(next);
    runGenerate(next);
  });

  const handleConfirm = (openEditor: boolean) => {
    if (!draft) return;
    if (onApplyDraft) {
      onApplyDraft(draft);
      toast.success(`Loaded "${draft.name}" into builder.`);
      onOpenChange(false);
      return;
    }
    startSave(async () => {
      const res = await saveWorkoutAction(draft);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const exIds = draft.exercises.flatMap((e) => (e.exerciseId ? [e.exerciseId] : []));
      onSavedWorkout?.({
        id: res.id,
        name: draft.name,
        exerciseCount: draft.exercises.length,
        exerciseIds: [...new Set(exIds)],
      });
      toast.success(`Saved "${draft.name}".`);
      onOpenChange(false);
      if (openEditor) {
        router.push(`/workout/workouts/${res.id}`);
      } else {
        router.refresh();
      }
    });
  };

  const isRecording = voice.state === "recording";
  const isTranscribing = voice.state === "transcribing";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Voice-to-workout builder"
        description="Speak or type what you need — Adonis pulls real exercises from your library with demo videos attached."
        style={{ maxWidth: 560 }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Big tactile mic bar */}
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button
              type="button"
              onClick={voice.toggle}
              disabled={isTranscribing || generating}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "10px 16px",
                borderRadius: 999,
                border: `1.5px solid ${isRecording ? "#ef4444" : "var(--accent)"}`,
                background: isRecording ? "rgba(239, 68, 68, 0.14)" : "var(--accent-soft)",
                color: isRecording ? "#f87171" : "var(--accent-ink)",
                fontSize: 13.5,
                fontWeight: 600,
                cursor: isTranscribing || generating ? "not-allowed" : "pointer",
                fontFamily: "inherit",
              }}
            >
              {isRecording ? (
                <>
                  <Square size={14} fill="currentColor" />
                  <span>Stop recording ({voice.elapsedLabel})</span>
                </>
              ) : isTranscribing ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Transcribing…</span>
                </>
              ) : (
                <>
                  <Mic size={15} />
                  <span>Speak brief</span>
                </>
              )}
            </button>
            <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {isRecording
                ? "Listening — tap stop to auto-build"
                : "Or type below and press Build"}
            </span>
          </div>

          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder="e.g. Build a 45-minute lower body session for a beginner with knee issues"
          />

          {!draft && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {EXAMPLE_BRIEFS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setPrompt(ex)}
                  style={{
                    fontSize: 11.5,
                    padding: "5px 9px",
                    borderRadius: 8,
                    border: "1px solid var(--hairline)",
                    background: "var(--surface-2)",
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: "inherit",
                  }}
                >
                  {ex}
                </button>
              ))}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Button
              type="button"
              variant={draft ? "outline" : "primary"}
              disabled={generating || isRecording || isTranscribing || prompt.trim().length < 4}
              onClick={() => runGenerate(prompt)}
            >
              {generating ? (
                <>
                  <Loader2 size={14} className="spin" />
                  Building from library…
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  {draft ? "Regenerate" : "Build workout"}
                </>
              )}
            </Button>
          </div>

          {/* Generated preview */}
          {draft && (
            <div
              style={{
                borderRadius: "var(--radius)",
                border: "1px solid var(--hairline)",
                background: "var(--surface-2)",
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 12,
                maxHeight: 320,
                overflowY: "auto",
              }}
            >
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div style={{ fontSize: 15.5, fontWeight: 700, color: "var(--text-primary)" }}>{draft.name}</div>
                {stats && (
                  <span style={{ fontSize: 11.5, color: "var(--text-secondary)", fontFamily: "var(--font-mono), monospace" }}>
                    {draft.exercises.length} exercises · {stats.videos} with video
                  </span>
                )}
              </div>
              {draft.instructions && (
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  {draft.instructions}
                </div>
              )}

              {(["warmup", "workout", "cooldown"] as Section[]).map((sec) => {
                const items = draft.exercises.filter((e) => e.section === sec);
                if (items.length === 0) return null;
                return (
                  <div key={sec} style={{ display: "grid", gap: 5 }}>
                    <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-tertiary)", fontFamily: "var(--font-mono), monospace" }}>
                      {SECTION_LABEL[sec]}
                    </div>
                    {items.map((ex, idx) => {
                      const hasVid = ex.exerciseId != null && videoSet.has(ex.exerciseId);
                      return (
                        <div
                          key={`${sec}-${idx}`}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            padding: "6px 9px",
                            borderRadius: 8,
                            background: "var(--surface-1)",
                            border: "1px solid var(--hairline)",
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              {hasVid && (
                                <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 17, height: 17, borderRadius: 4, background: "#ff000018", color: "#ff3b30", flexShrink: 0 }}>
                                  <Play size={9} fill="currentColor" />
                                </span>
                              )}
                              <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>{ex.name}</span>
                            </div>
                            {ex.notes && (
                              <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 2 }}>{ex.notes}</div>
                            )}
                          </div>
                          <span style={{ fontSize: 12, color: "var(--text-secondary)", fontFamily: "var(--font-mono), monospace", whiteSpace: "nowrap" }}>
                            {ex.sets} × {ex.reps || "10"}
                            {ex.restSeconds > 0 ? ` · ${ex.restSeconds}s` : ""}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}

          {draft && (
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              {onApplyDraft ? (
                <Button type="button" onClick={() => handleConfirm(false)}>
                  <Check size={14} /> Load into builder
                </Button>
              ) : (
                <>
                  <Button type="button" variant="outline" onClick={() => handleConfirm(false)} disabled={saving}>
                    Save to workouts
                  </Button>
                  <Button type="button" onClick={() => handleConfirm(true)} disabled={saving}>
                    {saving ? "Saving…" : "Save & open builder"}
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
