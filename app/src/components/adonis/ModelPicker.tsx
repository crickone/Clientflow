"use client";

import { type CSSProperties, useState, useTransition } from "react";
import { Check, ChevronDown, Cpu, Lock } from "lucide-react";
import { toast } from "sonner";

import { saveModel, saveThinkingEffort } from "@/app/agents/actions";
import {
  MODEL_CATALOG,
  THINKING_EFFORT_OPTIONS,
  effortLabel,
  modelLabel,
  normalizeThinkingEffort,
  supportsThinkingEffort,
  type ModelChoice,
  type ThinkingEffort,
} from "@/lib/ai/modelCatalog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";

/**
 * The model & effort chip in the /adonis composer: names the active AI model
 * (and thinking effort for Anthropic Claude models) and lets an admin switch
 * either in place. Writes the exact same `agents.model` / `agents.thinking_effort`
 * columns as the Model card on /agents/orchestrator so the two never disagree.
 */
export function ModelPicker({
  agentKey,
  initialModel,
  initialEffort = "medium",
  canEdit,
  openRouterConfigured,
  minimal = false,
}: {
  agentKey: string;
  initialModel: string;
  initialEffort?: ThinkingEffort;
  canEdit: boolean;
  openRouterConfigured: boolean;
  /** Borderless Macro-style inline trigger beneath the composer. */
  minimal?: boolean;
}) {
  const [model, setModel] = useState(initialModel);
  const [effort, setEffort] = useState<ThinkingEffort>(() =>
    normalizeThinkingEffort(initialEffort),
  );
  const [pending, startTransition] = useTransition();

  function pick(choice: ModelChoice) {
    if (pending || choice.id === model) return;
    if (choice.needsOpenRouter && !openRouterConfigured) return;
    const prev = model;
    setModel(choice.id); // optimistic
    startTransition(async () => {
      try {
        await saveModel(agentKey, choice.id);
        toast.success(`Adonis now runs on ${choice.label}.`);
      } catch (err) {
        setModel(prev);
        toast.error(err instanceof Error ? err.message : "Could not switch model.");
      }
    });
  }

  function pickEffort(next: ThinkingEffort) {
    if (pending || next === effort) return;
    const prev = effort;
    setEffort(next);
    startTransition(async () => {
      try {
        await saveThinkingEffort(agentKey, next);
        toast.success(`Thinking effort set to ${effortLabel(next)}.`);
      } catch (err) {
        setEffort(prev);
        toast.error(err instanceof Error ? err.message : "Could not update thinking effort.");
      }
    });
  }

  const chipStyle: CSSProperties = minimal
    ? {
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        minHeight: 26,
        padding: "2px 6px",
        border: "1px solid transparent",
        borderRadius: 7,
        background: "transparent",
        color: "var(--text-secondary)",
        fontSize: 12.5,
        fontWeight: 500,
        lineHeight: 1.3,
        fontFamily: "inherit",
        whiteSpace: "nowrap",
      }
    : {
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        minHeight: 32,
        padding: "0 12px",
        border: "1px solid var(--hairline)",
        borderRadius: 999,
        background: "transparent",
        color: "var(--text-tertiary)",
        fontSize: 12,
        lineHeight: 1.3,
        fontFamily: "inherit",
        whiteSpace: "nowrap",
      };

  const showEffort = supportsThinkingEffort(model);
  const label = showEffort
    ? `${modelLabel(model)} · ${effortLabel(effort)}`
    : modelLabel(model);

  if (!canEdit) {
    return (
      <span style={chipStyle} title="The AI model Adonis is using">
        <Cpu size={12} strokeWidth={1.75} />
        {label}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Model: ${label}. Change model or thinking effort`}
          disabled={pending}
          style={{ ...chipStyle, cursor: pending ? "wait" : "pointer" }}
        >
          <Cpu size={12} strokeWidth={1.75} />
          {label}
          <ChevronDown size={12} strokeWidth={1.75} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        style={{ minWidth: 300, maxHeight: "75vh", overflowY: "auto" }}
      >
        {showEffort && (
          <>
            <DropdownMenuLabel>Thinking effort (Anthropic)</DropdownMenuLabel>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
                gap: 4,
                padding: "0 6px 6px",
              }}
            >
              {THINKING_EFFORT_OPTIONS.map((opt) => {
                const selected = effort === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={pending}
                    title={opt.note}
                    onClick={() => pickEffort(opt.id)}
                    style={{
                      padding: "6px 3px",
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${selected ? "var(--accent)" : "var(--hairline)"}`,
                      background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                      color: selected ? "var(--accent-ink)" : "var(--text-secondary)",
                      fontSize: 11,
                      fontWeight: selected ? 600 : 500,
                      cursor: pending ? "wait" : "pointer",
                      textAlign: "center",
                    }}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
            <DropdownMenuSeparator />
          </>
        )}

        <DropdownMenuLabel>Model</DropdownMenuLabel>
        {MODEL_CATALOG.map((choice) => {
          const selected = choice.id === model;
          const locked = Boolean(choice.needsOpenRouter) && !openRouterConfigured;
          return (
            <DropdownMenuItem
              key={choice.id}
              disabled={locked}
              onSelect={() => pick(choice)}
              style={{ alignItems: "flex-start", opacity: locked ? 0.5 : 1 }}
            >
              <span style={{ width: 14, flexShrink: 0, paddingTop: 2 }}>
                {selected ? (
                  <Check size={14} strokeWidth={2} style={{ color: "var(--accent)" }} />
                ) : locked ? (
                  <Lock size={12} strokeWidth={1.75} />
                ) : null}
              </span>
              <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span style={{ color: selected ? "var(--text-primary)" : undefined, fontWeight: selected ? 600 : 500 }}>
                  {choice.label}
                </span>
                <span style={{ fontSize: 11.5, color: "var(--text-tertiary)", lineHeight: 1.35 }}>
                  {locked ? "Needs setup" : choice.note}
                </span>
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
