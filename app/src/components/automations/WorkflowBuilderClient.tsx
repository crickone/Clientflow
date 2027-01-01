"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Folder,
  Play,
  Redo2,
  Save,
  Square,
  Trash2,
  Undo2,
  UserPlus,
  X,
} from "lucide-react";

import { useConfirm } from "@/components/ui/ConfirmDialog";
import {
  cloneStepWithFreshIds,
  createBlankStep,
  defaultSettingsForTrigger,
  deleteStepInTree,
  findStepById,
  insertStepInTree,
  moveStepInList,
  updateStepInTree,
  type WorkflowDefinition,
  type WorkflowPauseInFlightPolicy,
  type WorkflowReentryPolicy,
  type WorkflowSendingHoursMode,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowStep,
  type WorkflowStepType,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";

import { StepInspector } from "./StepInspector";
import { StepPickerPopover } from "./StepPickerPopover";
import { WorkflowCanvas, type InsertTarget } from "./WorkflowCanvas";
import { WorkflowEnrollModal } from "./WorkflowEnrollModal";
import { WorkflowRunsPanel } from "./WorkflowRunsPanel";
import { WorkflowTestModal } from "./WorkflowTestModal";
import {
  countNestedStepsInBranch,
  findDepthOfBranch,
  flattenStepIds,
  type ExtendedWorkflowLookups,
} from "./workflowValidation";
import "./workflows.css";

interface HistorySnapshot {
  steps: WorkflowStep[];
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
}

const MAX_HISTORY = 40;

const DAY_PILLS = [
  { num: 1, short: "Mon" },
  { num: 2, short: "Tue" },
  { num: 3, short: "Wed" },
  { num: 4, short: "Thu" },
  { num: 5, short: "Fri" },
  { num: 6, short: "Sat" },
  { num: 0, short: "Sun" },
];

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function WorkflowBuilderClient({
  initial,
  stepCounts,
  lookups,
  businessName,
  appBaseUrl,
  isAdmin,
  initialTab = "builder",
  currentUserEmail = "",
}: {
  initial: WorkflowDefinition;
  stepCounts: Record<string, { ok: number; waiting: number; failed: number; total: number }>;
  lookups: ExtendedWorkflowLookups | null;
  businessName: string;
  appBaseUrl: string;
  isAdmin: boolean;
  initialTab?: "builder" | "runs" | "settings";
  currentUserEmail?: string;
}) {
  const router = useRouter();
  const confirm = useConfirm();

  const [tab, setTab] = useState<"builder" | "runs" | "settings">(initialTab);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [folderId, setFolderId] = useState<number | null>(initial.folderId);
  const [status, setStatus] = useState<WorkflowStatus>(initial.status);
  const [triggerType, setTriggerType] = useState<WorkflowTriggerType>(initial.triggerType);
  const [triggerConfig, setTriggerConfig] = useState<WorkflowTriggerConfig>(initial.triggerConfig);
  const [steps, setSteps] = useState<WorkflowStep[]>(initial.steps);
  const [settings, setSettings] = useState<WorkflowSettings>(() => ({
    ...defaultSettingsForTrigger(initial.triggerType),
    ...initial.settings,
  }));
  const [webhookToken, setWebhookToken] = useState<string | null>(initial.webhookToken);

  const [selectedId, setSelectedId] = useState<string>("trigger");
  const [insertTarget, setInsertTarget] = useState<InsertTarget | null>(null);
  const [showTest, setShowTest] = useState(false);
  const [showEnroll, setShowEnroll] = useState(false);
  const [runsRefreshTick, setRunsRefreshTick] = useState(0);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Undo / Redo history
  const [past, setPast] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);
  const lastTypingCommitRef = useRef<number>(0);

  const snapshotNow = useCallback(
    (): HistorySnapshot => ({ steps, triggerType, triggerConfig }),
    [steps, triggerType, triggerConfig],
  );

  const pushHistory = useCallback(
    (coalesceTyping = false) => {
      const now = Date.now();
      if (coalesceTyping && now - lastTypingCommitRef.current < 800) {
        return;
      }
      lastTypingCommitRef.current = now;
      const snap = snapshotNow();
      setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snap]);
      setFuture([]);
    },
    [snapshotNow],
  );

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const target = prevPast[prevPast.length - 1];
      setFuture((prevFuture) => [{ steps, triggerType, triggerConfig }, ...prevFuture.slice(0, MAX_HISTORY - 1)]);
      setSteps(target.steps);
      setTriggerType(target.triggerType);
      setTriggerConfig(target.triggerConfig);
      setDirty(true);
      toast.info("Undid last change");
      return prevPast.slice(0, -1);
    });
  }, [steps, triggerType, triggerConfig]);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const target = prevFuture[0];
      setPast((prevPast) => [...prevPast.slice(-(MAX_HISTORY - 1)), { steps, triggerType, triggerConfig }]);
      setSteps(target.steps);
      setTriggerType(target.triggerType);
      setTriggerConfig(target.triggerConfig);
      setDirty(true);
      toast.info("Redid change");
      return prevFuture.slice(1);
    });
  }, [steps, triggerType, triggerConfig]);

  // Warn before browser unload when unsaved changes exist
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const saveWorkflow = useCallback(
    async (override?: { status?: WorkflowStatus; regenerateWebhookToken?: boolean; silent?: boolean }): Promise<boolean> => {
      if (!isAdmin) return false;
      setSaving(true);
      setError(null);
      try {
        const nextStatus = override?.status ?? status;
        const res = await fetch(`/api/workflows/${initial.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            description,
            folderId,
            status: nextStatus,
            triggerType,
            triggerConfig,
            steps,
            settings,
            regenerateWebhookToken: override?.regenerateWebhookToken,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          const msg = data.error || "Could not save workflow.";
          setError(msg);
          toast.error(msg);
          return false;
        }
        setStatus(data.workflow.status);
        setWebhookToken(data.workflow.webhookToken ?? null);
        setDirty(false);
        setSavedNotice(true);
        if (!override?.silent) {
          toast.success(
            override?.status
              ? data.workflow.status === "active"
                ? "Automation activated"
                : "Automation paused"
              : override?.regenerateWebhookToken
                ? "Webhook URL regenerated"
                : "Workflow saved",
          );
        }
        setTimeout(() => setSavedNotice(false), 1800);
        return true;
      } catch {
        const msg = "Network error while saving.";
        setError(msg);
        toast.error(msg);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [isAdmin, initial.id, name, description, folderId, status, triggerType, triggerConfig, steps, settings],
  );

  const handleToggleStatus = useCallback(async () => {
    if (!isAdmin || saving) return;
    const prevStatus = status;
    const next: WorkflowStatus = status === "active" ? "paused" : "active";
    setStatus(next);
    const ok = await saveWorkflow({ status: next });
    if (!ok) {
      setStatus(prevStatus);
    }
  }, [isAdmin, saving, status, saveWorkflow]);

  const handleBackToAutomations = useCallback(async () => {
    if (dirty) {
      const ok = await confirm({
        title: "Leave with unsaved changes?",
        body: "Your recent edits to this automation haven't been saved yet. Leaving now will discard them.",
        confirmLabel: "Discard & leave",
        destructive: true,
      });
      if (!ok) return;
    }
    router.push("/automations");
  }, [dirty, confirm, router]);

  function handleInsertStep(type: WorkflowStepType) {
    if (!insertTarget) return;
    pushHistory(false);
    const step = createBlankStep(type);
    setSteps((prev) => insertStepInTree(prev, insertTarget, step));
    setSelectedId(step.id);
    setInsertTarget(null);
    setDirty(true);
  }

  const handleDuplicateStep = useCallback(
    (stepId: string) => {
      const src = findStepById(steps, stepId);
      if (!src) return;
      pushHistory(false);
      const cloned = cloneStepWithFreshIds(src);
      const insertAfter = (list: WorkflowStep[]): WorkflowStep[] => {
        const idx = list.findIndex((s) => s.id === stepId);
        if (idx !== -1) {
          const copy = [...list];
          copy.splice(idx + 1, 0, cloned);
          return copy;
        }
        return list.map((s) =>
          s.type === "branch"
            ? {
                ...s,
                config: {
                  ...s.config,
                  yesSteps: insertAfter(s.config.yesSteps),
                  noSteps: insertAfter(s.config.noSteps),
                },
              }
            : s,
        );
      };
      setSteps((prev) => insertAfter(prev));
      setSelectedId(cloned.id);
      setDirty(true);
    },
    [steps, pushHistory],
  );

  const handleDeleteStep = useCallback(
    async (stepId: string) => {
      const target = findStepById(steps, stepId);
      if (!target) return;
      if (target.type === "branch") {
        const nestedCount = countNestedStepsInBranch(target);
        if (nestedCount > 0) {
          const ok = await confirm({
            title: `Delete branch and ${nestedCount} nested step${nestedCount === 1 ? "" : "s"}?`,
            body: "Deleting this If / Else branch also removes every step inside its Yes and No tracks. You can press Cmd+Z to undo.",
            confirmLabel: "Delete branch",
            destructive: true,
          });
          if (!ok) return;
        }
      }
      pushHistory(false);
      setSteps((prev) => deleteStepInTree(prev, stepId));
      if (selectedId === stepId) setSelectedId("trigger");
      setDirty(true);
    },
    [steps, selectedId, confirm, pushHistory],
  );

  const handleToggleStepDisabled = useCallback(
    (stepId: string) => {
      pushHistory(false);
      setSteps((prev) =>
        updateStepInTree(prev, stepId, (s) => ({
          ...s,
          disabled: !s.disabled,
        })),
      );
      setDirty(true);
    },
    [pushHistory],
  );

  async function handleStopAllWaiting() {
    if (!isAdmin || stoppingAll) return;
    const ok = await confirm({
      title: `Stop all waiting runs for "${name}"?`,
      body: "All active and waiting runs will be marked stopped immediately so no further scheduled steps fire.",
      confirmLabel: "Stop all waiting runs",
      destructive: true,
    });
    if (!ok) return;
    setStoppingAll(true);
    try {
      const res = await fetch(`/api/workflows/${initial.id}/runs/stop-all`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Stopped from workflow settings" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        toast.success(`Stopped ${data.stopped ?? 0} waiting run(s)`);
        setRunsRefreshTick((n) => n + 1);
      } else {
        toast.error(data.error || "Could not stop waiting runs.");
      }
    } catch {
      toast.error("Network error while stopping waiting runs.");
    } finally {
      setStoppingAll(false);
    }
  }

  async function handleDeleteWorkflow() {
    if (!isAdmin) return;
    const ok = await confirm({
      title: `Delete "${name}"?`,
      body: "Any waiting runs for this automation will stop immediately. This cannot be undone.",
      confirmLabel: "Delete automation",
      destructive: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/workflows/${initial.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok !== false) {
        setDirty(false);
        toast.success(`Deleted "${name}"`);
        router.push("/automations");
      } else {
        toast.error(data.error || "Could not delete automation.");
      }
    } catch {
      toast.error("Network error while deleting automation.");
    }
  }

  // Global keyboard shortcuts (Save, Undo/Redo, Canvas navigation, Duplicate, Delete)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === "s") {
        e.preventDefault();
        if (isAdmin) void saveWorkflow();
        return;
      }

      if (showTest || showEnroll || insertTarget) return;
      if (isEditableElement(e.target)) return;

      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && key === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (tab !== "builder") return;

      if (mod && key === "d" && isAdmin && selectedId !== "trigger") {
        e.preventDefault();
        handleDuplicateStep(selectedId);
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && isAdmin && selectedId !== "trigger") {
        e.preventDefault();
        void handleDeleteStep(selectedId);
        return;
      }

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const ordered = ["trigger", ...flattenStepIds(steps)];
        const curIdx = ordered.indexOf(selectedId);
        if (curIdx !== -1) {
          const nextIdx =
            e.key === "ArrowDown"
              ? Math.min(ordered.length - 1, curIdx + 1)
              : Math.max(0, curIdx - 1);
          if (nextIdx !== curIdx) {
            e.preventDefault();
            setSelectedId(ordered[nextIdx]);
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    isAdmin,
    tab,
    steps,
    selectedId,
    showTest,
    showEnroll,
    insertTarget,
    saveWorkflow,
    handleUndo,
    handleRedo,
    handleDuplicateStep,
    handleDeleteStep,
  ]);

  const selectedStep = selectedId === "trigger" ? null : findStepById(steps, selectedId);

  const insertContext = useMemo(() => {
    if (!insertTarget) return { label: undefined, disableBranch: false };
    const depth = findDepthOfBranch(steps, insertTarget.parentBranchId);
    const label =
      insertTarget.track === "yes"
        ? "Adding inside Yes branch"
        : insertTarget.track === "no"
          ? "Adding inside No branch"
          : insertTarget.index === 0
            ? "Adding right after Trigger"
            : `Adding at position ${insertTarget.index + 1}`;
    return { label, disableBranch: depth >= 6 };
  }, [insertTarget, steps]);

  const sendingMode: WorkflowSendingHoursMode =
    settings.sendingHoursMode ?? (settings.respectSendingHours ? "global" : "always");

  const customWindow = settings.customSendingWindow ??
    lookups?.defaultSendingWindow ?? { start: "09:00", end: "21:00", days: [1, 2, 3, 4, 5, 6, 0] };

  const activeTimeZone = settings.timeZone || lookups?.timeZone || "Europe/Dublin";

  const defaultWindowText = lookups?.defaultSendingWindow
    ? `${lookups.defaultSendingWindow.start}–${lookups.defaultSendingWindow.end}`
    : "09:00–21:00";

  return (
    <div className="wf-builder-shell">
      <header className="wf-topbar">
        <div className="wf-topbar-left">
          <button type="button" className="wf-back-link" onClick={() => void handleBackToAutomations()}>
            <ArrowLeft size={15} />
            Automations
          </button>
          <input
            type="text"
            className="wf-title-input"
            value={name}
            disabled={!isAdmin}
            aria-label="Automation name"
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
          />
          {lookups && (
            <div className="wf-topbar-folder" title="Automation folder">
              <Folder size={13} style={{ flexShrink: 0 }} />
              <select
                aria-label="Automation folder"
                value={folderId != null ? String(folderId) : ""}
                disabled={!isAdmin}
                onChange={(e) => {
                  setFolderId(e.target.value ? Number(e.target.value) : null);
                  setDirty(true);
                }}
              >
                <option value="">Unfiled</option>
                {lookups.folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {dirty && <span className="wf-chip wf-chip-amber">Unsaved</span>}
        </div>

        <div className="wf-topbar-center">
          <div className="wf-segmented" role="tablist">
            {(["builder", "runs", "settings"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className="wf-seg-btn"
                data-active={tab === t}
                onClick={() => setTab(t)}
              >
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="wf-topbar-right">
          {isAdmin && tab === "builder" && (
            <div className="wf-row" style={{ gap: 2 }}>
              <button
                type="button"
                className="wf-icon-btn"
                title="Undo (Cmd+Z)"
                aria-label="Undo"
                disabled={past.length === 0}
                onClick={handleUndo}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="wf-icon-btn"
                title="Redo (Cmd+Shift+Z)"
                aria-label="Redo"
                disabled={future.length === 0}
                onClick={handleRedo}
              >
                <Redo2 size={14} />
              </button>
            </div>
          )}
          {isAdmin && (
            <>
              <button type="button" className="wf-btn" onClick={() => setShowTest(true)}>
                <Play size={13} />
                Test
              </button>
              <button type="button" className="wf-btn" onClick={() => setShowEnroll(true)}>
                <UserPlus size={13} />
                Run now
              </button>
              <label className="wf-switch-wrap">
                <button
                  type="button"
                  role="switch"
                  aria-checked={status === "active"}
                  className="wf-switch"
                  data-on={status === "active"}
                  disabled={saving}
                  onClick={() => void handleToggleStatus()}
                >
                  <span className="wf-switch-thumb" />
                </button>
                <span>{status === "active" ? "Active" : status === "draft" ? "Draft" : "Paused"}</span>
              </label>
              <button
                type="button"
                className="wf-btn wf-btn-primary"
                disabled={saving}
                onClick={() => void saveWorkflow()}
              >
                {savedNotice ? <Check size={14} /> : <Save size={14} />}
                {saving ? "Saving..." : savedNotice ? "Saved" : "Save"}
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="wf-banner wf-banner-error" role="alert">
          <div className="wf-banner-inner">
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
          <button
            type="button"
            className="wf-icon-btn"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            style={{ color: "inherit" }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {tab === "builder" && (
        <div className="wf-workspace">
          <WorkflowCanvas
            triggerType={triggerType}
            triggerConfig={triggerConfig}
            steps={steps}
            selectedId={selectedId}
            stepCounts={stepCounts}
            lookups={lookups}
            isAdmin={isAdmin}
            onSelect={setSelectedId}
            onRequestInsert={setInsertTarget}
            onMoveStep={(id, dir) => {
              pushHistory(false);
              setSteps((prev) => moveStepInList(prev, id, dir));
              setDirty(true);
            }}
            onDuplicateStep={handleDuplicateStep}
            onToggleStepDisabled={handleToggleStepDisabled}
            onDeleteStep={(id) => void handleDeleteStep(id)}
          />
          <StepInspector
            workflowId={initial.id}
            selectedId={selectedId}
            triggerType={triggerType}
            triggerConfig={triggerConfig}
            settings={settings}
            webhookToken={webhookToken}
            lastWebhookPayload={initial.lastWebhookPayload}
            lastWebhookAt={initial.lastWebhookAt}
            appBaseUrl={appBaseUrl}
            businessName={businessName}
            currentUserEmail={currentUserEmail}
            step={selectedStep}
            lookups={lookups}
            isAdmin={isAdmin}
            onChangeTrigger={(nextType, nextCfg, resetSettings) => {
              pushHistory(false);
              setTriggerType(nextType);
              setTriggerConfig(nextCfg);
              if (resetSettings) {
                const defaults = defaultSettingsForTrigger(nextType);
                setSettings((prev) => ({
                  ...prev,
                  stopOnReply: defaults.stopOnReply,
                  stopOnBooked: defaults.stopOnBooked,
                  stopOnPurchased: defaults.stopOnPurchased,
                  stopOnLost: defaults.stopOnLost,
                  stopOnNoShow: defaults.stopOnNoShow,
                }));
              }
              setDirty(true);
            }}
            onRegenerateWebhookToken={() => void saveWorkflow({ regenerateWebhookToken: true })}
            onChangeStep={(nextStep) => {
              pushHistory(true);
              setSteps((prev) => updateStepInTree(prev, nextStep.id, () => nextStep));
              setDirty(true);
            }}
            onDuplicateStep={handleDuplicateStep}
            onDeleteStep={(id) => void handleDeleteStep(id)}
          />
        </div>
      )}

      {tab === "runs" && (
        <WorkflowRunsPanel
          workflowId={initial.id}
          workflowName={name}
          isAdmin={isAdmin}
          refreshTick={runsRefreshTick}
          onOpenEnroll={isAdmin ? () => setShowEnroll(true) : undefined}
          onSelectStep={(stepId) => {
            if (findStepById(steps, stepId)) {
              setSelectedId(stepId);
              setTab("builder");
            } else {
              toast.info("That step is no longer in this workflow.");
            }
          }}
        />
      )}

      {tab === "settings" && (
        <div className="wf-panel-scroll">
          <div className="wf-settings-wrap">
            <div className="wf-card">
              <h3 className="wf-card-title">Details</h3>
              <div className="wf-field">
                <label className="wf-label">Folder</label>
                <select
                  className="wf-select"
                  value={folderId != null ? String(folderId) : ""}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    setFolderId(e.target.value ? Number(e.target.value) : null);
                    setDirty(true);
                  }}
                >
                  <option value="">Unfiled</option>
                  {(lookups?.folders ?? []).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="wf-field">
                <label className="wf-label">Description</label>
                <textarea
                  className="wf-textarea"
                  style={{ minHeight: 74 }}
                  placeholder="Optional note explaining what this automation does..."
                  value={description}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setDirty(true);
                  }}
                />
              </div>
            </div>

            <div className="wf-card">
              <h3 className="wf-card-title">Auto-stop rules</h3>
              <span className="wf-hint">
                Automatically cancel waiting steps for a contact when they take action so you never send awkward follow-ups.
              </span>
              {(
                [
                  ["stopOnReply", "Stop when the contact replies on WhatsApp, email, or DM"],
                  ["stopOnBooked", "Stop when the contact books an appointment or moves to Booked"],
                  ["stopOnPurchased", "Stop when the contact completes a purchase or moves to Won"],
                  ["stopOnLost", "Stop when the lead is marked Lost"],
                  ["stopOnNoShow", "Stop when the contact is marked No-show"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="wf-check-row">
                  <input
                    type="checkbox"
                    checked={settings[key]}
                    disabled={!isAdmin}
                    onChange={(e) => {
                      setSettings((prev) => ({ ...prev, [key]: e.target.checked }));
                      setDirty(true);
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="wf-card">
              <h3 className="wf-card-title">Re-entry &amp; pause policy</h3>
              <div className="wf-field">
                <label className="wf-label">When the same contact triggers this workflow again</label>
                <select
                  className="wf-select"
                  value={settings.reentryPolicy}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    setSettings((prev) => ({
                      ...prev,
                      reentryPolicy: e.target.value as WorkflowReentryPolicy,
                    }));
                    setDirty(true);
                  }}
                >
                  <option value="restart">Restart (stop any previous run and start fresh)</option>
                  <option value="skip_if_active">Skip if contact already has an active or waiting run</option>
                  <option value="allow">Allow multiple runs at the same time</option>
                  <option value="once">Run at most once per contact ever</option>
                </select>
              </div>

              {settings.reentryPolicy !== "once" && (
                <div className="wf-field">
                  <label className="wf-label">Re-entry cooldown (hours, optional)</label>
                  <input
                    type="number"
                    min={0}
                    max={8760}
                    className="wf-input"
                    style={{ maxWidth: 180 }}
                    placeholder="No cooldown"
                    value={settings.reentryCooldownHours ?? ""}
                    disabled={!isAdmin}
                    onChange={(e) => {
                      const v = e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0);
                      setSettings((prev) => ({ ...prev, reentryCooldownHours: v }));
                      setDirty(true);
                    }}
                  />
                  <span className="wf-hint">Prevent the same contact from re-entering within this many hours.</span>
                </div>
              )}

              <div className="wf-field">
                <label className="wf-label">When this automation is paused</label>
                <select
                  className="wf-select"
                  value={settings.pauseInFlightPolicy ?? "hold"}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    setSettings((prev) => ({
                      ...prev,
                      pauseInFlightPolicy: e.target.value as WorkflowPauseInFlightPolicy,
                    }));
                    setDirty(true);
                  }}
                >
                  <option value="hold">Hold waiting runs until reactivated (recommended)</option>
                  <option value="cancel">Cancel all waiting runs immediately</option>
                  <option value="continue">Allow already-waiting runs to finish</option>
                </select>
              </div>

              {isAdmin && (
                <div className="wf-row" style={{ justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--hairline)" }}>
                  <span className="wf-hint">Cancel all currently waiting runs for this automation right now.</span>
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm wf-btn-danger"
                    disabled={stoppingAll}
                    onClick={() => void handleStopAllWaiting()}
                  >
                    <Square size={11} />
                    {stoppingAll ? "Stopping..." : "Stop all waiting runs"}
                  </button>
                </div>
              )}
            </div>

            <div className="wf-card">
              <div className="wf-row" style={{ justifyContent: "space-between" }}>
                <h3 className="wf-card-title">Sending hours &amp; schedule</h3>
                <span className="wf-chip">{activeTimeZone}</span>
              </div>
              <div className="wf-field">
                <label className="wf-label">Quiet-hours mode</label>
                <select
                  className="wf-select"
                  value={sendingMode}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    const nextMode = e.target.value as WorkflowSendingHoursMode;
                    setSettings((prev) => ({
                      ...prev,
                      sendingHoursMode: nextMode,
                      respectSendingHours: nextMode !== "always",
                      customSendingWindow:
                        nextMode === "custom" ? (prev.customSendingWindow ?? customWindow) : prev.customSendingWindow,
                    }));
                    setDirty(true);
                  }}
                >
                  <option value="global">Use clinic default ({defaultWindowText})</option>
                  <option value="custom">Custom schedule for this workflow</option>
                  <option value="always">Send anytime (24/7, ignore quiet hours)</option>
                </select>
              </div>

              {sendingMode === "global" && (
                <div className="wf-hint">
                  Uses your global sending window ({defaultWindowText} in {activeTimeZone}).{" "}
                  <Link href="/settings/lead-follow-ups" style={{ color: "var(--accent)", textDecoration: "underline" }}>
                    Edit clinic default
                  </Link>
                </div>
              )}

              {sendingMode === "custom" && (
                <>
                  <div className="wf-row">
                    <div className="wf-field" style={{ flex: 1 }}>
                      <label className="wf-label">Start time</label>
                      <input
                        type="time"
                        className="wf-input"
                        value={customWindow.start}
                        disabled={!isAdmin}
                        onChange={(e) => {
                          setSettings((prev) => ({
                            ...prev,
                            customSendingWindow: { ...customWindow, start: e.target.value },
                          }));
                          setDirty(true);
                        }}
                      />
                    </div>
                    <div className="wf-field" style={{ flex: 1 }}>
                      <label className="wf-label">End time</label>
                      <input
                        type="time"
                        className="wf-input"
                        value={customWindow.end}
                        disabled={!isAdmin}
                        onChange={(e) => {
                          setSettings((prev) => ({
                            ...prev,
                            customSendingWindow: { ...customWindow, end: e.target.value },
                          }));
                          setDirty(true);
                        }}
                      />
                    </div>
                  </div>
                  <div className="wf-field">
                    <label className="wf-label">Allowed days</label>
                    <div className="wf-day-pills">
                      {DAY_PILLS.map((d) => {
                        const active = customWindow.days.includes(d.num);
                        return (
                          <button
                            key={d.num}
                            type="button"
                            className="wf-day-btn"
                            data-active={active}
                            disabled={!isAdmin}
                            onClick={() => {
                              const nextDays = active
                                ? customWindow.days.filter((x) => x !== d.num)
                                : [...customWindow.days, d.num];
                              setSettings((prev) => ({
                                ...prev,
                                customSendingWindow: {
                                  ...customWindow,
                                  days: nextDays.length > 0 ? nextDays : [d.num],
                                },
                              }));
                              setDirty(true);
                            }}
                          >
                            {d.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>

            {isAdmin && (
              <div className="wf-card">
                <h3 className="wf-card-title">Danger zone</h3>
                <div className="wf-row" style={{ justifyContent: "space-between" }}>
                  <span className="wf-hint">Permanently delete this automation and cancel any waiting runs.</span>
                  <button type="button" className="wf-btn wf-btn-danger" onClick={() => void handleDeleteWorkflow()}>
                    <Trash2 size={14} />
                    Delete automation
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {insertTarget && (
        <StepPickerPopover
          contextLabel={insertContext.label}
          disableBranch={insertContext.disableBranch}
          onPick={handleInsertStep}
          onClose={() => setInsertTarget(null)}
        />
      )}

      {showTest && (
        <WorkflowTestModal
          workflowId={initial.id}
          triggerType={triggerType}
          triggerConfig={triggerConfig}
          settings={settings}
          steps={steps}
          lookups={lookups}
          lastWebhookPayload={initial.lastWebhookPayload}
          onClose={() => setShowTest(false)}
        />
      )}

      {showEnroll && (
        <WorkflowEnrollModal
          workflowId={initial.id}
          workflowName={name}
          triggerType={triggerType}
          lookups={lookups}
          onClose={() => setShowEnroll(false)}
          onEnrolled={() => setRunsRefreshTick((n) => n + 1)}
        />
      )}
    </div>
  );
}
