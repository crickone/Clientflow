import { Dumbbell, Play } from "lucide-react";

import { BLOCK_TYPE_LABEL, dayVolume, fmtRest, formatConditioningTarget, SECTIONS, type ExerciseInput } from "@/lib/workoutModel";
import { normalizeExerciseName } from "@/lib/workoutPreviewMedia";
import { groupLabels, groupName, groupSize } from "@/lib/workoutGroupsModel";


/**
 * Shared, read-only render of one day/workout's exercises — grouped by
 * section (warm up / workout / cool down) with a total-volume-sets summary
 * and optional instructions underneath. Extracted from the admin's
 * WorkoutPreview (originally inline there) so the client-facing workout
 * program detail view can render each program day identically without
 * duplicating the markup. Pure presentational: no hooks, no data fetching, no
 * admin-only concerns (edit/delete stay in the callers) — safe to render from
 * either the staff admin or the client-facing app.
 */
export function ExerciseSections({
  exercises,
  instructions,
  media,
  videos,
  onPlayVideo,
}: {
  exercises: ExerciseInput[];
  instructions?: string | null;
  media: Record<string, string | null>;
  videos?: Record<string, string | null>;
  onPlayVideo?: (name: string, videoUrl: string) => void;
}) {
  const volume = dayVolume({ exercises });

  return (
    <>
      {volume.length > 0 && (
        <div>
          <div style={sectionLabel}>Total volume sets</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
            {volume.map((v) => (
              <span key={v.group} style={{ fontSize: 12.5, padding: "4px 11px", borderRadius: 999, background: "rgba(34,197,94,0.12)", color: "#22c55e" }}>
                {v.group} {v.sets}
              </span>
            ))}
          </div>
        </div>
      )}

      {SECTIONS.map((sec) => {
        const rows = exercises.filter((e) => e.section === sec.key);
        if (rows.length === 0) return null;
        const labels = groupLabels(rows);
        return (
          <div key={sec.key}>
            <div style={sectionLabel}>{sec.label}</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
              {rows.map((ex, i) => {
                const key = normalizeExerciseName(ex.name);
                const url = media[key] ?? null;
                const videoUrl = videos?.[key] ?? null;
                const canPlay = Boolean(videoUrl && onPlayVideo);
                const startsGroup = !(ex.joined && i > 0) && i + 1 < rows.length && rows[i + 1].joined;
                const inGroup = Boolean(ex.joined && i > 0) || startsGroup;
                const thumb = url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={url} alt="" style={{ width: 44, height: 44, borderRadius: 8, objectFit: "cover", flexShrink: 0, display: "block" }} />
                ) : (
                  <span style={{ width: 44, height: 44, borderRadius: 8, background: "var(--surface-2)", display: "inline-flex", alignItems: "center", justifyContent: "center", color: "var(--text-tertiary)", flexShrink: 0 }}>
                    <Dumbbell size={20} />
                  </span>
                );
                return (
                  <div key={i} style={{ display: "grid", gap: 4, marginTop: ex.joined && i > 0 ? -6 : 0 }}>
                  {startsGroup && <span style={groupTag}>{groupName(groupSize(rows, i))}: back to back, rest after the last</span>}
                  <div style={{ ...exRow, ...(inGroup ? { borderLeft: "3px solid var(--accent)" } : null) }}>
                    <span style={{ fontFamily: "var(--font-mono), monospace", fontWeight: 700, color: "var(--text-tertiary)", minWidth: 18, textAlign: "center" }}>{labels[i] ?? "•"}</span>
                    {canPlay ? (
                      <button
                        type="button"
                        onClick={() => onPlayVideo!(ex.name, videoUrl!)}
                        aria-label={`Watch ${ex.name} demo video`}
                        style={thumbBtn}
                      >
                        {thumb}
                        <span style={thumbPlayBadge} aria-hidden>
                          <Play size={11} fill="currentColor" />
                        </span>
                      </button>
                    ) : (
                      thumb
                    )}
                    <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>{ex.name}</span>
                        {(ex.blockType === "cardio" || ex.blockType === "circuit") && (
                          <span style={{ fontSize: 11, fontWeight: 500, padding: "2px 7px", borderRadius: 999, background: "var(--accent-soft)", color: "var(--accent-ink)" }}>
                            {BLOCK_TYPE_LABEL[ex.blockType]}
                          </span>
                        )}
                        {canPlay && (
                          <button
                            type="button"
                            onClick={() => onPlayVideo!(ex.name, videoUrl!)}
                            style={demoPill}
                          >
                            <Play size={10} fill="currentColor" aria-hidden />
                            Demo
                          </button>
                        )}
                      </span>
                      {(ex.blockType === "cardio" || ex.blockType === "circuit") && formatConditioningTarget(ex) ? (
                        <span style={stat}>{formatConditioningTarget(ex)}</span>
                      ) : (
                        <span style={{ display: "flex", flexWrap: "wrap", gap: "2px 14px" }}>
                          <span style={stat}>Sets: {ex.sets}</span>
                          {ex.reps && <span style={stat}>Reps: {ex.reps}</span>}
                          {ex.load && <span style={stat}>Load: {ex.load}</span>}
                          {ex.restSeconds > 0 && <span style={stat}>Rest: {fmtRest(ex.restSeconds)}</span>}
                        </span>
                      )}
                      {ex.notes && <span style={{ fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>{ex.notes}</span>}
                    </span>
                  </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {instructions && (
        <div>
          <div style={sectionLabel}>Instructions</div>
          <p style={{ margin: "8px 0 0", fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{instructions}</p>
        </div>
      )}
    </>
  );
}

const sectionLabel: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 600,
  color: "var(--text-primary)",
};
const exRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  padding: "12px 16px",
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
};
const groupTag: React.CSSProperties = {
  fontSize: 11.5,
  fontWeight: 600,
  color: "var(--accent-ink)",
  paddingLeft: 4,
};
const stat: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-secondary)",
};
const thumbBtn: React.CSSProperties = {
  position: "relative",
  padding: 0,
  border: "none",
  background: "transparent",
  cursor: "pointer",
  flexShrink: 0,
  borderRadius: 8,
};
const thumbPlayBadge: React.CSSProperties = {
  position: "absolute",
  right: 3,
  bottom: 3,
  width: 20,
  height: 20,
  borderRadius: "50%",
  background: "rgba(0, 0, 0, 0.72)",
  color: "#fff",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};
const demoPill: React.CSSProperties = {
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
};
