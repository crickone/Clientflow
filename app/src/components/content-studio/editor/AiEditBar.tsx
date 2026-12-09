"use client";

import { useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Loader2,
  Sparkles,
  Undo2,
  Wand2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import type { VideoAsset } from "@/lib/db/schema";
import type {
  AiVideoV2vSuggestion,
  ProjectEditableFields,
} from "@/lib/video/aiEditModel";
import type { VideoEditConfig } from "@/lib/video/styleModel";
import type { TimelineDoc } from "@/lib/video/timeline";

export interface AiEditAppliedPayload {
  summary: string;
  changes: string[];
  timeline: TimelineDoc;
  editConfig: VideoEditConfig;
  fieldsPatch: Partial<ProjectEditableFields>;
  v2vSuggestion: AiVideoV2vSuggestion | null;
}

interface QuickActionChip {
  label: string;
  instruction: string;
}

const QUICK_ACTIONS: readonly QuickActionChip[] = [
  {
    label: "Auto-polish reel",
    instruction:
      "Auto-polish this reel: remove filler words and long pauses, pick a fitting colour grade and caption style for our brand, enable voice enhance and music auto-duck, add a punchy hook banner, and add a branded end card.",
  },
  {
    label: "Hook first (30s)",
    instruction:
      "Cut this video to 30 seconds hook-first: open on the strongest attention-grabbing sentence, keep only the clearest supporting lines, and drop greetings or filler.",
  },
  {
    label: "Cut fillers & pauses",
    instruction:
      "Remove standalone filler words like um and uh and tighten long pauses while keeping speech natural.",
  },
  {
    label: "Warm luxury grade",
    instruction:
      "Apply the Warm Luxury colour grade with punch-in jump-cut zoom and smooth B-roll dissolves.",
  },
  {
    label: "Studio audio + auto-duck",
    instruction:
      "Enable studio voice enhance and music auto-duck so the speaker stays crisp and clear over music.",
  },
  {
    label: "Add hook banner & end card",
    instruction:
      "Add a punchy 4 to 7 word hook title banner for the opening 3 seconds and enable a clean branded end card with our business contact details.",
  },
] as const;

interface Props {
  projectId: number;
  timeline: TimelineDoc;
  editConfig: VideoEditConfig;
  assets: VideoAsset[];
  disabled?: boolean;
  /** True while the latest undo entry is still the AI edit shown in this bar. */
  canUndoAiEdit: boolean;
  onApplyEdit: (payload: AiEditAppliedPayload) => void;
  onUndoAiEdit: () => void;
  /** Optional Phase 3 hook: wires a 1-click "Transform clip with AI" button onto V2V suggestions. */
  onOpenV2vSuggestion?: (suggestion: { assetId: number; prompt: string }) => void;
}

interface LastResultState {
  summary: string;
  changes: string[];
  hasMutations: boolean;
  v2vSuggestion: AiVideoV2vSuggestion | null;
}

export function AiEditBar({
  projectId,
  timeline,
  editConfig,
  assets,
  disabled = false,
  canUndoAiEdit,
  onApplyEdit,
  onUndoAiEdit,
  onOpenV2vSuggestion,
}: Props) {
  const [instruction, setInstruction] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<LastResultState | null>(null);

  async function submitInstruction(rawPrompt: string) {
    const trimmed = rawPrompt.trim();
    if (trimmed.length < 2 || running || disabled) return;

    setRunning(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/content-studio/projects/${projectId}/ai-edit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instruction: trimmed,
            timeline,
            editConfig,
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as
        | ({ ok: true } & AiEditAppliedPayload)
        | { ok: false; error?: string }
        | null;

      if (!res.ok || !data || !data.ok) {
        setError(
          (data && "error" in data && data.error) ||
            "Could not apply that AI edit. Please try again.",
        );
        return;
      }

      const changes = Array.isArray(data.changes) ? data.changes : [];
      const hasMutations =
        changes.length > 0 || Object.keys(data.fieldsPatch ?? {}).length > 0;

      if (hasMutations) {
        onApplyEdit({
          summary: data.summary,
          changes,
          timeline: data.timeline,
          editConfig: data.editConfig,
          fieldsPatch: data.fieldsPatch ?? {},
          v2vSuggestion: data.v2vSuggestion ?? null,
        });
      }

      setLastResult({
        summary: data.summary,
        changes,
        hasMutations,
        v2vSuggestion: data.v2vSuggestion ?? null,
      });
      setInstruction("");
    } catch {
      setError("Network error while contacting the AI editor. Please try again.");
    } finally {
      setRunning(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitInstruction(instruction);
  }

  function handleQuickChip(chip: QuickActionChip) {
    if (running || disabled) return;
    setInstruction(chip.label);
    void submitInstruction(chip.instruction);
  }

  function handleUndo() {
    onUndoAiEdit();
    setLastResult(null);
  }

  const suggestedAsset = lastResult?.v2vSuggestion
    ? assets.find((a) => a.id === lastResult.v2vSuggestion?.assetId) ?? null
    : null;
  const suggestedClipLabel = suggestedAsset
    ? `${suggestedAsset.originalName}${suggestedAsset.kind === "main" ? " (main clip)" : ""}`
    : lastResult?.v2vSuggestion
      ? `Clip #${lastResult.v2vSuggestion.assetId}`
      : "";

  return (
    <div
      style={{
        display: "grid",
        gap: 10,
        background: "var(--bg)",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius)",
        padding: "12px 14px",
        boxShadow: "var(--shadow-1)",
      }}
    >
      {/* Prompt form */}
      <form
        onSubmit={handleFormSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            flex: "1 1 280px",
            display: "flex",
            alignItems: "center",
            gap: 8,
            background: "var(--surface-1)",
            border: "1px solid var(--hairline)",
            borderRadius: 7,
            padding: "0 10px",
            minHeight: 36,
          }}
        >
          {running ? (
            <Loader2
              size={15}
              className="spin"
              style={{ color: "var(--accent, #5B95FF)", flexShrink: 0 }}
              aria-hidden
            />
          ) : (
            <Sparkles
              size={15}
              style={{ color: "var(--accent, #5B95FF)", flexShrink: 0 }}
              aria-hidden
            />
          )}
          <input
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            disabled={running || disabled}
            maxLength={600}
            aria-label="Ask AI to edit this video"
            placeholder="Ask AI to edit this video — e.g. 'Cut to 25s hook-first, warm luxury grade, clean studio audio, add end card'"
            style={{
              flex: 1,
              width: "100%",
              border: "none",
              outline: "none",
              background: "transparent",
              color: "var(--text-primary)",
              fontSize: 13,
              fontFamily: "inherit",
              padding: "7px 0",
            }}
          />
          {instruction.length > 0 && !running && (
            <button
              type="button"
              onClick={() => setInstruction("")}
              aria-label="Clear prompt"
              style={{
                display: "inline-flex",
                alignItems: "center",
                background: "none",
                border: "none",
                padding: 2,
                color: "var(--text-tertiary)",
                cursor: "pointer",
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <Button
          type="submit"
          size="sm"
          loading={running}
          disabled={disabled || running || instruction.trim().length < 2}
        >
          {running ? "Directing edit..." : "Apply edit"}
        </Button>
      </form>

      {/* 1-click quick-action chips */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
        }}
      >
        <span
          style={{
            fontSize: 10,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            color: "var(--text-tertiary)",
            marginRight: 2,
          }}
        >
          Quick edits
        </span>
        {QUICK_ACTIONS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={running || disabled}
            onClick={() => handleQuickChip(chip)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "4px 9px",
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 500,
              fontFamily: "inherit",
              background: "var(--surface-1)",
              border: "1px solid var(--hairline)",
              color: "var(--text-secondary)",
              cursor: running || disabled ? "default" : "pointer",
              opacity: running || disabled ? 0.55 : 1,
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Inline error */}
      {error && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "8px 10px",
            borderRadius: 7,
            background: "rgba(220,38,38,0.06)",
            border: "1px solid rgba(220,38,38,0.25)",
            color: "#b91c1c",
            fontSize: 12,
          }}
        >
          <AlertTriangle size={14} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            style={{
              display: "inline-flex",
              alignItems: "center",
              background: "none",
              border: "none",
              padding: 2,
              color: "inherit",
              cursor: "pointer",
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Confirmation strip */}
      {lastResult && (
        <div
          style={{
            display: "grid",
            gap: 8,
            padding: "10px 12px",
            borderRadius: 8,
            background: "var(--surface-1)",
            border: "1px solid var(--hairline)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <Check
              size={14}
              style={{
                color: "var(--accent, #5B95FF)",
                marginTop: 2,
                flexShrink: 0,
              }}
              aria-hidden
            />
            <div style={{ flex: "1 1 240px", display: "grid", gap: 6 }}>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-primary)",
                  lineHeight: 1.45,
                }}
              >
                {lastResult.summary}
              </div>
              {lastResult.changes.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {lastResult.changes.map((c, idx) => (
                    <span
                      key={`${c}-${idx}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        padding: "2px 8px",
                        borderRadius: 5,
                        fontSize: 11,
                        background: "var(--accent-soft, rgba(91,149,255,0.12))",
                        border: "1px solid var(--hairline)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {lastResult.hasMutations && canUndoAiEdit && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleUndo}
                  disabled={running || disabled}
                >
                  <Undo2 size={12} /> Undo AI edit
                </Button>
              )}
              <button
                type="button"
                onClick={() => setLastResult(null)}
                aria-label="Dismiss AI edit summary"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  background: "none",
                  border: "none",
                  padding: 4,
                  color: "var(--text-tertiary)",
                  cursor: "pointer",
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* V2V pixel-transform suggestion card */}
          {lastResult.v2vSuggestion && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                padding: "9px 11px",
                borderRadius: 7,
                background: "var(--bg)",
                border: "1px solid var(--hairline-strong, var(--hairline))",
              }}
            >
              <Wand2
                size={14}
                style={{ color: "var(--accent, #5B95FF)", flexShrink: 0 }}
                aria-hidden
              />
              <div style={{ flex: "1 1 240px", display: "grid", gap: 2 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                  }}
                >
                  AI pixel transform suggested for {suggestedClipLabel}:{" "}
                  <span style={{ fontWeight: 400 }}>
                    {lastResult.v2vSuggestion.prompt}
                  </span>
                </div>
                {lastResult.v2vSuggestion.reason && (
                  <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                    {lastResult.v2vSuggestion.reason}
                  </div>
                )}
              </div>
              {onOpenV2vSuggestion && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onOpenV2vSuggestion({
                      assetId: lastResult.v2vSuggestion!.assetId,
                      prompt: lastResult.v2vSuggestion!.prompt,
                    })
                  }
                >
                  <Wand2 size={12} /> Transform clip with AI
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
