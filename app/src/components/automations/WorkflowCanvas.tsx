"use client";

import { ArrowDown, ArrowUp, Copy, Plus, Trash2, Zap } from "lucide-react";

import {
  STEP_CATALOG_MAP,
  TRIGGER_MAP,
  summarizeStep,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";
import type { WorkflowBuilderLookups } from "@/lib/workflows/store";

import { StepIcon, stepIconTone } from "./StepPickerPopover";

export interface InsertTarget {
  parentBranchId: string | null;
  track: "root" | "yes" | "no";
  index: number;
}

function summarizeTrigger(
  type: WorkflowTriggerType,
  config: WorkflowTriggerConfig,
  lookups: WorkflowBuilderLookups | null,
): string {
  switch (type) {
    case "lead.created": {
      const src = config.source || "any";
      const label =
        src === "website_or_facebook"
          ? "Website or Facebook"
          : src === "any"
            ? "Any source"
            : src;
      return config.campaignContains ? `${label} · campaign "${config.campaignContains}"` : label;
    }
    case "lead.stage_changed": {
      if (!config.stageRef) return "Any pipeline stage";
      const st = lookups?.stages.find((s) => s.ref === config.stageRef || `id:${s.id}` === config.stageRef);
      return st ? `Enters "${st.name}"` : `Enters ${config.stageRef.replace(/^(key:|role:|id:)/, "")}`;
    }
    case "lead.replied":
      return config.channel && config.channel !== "any" ? `Channel: ${config.channel}` : "Any channel (WhatsApp, email, DM)";
    case "lead.tag_added":
      return config.tagSlug ? `Tag: ${config.tagSlug}` : "Any tag added";
    case "appointment.booked":
    case "appointment.cancelled":
    case "appointment.completed":
    case "appointment.no_show": {
      if (config.therapyId == null) return "Any 1-to-1 treatment";
      const t = lookups?.therapies.find((x) => x.id === config.therapyId);
      return t ? t.name : `Treatment #${config.therapyId}`;
    }
    case "offer.purchased":
    case "checkout.abandoned": {
      if (config.offerId == null) return "Any offer or gift voucher";
      const o = lookups?.offers.find((x) => x.id === config.offerId);
      return o ? o.title : `Offer #${config.offerId}`;
    }
    case "client.plan_assigned":
      return config.planKind && config.planKind !== "any" ? `${config.planKind} plan` : "Workout or nutrition plan";
    case "webhook.received":
      return "POST JSON from Zapier, Make, or any external form";
    default:
      return TRIGGER_MAP[type]?.description ?? "";
  }
}

export function WorkflowCanvas({
  triggerType,
  triggerConfig,
  steps,
  selectedId,
  stepCounts,
  lookups,
  isAdmin,
  onSelect,
  onRequestInsert,
  onMoveStep,
  onDuplicateStep,
  onDeleteStep,
}: {
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  steps: WorkflowStep[];
  selectedId: string;
  stepCounts: Record<string, { ok: number; waiting: number; failed: number; total: number }>;
  lookups: WorkflowBuilderLookups | null;
  isAdmin: boolean;
  onSelect: (id: string) => void;
  onRequestInsert: (target: InsertTarget) => void;
  onMoveStep: (stepId: string, dir: "up" | "down") => void;
  onDuplicateStep: (stepId: string) => void;
  onDeleteStep: (stepId: string) => void;
}) {
  const triggerMeta = TRIGGER_MAP[triggerType];

  function renderConnector(target: InsertTarget) {
    return (
      <div className="wf-connector">
        <div className="wf-connector-line" />
        {isAdmin && (
          <button
            type="button"
            className="wf-add-btn"
            title="Add step here"
            onClick={() => onRequestInsert(target)}
          >
            <Plus size={14} />
          </button>
        )}
        <div className="wf-connector-line" />
      </div>
    );
  }

  function renderList(
    list: WorkflowStep[],
    parentBranchId: string | null,
    track: "root" | "yes" | "no",
  ) {
    return (
      <>
        {renderConnector({ parentBranchId, track, index: 0 })}
        {list.map((step, idx) => {
          const catalog = STEP_CATALOG_MAP[step.type];
          const count = stepCounts[step.id];
          const selected = selectedId === step.id;
          const title = step.label?.trim() || catalog?.label || step.type;
          const summary = summarizeStep(step);

          const card = (
            <div
              role="button"
              tabIndex={0}
              className="wf-node"
              data-selected={selected}
              onClick={() => onSelect(step.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(step.id);
                }
              }}
            >
              <div className="wf-node-head">
                <span className="wf-node-icon" data-tone={stepIconTone(step.type)}>
                  <StepIcon type={step.type} size={16} />
                </span>
                <div className="wf-node-meta">
                  <div className="wf-node-eyebrow">
                    <span>{catalog?.label ?? step.type}</span>
                    {count && count.total > 0 && (
                      <span className="wf-node-stat">
                        {count.total} run{count.total === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                  <div className="wf-node-title">{title}</div>
                  <div className="wf-node-summary">{summary}</div>
                </div>
              </div>

              {isAdmin && (
                <div className="wf-node-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Move up"
                    disabled={idx === 0}
                    onClick={() => onMoveStep(step.id, "up")}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Move down"
                    disabled={idx === list.length - 1}
                    onClick={() => onMoveStep(step.id, "down")}
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Duplicate step"
                    onClick={() => onDuplicateStep(step.id)}
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Delete step"
                    onClick={() => onDeleteStep(step.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </div>
          );

          return (
            <div key={step.id} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
              {step.type === "branch" ? (
                <div className="wf-branch-block">
                  {card}
                  <div className="wf-connector-line" />
                  <div className="wf-branch-split">
                    <div className="wf-branch-track">
                      <span className="wf-branch-pill" data-track="yes">
                        {step.config.yesLabel || "Yes"}
                      </span>
                      {renderList(step.config.yesSteps, step.id, "yes")}
                    </div>
                    <div className="wf-branch-track">
                      <span className="wf-branch-pill" data-track="no">
                        {step.config.noLabel || "No"}
                      </span>
                      {renderList(step.config.noSteps, step.id, "no")}
                    </div>
                  </div>
                </div>
              ) : (
                card
              )}
              {renderConnector({ parentBranchId, track, index: idx + 1 })}
            </div>
          );
        })}
      </>
    );
  }

  return (
    <div className="wf-canvas-scroll">
      <div className="wf-canvas-inner">
        <div
          role="button"
          tabIndex={0}
          className="wf-node wf-node-trigger"
          data-selected={selectedId === "trigger"}
          onClick={() => onSelect("trigger")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect("trigger");
            }
          }}
        >
          <div className="wf-node-head">
            <span className="wf-node-icon" data-tone="trigger">
              <Zap size={16} />
            </span>
            <div className="wf-node-meta">
              <div className="wf-node-eyebrow">
                <span>1. Trigger</span>
              </div>
              <div className="wf-node-title">{triggerMeta?.label ?? triggerType}</div>
              <div className="wf-node-summary">{summarizeTrigger(triggerType, triggerConfig, lookups)}</div>
            </div>
          </div>
        </div>

        {renderList(steps, null, "root")}

        <div className="wf-end-cap">End of automation</div>
      </div>
    </div>
  );
}
