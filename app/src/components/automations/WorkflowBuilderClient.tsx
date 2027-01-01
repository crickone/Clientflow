"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Play, Save, Trash2 } from "lucide-react";

import {
  cloneStepWithFreshIds,
  createBlankStep,
  deleteStepInTree,
  findStepById,
  insertStepInTree,
  moveStepInList,
  updateStepInTree,
  type WorkflowDefinition,
  type WorkflowSettings,
  type WorkflowStatus,
  type WorkflowStep,
  type WorkflowStepType,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";
import type { WorkflowBuilderLookups } from "@/lib/workflows/store";

import { StepInspector } from "./StepInspector";
import { StepPickerPopover } from "./StepPickerPopover";
import { WorkflowCanvas, type InsertTarget } from "./WorkflowCanvas";
import { WorkflowRunsPanel } from "./WorkflowRunsPanel";
import { WorkflowTestModal } from "./WorkflowTestModal";
import "./workflows.css";

export function WorkflowBuilderClient({
  initial,
  stepCounts,
  lookups,
  businessName,
  appBaseUrl,
  isAdmin,
}: {
  initial: WorkflowDefinition;
  stepCounts: Record<string, { ok: number; waiting: number; failed: number; total: number }>;
  lookups: WorkflowBuilderLookups | null;
  businessName: string;
  appBaseUrl: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"builder" | "runs" | "settings">("builder");
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [folderId, setFolderId] = useState<number | null>(initial.folderId);
  const [status, setStatus] = useState<WorkflowStatus>(initial.status);
  const [triggerType, setTriggerType] = useState<WorkflowTriggerType>(initial.triggerType);
  const [triggerConfig, setTriggerConfig] = useState<WorkflowTriggerConfig>(initial.triggerConfig);
  const [steps, setSteps] = useState<WorkflowStep[]>(initial.steps);
  const [settings, setSettings] = useState<WorkflowSettings>(initial.settings);
  const [webhookToken, setWebhookToken] = useState<string | null>(initial.webhookToken);

  const [selectedId, setSelectedId] = useState<string>("trigger");
  const [insertTarget, setInsertTarget] = useState<InsertTarget | null>(null);
  const [showTest, setShowTest] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveWorkflow = useCallback(
    async (override?: { status?: WorkflowStatus; regenerateWebhookToken?: boolean }) => {
      if (!isAdmin) return;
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
        const data = await res.json();
        if (!res.ok || !data.ok) {
          setError(data.error || "Could not save workflow.");
        } else {
          setStatus(data.workflow.status);
          setWebhookToken(data.workflow.webhookToken ?? null);
          setDirty(false);
          setSavedNotice(true);
          setTimeout(() => setSavedNotice(false), 1800);
        }
      } catch {
        setError("Network error while saving.");
      } finally {
        setSaving(false);
      }
    },
    [isAdmin, initial.id, name, description, folderId, status, triggerType, triggerConfig, steps, settings],
  );

  // Cmd/Ctrl+S shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (isAdmin) void saveWorkflow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isAdmin, saveWorkflow]);

  function handleInsertStep(type: WorkflowStepType) {
    if (!insertTarget) return;
    const step = createBlankStep(type);
    setSteps((prev) => insertStepInTree(prev, insertTarget, step));
    setSelectedId(step.id);
    setInsertTarget(null);
    setDirty(true);
  }

  function handleDuplicateStep(stepId: string) {
    const src = findStepById(steps, stepId);
    if (!src) return;
    const cloned = cloneStepWithFreshIds(src);
    // Insert right after in root or recursive helper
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
  }

  function handleDeleteStep(stepId: string) {
    setSteps((prev) => deleteStepInTree(prev, stepId));
    if (selectedId === stepId) setSelectedId("trigger");
    setDirty(true);
  }

  async function handleDeleteWorkflow() {
    if (!isAdmin) return;
    if (!window.confirm(`Delete "${name}"? Any waiting runs for this automation will stop.`)) return;
    const res = await fetch(`/api/workflows/${initial.id}`, { method: "DELETE" });
    if (res.ok) router.push("/automations");
  }

  const selectedStep = selectedId === "trigger" ? null : findStepById(steps, selectedId);

  return (
    <div className="wf-builder-shell">
      <header className="wf-topbar">
        <div className="wf-topbar-left">
          <Link href="/automations" className="wf-back-link">
            <ArrowLeft size={15} />
            Automations
          </Link>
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
          {error && <span className="wf-chip wf-chip-red">{error}</span>}
          <button type="button" className="wf-btn" onClick={() => setShowTest(true)}>
            <Play size={13} />
            Test
          </button>
          {isAdmin && (
            <>
              <label className="wf-switch-wrap">
                <button
                  type="button"
                  role="switch"
                  aria-checked={status === "active"}
                  className="wf-switch"
                  data-on={status === "active"}
                  onClick={() => {
                    const next: WorkflowStatus = status === "active" ? "paused" : "active";
                    setStatus(next);
                    void saveWorkflow({ status: next });
                  }}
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
              setSteps((prev) => moveStepInList(prev, id, dir));
              setDirty(true);
            }}
            onDuplicateStep={handleDuplicateStep}
            onDeleteStep={handleDeleteStep}
          />
          <StepInspector
            selectedId={selectedId}
            triggerType={triggerType}
            triggerConfig={triggerConfig}
            webhookToken={webhookToken}
            appBaseUrl={appBaseUrl}
            businessName={businessName}
            step={selectedStep}
            lookups={lookups}
            isAdmin={isAdmin}
            onChangeTrigger={(nextType, nextCfg) => {
              setTriggerType(nextType);
              setTriggerConfig(nextCfg);
              setDirty(true);
            }}
            onRegenerateWebhookToken={() => void saveWorkflow({ regenerateWebhookToken: true })}
            onChangeStep={(nextStep) => {
              setSteps((prev) => updateStepInTree(prev, nextStep.id, () => nextStep));
              setDirty(true);
            }}
            onDeleteStep={handleDeleteStep}
          />
        </div>
      )}

      {tab === "runs" && <WorkflowRunsPanel workflowId={initial.id} isAdmin={isAdmin} />}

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
              <h3 className="wf-card-title">Re-entry &amp; sending hours</h3>
              <div className="wf-field">
                <label className="wf-label">When the same contact triggers this workflow again</label>
                <select
                  className="wf-select"
                  value={settings.reentryPolicy}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    setSettings((prev) => ({
                      ...prev,
                      reentryPolicy: e.target.value as WorkflowSettings["reentryPolicy"],
                    }));
                    setDirty(true);
                  }}
                >
                  <option value="restart">Restart (stop any previous run and start fresh)</option>
                  <option value="allow">Allow multiple runs at the same time</option>
                  <option value="once">Run at most once per contact ever</option>
                </select>
              </div>
              <label className="wf-check-row">
                <input
                  type="checkbox"
                  checked={settings.respectSendingHours}
                  disabled={!isAdmin}
                  onChange={(e) => {
                    setSettings((prev) => ({ ...prev, respectSendingHours: e.target.checked }));
                    setDirty(true);
                  }}
                />
                <span>Respect business sending hours (09:00-21:00) for WhatsApp messages and delays</span>
              </label>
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

      {insertTarget && <StepPickerPopover onPick={handleInsertStep} onClose={() => setInsertTarget(null)} />}
      {showTest && (
        <WorkflowTestModal
          workflowId={initial.id}
          triggerType={triggerType}
          steps={steps}
          lookups={lookups}
          onClose={() => setShowTest(false)}
        />
      )}
    </div>
  );
}
