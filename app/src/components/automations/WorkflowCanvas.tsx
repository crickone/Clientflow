"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Maximize2,
  Minus,
  Plus,
  Trash2,
  Zap,
} from "lucide-react";

import {
  STEP_CATALOG_MAP,
  TRIGGER_MAP,
  countSteps,
  summarizeStep,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";

import { StepIcon, stepIconTone } from "./StepPickerPopover";
import {
  resolveStageName,
  validateSingleStep,
  validateTriggerConfig,
  type ExtendedWorkflowLookups,
} from "./workflowValidation";

export interface InsertTarget {
  parentBranchId: string | null;
  track: "root" | "yes" | "no";
  index: number;
}

function summarizeTrigger(
  type: WorkflowTriggerType,
  config: WorkflowTriggerConfig,
  lookups: ExtendedWorkflowLookups | null,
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
      const stName = resolveStageName(config.stageRef, lookups?.stages);
      return stName ? `Enters "${stName}"` : `Enters ${config.stageRef.replace(/^(key:|role:|stage:|id:)/, "")}`;
    }
    case "lead.replied":
      return config.channel && config.channel !== "any" ? `Channel: ${config.channel}` : "Any channel (WhatsApp, email, DM)";
    case "lead.tag_added":
      return config.tagSlug ? `Tag: ${config.tagSlug}` : "Any tag added";
    case "form.submitted": {
      if (!config.formSlug) return "Any public form";
      const form = lookups?.forms?.find((f) => f.shareSlug === config.formSlug);
      return form ? `Form: ${form.title}` : `Form: ${config.formSlug}`;
    }
    case "appointment.booked":
    case "appointment.rescheduled":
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

function enrichStepSummary(step: WorkflowStep, lookups: ExtendedWorkflowLookups | null): string {
  if (step.type === "filter" || step.type === "branch") {
    const base = summarizeStep(step);
    const extra = step.config.conditions.length - 1;
    if (extra > 0) return `${base} (+${extra} more)`;
    return base;
  }
  if (step.type === "move_lead_stage" && step.config.stageRef) {
    const name = resolveStageName(step.config.stageRef, lookups?.stages);
    if (name) return `Move to "${name}"`;
  }
  if (step.type === "assign_staff_owner" && step.config.mode === "fixed" && step.config.userId) {
    const u = lookups?.staff.find((s) => s.id === step.config.userId);
    if (u) return `Assign to ${u.name}`;
  }
  if (step.type === "trigger_workflow" && step.config.targetWorkflowId) {
    const wf = lookups?.workflows?.find((w) => w.id === step.config.targetWorkflowId);
    if (wf) return `Start "${wf.name}"`;
  }
  return summarizeStep(step);
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1.25;
const ZOOM_STEP = 0.1;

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
  onToggleStepDisabled,
  onDeleteStep,
}: {
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  steps: WorkflowStep[];
  selectedId: string;
  stepCounts: Record<string, { ok: number; waiting: number; failed: number; total: number }>;
  lookups: ExtendedWorkflowLookups | null;
  isAdmin: boolean;
  onSelect: (id: string) => void;
  onRequestInsert: (target: InsertTarget) => void;
  onMoveStep: (stepId: string, dir: "up" | "down") => void;
  onDuplicateStep: (stepId: string) => void;
  onToggleStepDisabled: (stepId: string) => void;
  onDeleteStep: (stepId: string) => void;
}) {
  const triggerMeta = TRIGGER_MAP[triggerType];
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [collapsedBranches, setCollapsedBranches] = useState<Record<string, boolean>>({});

  // Scroll newly selected node into view smoothly
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !selectedId) return;
    const node = container.querySelector<HTMLElement>(`[data-step-node-id="${CSS.escape(selectedId)}"]`);
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
  }, [selectedId]);

  function fitToScreen() {
    const scrollEl = scrollRef.current;
    const innerEl = innerRef.current;
    if (!scrollEl || !innerEl) {
      setZoom(1);
      return;
    }
    const availW = Math.max(320, scrollEl.clientWidth - 96);
    const contentW = innerEl.scrollWidth;
    if (contentW <= availW) {
      setZoom(1);
      return;
    }
    const ratio = Math.max(ZOOM_MIN, Math.min(1, Math.floor((availW / contentW) * 20) / 20));
    setZoom(ratio);
  }

  function toggleCollapse(branchId: string) {
    setCollapsedBranches((prev) => ({ ...prev, [branchId]: !prev[branchId] }));
  }

  function renderConnector(target: InsertTarget) {
    return (
      <div className="wf-connector">
        <div className="wf-connector-line" />
        {isAdmin && (
          <button
            type="button"
            className="wf-add-btn"
            title="Add step here"
            aria-label="Add step here"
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
          const summary = enrichStepSummary(step, lookups);
          const issue = validateSingleStep(step, triggerType, lookups);
          const isMuted = Boolean(step.disabled);
          const isCollapsed = step.type === "branch" && Boolean(collapsedBranches[step.id]);

          const hasCounts = Boolean(count && (count.ok > 0 || count.waiting > 0 || count.failed > 0 || count.total > 0));
          const showFooter = hasCounts || Boolean(issue) || isMuted || step.onError === "continue";

          const card = (
            <div className="wf-node-wrap" data-selected={selected} data-step-node-id={step.id}>
              {isAdmin && (
                <div className="wf-node-actions">
                  {step.type === "branch" && (
                    <button
                      type="button"
                      className="wf-icon-btn"
                      title={isCollapsed ? "Expand branch" : "Collapse branch"}
                      aria-label={isCollapsed ? "Expand branch" : "Collapse branch"}
                      onClick={() => toggleCollapse(step.id)}
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                  )}
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title={isMuted ? "Enable step" : "Mute step"}
                    aria-label={isMuted ? "Enable step" : "Mute step"}
                    onClick={() => onToggleStepDisabled(step.id)}
                  >
                    {isMuted ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Move up"
                    aria-label="Move step up"
                    disabled={idx === 0}
                    onClick={() => onMoveStep(step.id, "up")}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Move down"
                    aria-label="Move step down"
                    disabled={idx === list.length - 1}
                    onClick={() => onMoveStep(step.id, "down")}
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Duplicate step"
                    aria-label="Duplicate step"
                    onClick={() => onDuplicateStep(step.id)}
                  >
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn wf-icon-btn-danger"
                    title="Delete step"
                    aria-label="Delete step"
                    onClick={() => onDeleteStep(step.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}

              <div
                role="button"
                tabIndex={0}
                className="wf-node"
                data-selected={selected}
                data-disabled={isMuted}
                data-invalid={issue?.level ?? undefined}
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
                      <span className="wf-node-eyebrow-badges">
                        {isMuted && <span className="wf-chip wf-chip-amber" style={{ height: 18, fontSize: 10.5, padding: "0 6px" }}>Muted</span>}
                      </span>
                    </div>
                    <div className="wf-node-title">{title}</div>
                    <div className="wf-node-summary">{summary}</div>
                  </div>
                </div>

                {showFooter && (
                  <div className="wf-node-footer">
                    <div className="wf-step-stats">
                      {count && count.ok > 0 && (
                        <span className="wf-stat-pill" data-kind="ok" title="Succeeded">
                          {count.ok} ok
                        </span>
                      )}
                      {count && count.waiting > 0 && (
                        <span className="wf-stat-pill" data-kind="waiting" title="Waiting">
                          {count.waiting} waiting
                        </span>
                      )}
                      {count && count.failed > 0 && (
                        <span className="wf-stat-pill" data-kind="failed" title="Failed">
                          {count.failed} failed
                        </span>
                      )}
                      {count && count.total > 0 && count.ok === 0 && count.waiting === 0 && count.failed === 0 && (
                        <span className="wf-stat-pill">{count.total} runs</span>
                      )}
                      {step.onError === "continue" && (
                        <span className="wf-stat-pill" title="Continues workflow if this step fails">
                          Continue on error
                        </span>
                      )}
                    </div>
                    {issue && (
                      <span
                        className="wf-valid-badge"
                        data-level={issue.level}
                        title={issue.message}
                      >
                        {issue.level === "error" ? <AlertCircle size={12} /> : <AlertTriangle size={12} />}
                        <span>{issue.message}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );

          return (
            <div key={step.id} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
              {step.type === "branch" ? (
                <div className="wf-branch-block">
                  {card}
                  <div className="wf-connector-line" />
                  {isCollapsed ? (
                    <button
                      type="button"
                      className="wf-branch-collapsed"
                      onClick={() => toggleCollapse(step.id)}
                    >
                      <ChevronRight size={13} />
                      <span>
                        {step.config.yesLabel || "Yes"} ({countSteps(step.config.yesSteps)}) ·{" "}
                        {step.config.noLabel || "No"} ({countSteps(step.config.noSteps)}) — expand
                      </span>
                    </button>
                  ) : (
                    <div className="wf-branch-split">
                      <div className="wf-branch-track">
                        <span className="wf-branch-pill" data-track="yes">
                          {step.config.yesLabel || "Yes"}
                        </span>
                        {renderList(step.config.yesSteps, step.id, "yes")}
                        <div className="wf-branch-tail" />
                      </div>
                      <div className="wf-branch-track">
                        <span className="wf-branch-pill" data-track="no">
                          {step.config.noLabel || "No"}
                        </span>
                        {renderList(step.config.noSteps, step.id, "no")}
                        <div className="wf-branch-tail" />
                      </div>
                    </div>
                  )}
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

  const triggerIssue = validateTriggerConfig(triggerType, triggerConfig, lookups);
  const entryCount = triggerConfig.entryConditions?.conditions.length ?? 0;
  const excludeCount = triggerConfig.excludeConditions?.conditions.length ?? 0;

  return (
    <div className="wf-canvas-wrap">
      <div className="wf-canvas-scroll" ref={scrollRef}>
        <div
          className="wf-canvas-scale"
          style={zoom !== 1 ? { transform: `scale(${zoom})` } : undefined}
        >
          <div className="wf-canvas-inner" ref={innerRef}>
            <div className="wf-node-wrap" data-selected={selectedId === "trigger"} data-step-node-id="trigger">
              <div
                role="button"
                tabIndex={0}
                className="wf-node wf-node-trigger"
                data-selected={selectedId === "trigger"}
                data-invalid={triggerIssue?.level ?? undefined}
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
                      <span>Trigger</span>
                    </div>
                    <div className="wf-node-title">{triggerMeta?.label ?? triggerType}</div>
                    <div className="wf-node-summary">{summarizeTrigger(triggerType, triggerConfig, lookups)}</div>
                  </div>
                </div>
                {(entryCount > 0 || excludeCount > 0 || triggerIssue) && (
                  <div className="wf-node-footer">
                    <div className="wf-step-stats">
                      {entryCount > 0 && (
                        <span className="wf-stat-pill" data-kind="ok">
                          {entryCount} entry filter{entryCount === 1 ? "" : "s"}
                        </span>
                      )}
                      {excludeCount > 0 && (
                        <span className="wf-stat-pill" data-kind="waiting">
                          {excludeCount} exclusion{excludeCount === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                    {triggerIssue && (
                      <span className="wf-valid-badge" data-level={triggerIssue.level} title={triggerIssue.message}>
                        <AlertTriangle size={12} />
                        <span>{triggerIssue.message}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {steps.length === 0 ? (
              <>
                <div className="wf-connector-line" />
                <div className="wf-empty-canvas">
                  <div className="wf-node-title" style={{ fontSize: 14 }}>
                    No steps yet
                  </div>
                  <div className="wf-hint">
                    Add your first action — send a WhatsApp or email, wait for a delay, branch on conditions, or create a follow-up task.
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      className="wf-btn wf-btn-primary wf-btn-sm"
                      style={{ marginTop: 4 }}
                      onClick={() => onRequestInsert({ parentBranchId: null, track: "root", index: 0 })}
                    >
                      <Plus size={14} />
                      Add first step
                    </button>
                  )}
                </div>
                <div className="wf-connector-line" />
              </>
            ) : (
              renderList(steps, null, "root")
            )}

            <div className="wf-end-cap">End of automation</div>
          </div>
        </div>
      </div>

      {/* Floating Zoom & Fit bar */}
      <div className="wf-zoom-bar" role="toolbar" aria-label="Canvas zoom controls">
        <button
          type="button"
          className="wf-icon-btn"
          title="Zoom out"
          aria-label="Zoom out"
          disabled={zoom <= ZOOM_MIN}
          onClick={() => setZoom((z) => Math.max(ZOOM_MIN, Math.round((z - ZOOM_STEP) * 100) / 100))}
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          className="wf-btn wf-btn-xs"
          style={{ border: "none", padding: "0 6px" }}
          title="Reset to 100%"
          onClick={() => setZoom(1)}
        >
          <span className="wf-zoom-pct">{Math.round(zoom * 100)}%</span>
        </button>
        <button
          type="button"
          className="wf-icon-btn"
          title="Zoom in"
          aria-label="Zoom in"
          disabled={zoom >= ZOOM_MAX}
          onClick={() => setZoom((z) => Math.min(ZOOM_MAX, Math.round((z + ZOOM_STEP) * 100) / 100))}
        >
          <Plus size={13} />
        </button>
        <button
          type="button"
          className="wf-icon-btn"
          title="Fit canvas to width"
          aria-label="Fit canvas to width"
          onClick={fitToScreen}
        >
          <Maximize2 size={12} />
        </button>
      </div>
    </div>
  );
}
