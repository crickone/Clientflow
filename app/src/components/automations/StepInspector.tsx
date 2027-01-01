"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";

import { useConfirm } from "@/components/ui/ConfirmDialog";
import {
  CONDITION_FIELDS,
  CONDITION_OPERATORS,
  STEP_CATALOG_MAP,
  TRIGGER_GROUP_LABELS,
  WORKFLOW_TRIGGERS,
  makeStepId,
  renderWorkflowTemplate,
  type ConditionField,
  type ConditionOperator,
  type ConditionRule,
  type FilterStepConfig,
  type IntervalUnit,
  type TriggerGroup,
  type UpdatableLeadField,
  type WorkflowSettings,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";

import { VariableInserter, VarTextInput, VarTextarea } from "./VariableInserter";
import {
  extractWebhookLeafPaths,
  isValidJsonTemplate,
  stageRefMatchesLookup,
  type ExtendedWorkflowLookups,
} from "./workflowValidation";

const TRIGGER_GROUPS: TriggerGroup[] = ["leads", "appointments", "sales", "clients", "integrations"];

const DAY_LABELS = [
  { num: 1, short: "Mon" },
  { num: 2, short: "Tue" },
  { num: 3, short: "Wed" },
  { num: 4, short: "Thu" },
  { num: 5, short: "Fri" },
  { num: 6, short: "Sat" },
  { num: 0, short: "Sun" },
];

const BOOLEAN_LEAD_FIELDS = new Set<UpdatableLeadField>([
  "do_not_contact",
  "do_not_call",
  "marketing_consent",
]);

function HeaderValueInput({
  value,
  onChange,
  triggerType,
  customFields,
  lastWebhookPayload,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  triggerType: WorkflowTriggerType;
  customFields?: { key: string; label: string }[];
  lastWebhookPayload?: Record<string, unknown> | null;
  disabled: boolean;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, minWidth: 0 }}>
      <input
        ref={ref}
        type="text"
        className="wf-input"
        placeholder="Value"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <VariableInserter
        inputRef={ref}
        value={value}
        onChange={onChange}
        triggerType={triggerType}
        customFields={customFields}
        lastWebhookPayload={lastWebhookPayload}
        disabled={disabled}
      />
    </div>
  );
}

function ConditionListEditor({
  title = "Match conditions",
  match,
  conditions,
  disabled,
  allowEmpty = false,
  lookups,
  lastWebhookPayload,
  onChange,
}: {
  title?: string;
  match: "all" | "any";
  conditions: ConditionRule[];
  disabled: boolean;
  allowEmpty?: boolean;
  lookups: ExtendedWorkflowLookups | null;
  lastWebhookPayload?: Record<string, unknown> | null;
  onChange: (next: FilterStepConfig) => void;
}) {
  const webhookPaths = extractWebhookLeafPaths(lastWebhookPayload, 10);

  function updateRule(idx: number, patch: Partial<ConditionRule>) {
    const next = conditions.map((c, i) => {
      if (i !== idx) return c;
      const merged = { ...c, ...patch };
      if (patch.field && patch.field !== c.field) {
        const meta = CONDITION_FIELDS.find((f) => f.value === patch.field);
        const firstOp = CONDITION_OPERATORS.find((o) => o.forKinds.includes(meta?.kind ?? "text"));
        if (firstOp) merged.operator = firstOp.value;
        merged.value = "";
        merged.fieldPath = null;
      }
      return merged;
    });
    onChange({ match, conditions: next });
  }

  return (
    <div className="wf-field" style={{ gap: 10 }}>
      <div className="wf-row" style={{ justifyContent: "space-between" }}>
        <span className="wf-label">{title}</span>
        {conditions.length > 0 && (
          <select
            className="wf-select"
            style={{ width: "auto", padding: "4px 8px", fontSize: 12.5 }}
            value={match}
            disabled={disabled}
            onChange={(e) => onChange({ match: e.target.value as "all" | "any", conditions })}
          >
            <option value="all">All conditions (AND)</option>
            <option value="any">Any condition (OR)</option>
          </select>
        )}
      </div>

      {conditions.map((rule, idx) => {
        const fieldMeta = CONDITION_FIELDS.find((f) => f.value === rule.field) ?? CONDITION_FIELDS[0];
        const ops = CONDITION_OPERATORS.filter((o) => o.forKinds.includes(fieldMeta.kind));
        const needsValue = !["is_true", "is_false", "is_empty", "is_not_empty"].includes(rule.operator);
        const canRemove = !disabled && (allowEmpty || conditions.length > 1);
        const listId = `wf-cond-dl-${rule.id}`;

        return (
          <div key={rule.id} className="wf-cond-card">
            <div className="wf-row">
              <select
                className="wf-select"
                value={rule.field}
                disabled={disabled}
                onChange={(e) => updateRule(idx, { field: e.target.value as ConditionField })}
              >
                {CONDITION_FIELDS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              {canRemove && (
                <button
                  type="button"
                  className="wf-icon-btn wf-icon-btn-danger"
                  title="Remove condition"
                  aria-label="Remove condition"
                  onClick={() => onChange({ match, conditions: conditions.filter((_, i) => i !== idx) })}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>

            {rule.field === "webhook_field" && (
              <div className="wf-field" style={{ gap: 5 }}>
                <input
                  type="text"
                  className="wf-input"
                  placeholder="JSON path (e.g. data.plan or source)"
                  value={rule.fieldPath ?? ""}
                  disabled={disabled}
                  onChange={(e) => updateRule(idx, { fieldPath: e.target.value })}
                />
                {webhookPaths.length > 0 && !disabled && (
                  <div className="wf-var-chips">
                    {webhookPaths.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className="wf-var-chip"
                        onClick={() => updateRule(idx, { fieldPath: p })}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {rule.field === "custom_field" && (
              lookups?.customFields && lookups.customFields.length > 0 ? (
                <select
                  className="wf-select"
                  value={rule.fieldPath ?? ""}
                  disabled={disabled}
                  onChange={(e) => updateRule(idx, { fieldPath: e.target.value || null })}
                >
                  <option value="">Choose custom field...</option>
                  {lookups.customFields.map((cf) => (
                    <option key={cf.key} value={cf.key}>
                      {cf.label} ({cf.key})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className="wf-input"
                  placeholder="Custom field key (e.g. goal)"
                  value={rule.fieldPath ?? ""}
                  disabled={disabled}
                  onChange={(e) => updateRule(idx, { fieldPath: e.target.value })}
                />
              )
            )}

            <select
              className="wf-select"
              value={rule.operator}
              disabled={disabled}
              onChange={(e) => updateRule(idx, { operator: e.target.value as ConditionOperator })}
            >
              {ops.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>

            {needsValue && (
              <>
                {rule.field === "lead_stage" && (rule.operator === "equals" || rule.operator === "not_equals") && (lookups?.stages?.length ?? 0) > 0 ? (
                  <select
                    className="wf-select"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  >
                    <option value="">Choose stage...</option>
                    {lookups!.stages.map((st) => (
                      <option key={st.id} value={st.name}>
                        {st.pipelineName}: {st.name}
                      </option>
                    ))}
                  </select>
                ) : rule.field === "contact_type" ? (
                  <select
                    className="wf-select"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  >
                    <option value="">Choose type...</option>
                    <option value="lead">Lead</option>
                    <option value="client">Client</option>
                  </select>
                ) : rule.field === "reply_channel" ? (
                  <select
                    className="wf-select"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  >
                    <option value="">Choose channel...</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="email">Email</option>
                    <option value="dm">Instagram / Messenger DM</option>
                  </select>
                ) : rule.field === "assigned_staff_id" && (lookups?.staff?.length ?? 0) > 0 ? (
                  <select
                    className="wf-select"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  >
                    <option value="">Choose staff member...</option>
                    {lookups!.staff.map((u) => (
                      <option key={u.id} value={String(u.id)}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                ) : rule.field === "day_of_week" && (rule.operator === "equals" || rule.operator === "not_equals") ? (
                  <select
                    className="wf-select"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  >
                    <option value="">Choose day...</option>
                    {DAY_LABELS.map((d) => (
                      <option key={d.num} value={d.short.toLowerCase()}>
                        {d.short}
                      </option>
                    ))}
                  </select>
                ) : rule.field === "time_of_day" ? (
                  <input
                    type="time"
                    className="wf-input"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  />
                ) : rule.field === "lead_score" && !["in_list", "not_in_list"].includes(rule.operator) ? (
                  <input
                    type="number"
                    className="wf-input"
                    placeholder="e.g. 60"
                    value={rule.value ?? ""}
                    disabled={disabled}
                    onChange={(e) => updateRule(idx, { value: e.target.value })}
                  />
                ) : (
                  <>
                    <input
                      type="text"
                      className="wf-input"
                      list={
                        rule.field === "has_tag" ||
                        rule.field === "therapy_interest" ||
                        rule.field === "offer_name" ||
                        rule.field === "lead_stage"
                          ? listId
                          : undefined
                      }
                      placeholder={
                        rule.operator === "contains_any" || rule.operator === "in_list" || rule.operator === "not_in_list"
                          ? "comma-separated values (e.g. hbot, sauna)"
                          : "Value..."
                      }
                      value={rule.value ?? ""}
                      disabled={disabled}
                      onChange={(e) => updateRule(idx, { value: e.target.value })}
                    />
                    {rule.field === "has_tag" && (lookups?.tags?.length ?? 0) > 0 && (
                      <>
                        <datalist id={listId}>
                          {lookups!.tags.map((t) => (
                            <option key={t.slug} value={t.label} />
                          ))}
                        </datalist>
                        {!disabled && (
                          <div className="wf-var-chips">
                            {lookups!.tags.slice(0, 8).map((t) => (
                              <button
                                key={t.slug}
                                type="button"
                                className="wf-var-chip"
                                onClick={() => updateRule(idx, { value: t.label })}
                              >
                                {t.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                    {rule.field === "therapy_interest" && (lookups?.therapies?.length ?? 0) > 0 && (
                      <datalist id={listId}>
                        {lookups!.therapies.map((t) => (
                          <option key={t.id} value={t.name} />
                        ))}
                      </datalist>
                    )}
                    {rule.field === "offer_name" && (lookups?.offers?.length ?? 0) > 0 && (
                      <datalist id={listId}>
                        {lookups!.offers.map((o) => (
                          <option key={o.id} value={o.title} />
                        ))}
                      </datalist>
                    )}
                    {rule.field === "lead_stage" && (lookups?.stages?.length ?? 0) > 0 && (
                      <datalist id={listId}>
                        {lookups!.stages.map((st) => (
                          <option key={st.id} value={st.name} />
                        ))}
                      </datalist>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        );
      })}

      {!disabled && (
        <button
          type="button"
          className="wf-btn wf-btn-sm"
          style={{ alignSelf: "flex-start" }}
          onClick={() =>
            onChange({
              match,
              conditions: [
                ...conditions,
                { id: makeStepId("cond"), field: "therapy_interest", operator: "contains", value: "" },
              ],
            })
          }
        >
          <Plus size={13} />
          Add condition
        </button>
      )}
    </div>
  );
}

export function StepInspector({
  workflowId,
  selectedId,
  triggerType,
  triggerConfig,
  settings,
  webhookToken,
  lastWebhookPayload,
  lastWebhookAt,
  appBaseUrl,
  businessName,
  currentUserEmail,
  step,
  lookups,
  isAdmin,
  onChangeTrigger,
  onRegenerateWebhookToken,
  onChangeStep,
  onDuplicateStep,
  onDeleteStep,
}: {
  workflowId: number;
  selectedId: string;
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  settings: WorkflowSettings;
  webhookToken: string | null;
  lastWebhookPayload?: Record<string, unknown> | null;
  lastWebhookAt?: number | null;
  appBaseUrl: string;
  businessName: string;
  currentUserEmail?: string;
  step: WorkflowStep | null;
  lookups: ExtendedWorkflowLookups | null;
  isAdmin: boolean;
  onChangeTrigger: (type: WorkflowTriggerType, config: WorkflowTriggerConfig, resetSettings?: boolean) => void;
  onRegenerateWebhookToken: () => void;
  onChangeStep: (next: WorkflowStep) => void;
  onDuplicateStep: (stepId: string) => void;
  onDeleteStep: (stepId: string) => void;
}) {
  const confirm = useConfirm();
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Live step test-send state
  const [testToEmail, setTestToEmail] = useState(currentUserEmail || "");
  const [testToPhone, setTestToPhone] = useState("");
  const [testingSend, setTestingSend] = useState(false);
  const [testSendResult, setTestSendResult] = useState<{
    ok: boolean;
    message: string;
    snippet?: string;
  } | null>(null);

  useEffect(() => {
    setTestSendResult(null);
  }, [selectedId]);

  const effectiveWindow =
    settings.sendingHoursMode === "custom" && settings.customSendingWindow
      ? `${settings.customSendingWindow.start}–${settings.customSendingWindow.end}`
      : lookups?.defaultSendingWindow
        ? `${lookups.defaultSendingWindow.start}–${lookups.defaultSendingWindow.end}`
        : "clinic sending hours";

  const samplePreviewCtx = {
    firstName: "Aoife",
    lastName: "Murphy",
    fullName: "Aoife Murphy",
    email: "aoife@example.com",
    phone: "+353 87 123 4567",
    therapyInterest: "Hyperbaric Oxygen",
    leadSource: "Facebook",
    leadCampaign: "Spring Recovery",
    leadStage: "New Lead",
    businessName,
    businessPhone: lookups?.businessPhone || "",
    bookingLink: `${appBaseUrl}/book`,
    callDay: "Thursday",
    callTime: "10:30",
    treatment: "Hyperbaric Oxygen",
    appointmentDay: "Thu 14 Jan",
    appointmentTime: "14:00",
    depositLine: "",
    offerName: "Starter Pack",
    offerLink: `${appBaseUrl}/offers/starter`,
    amount: "€99.00",
    webhook: lastWebhookPayload ?? undefined,
  };

  async function runLiveTestSend(activeStep: WorkflowStep) {
    if (!isAdmin || testingSend) return;
    if (activeStep.type === "send_email" && !testToEmail.trim()) {
      toast.error("Enter a test email address first.");
      return;
    }
    if (activeStep.type === "send_whatsapp" && !testToPhone.trim()) {
      toast.error("Enter a test WhatsApp phone number first.");
      return;
    }
    setTestingSend(true);
    setTestSendResult(null);
    try {
      const res = await fetch(`/api/workflows/${workflowId}/test-send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: activeStep,
          toEmail: activeStep.type === "send_email" ? testToEmail.trim() : undefined,
          toPhone: activeStep.type === "send_whatsapp" ? testToPhone.trim() : undefined,
          webhookPayload: lastWebhookPayload ?? undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const msg =
          activeStep.type === "send_webhook"
            ? `HTTP ${data.statusCode ?? 200} OK`
            : `Sent test ${data.channel || "message"}${data.to ? ` to ${data.to}` : ""}`;
        let snippet: string | undefined;
        if (typeof data.responseSnippet === "string" && data.responseSnippet) {
          snippet = data.responseSnippet;
        } else if (typeof data.rendered === "string") {
          snippet = data.rendered;
        } else if (data.rendered && typeof data.rendered === "object") {
          const r = data.rendered as { subject?: unknown; body?: unknown; message?: unknown };
          const parts: string[] = [];
          if (typeof r.subject === "string" && r.subject.trim()) parts.push(`Subject: ${r.subject}`);
          if (typeof r.body === "string" && r.body.trim()) parts.push(r.body);
          else if (typeof r.message === "string" && r.message.trim()) parts.push(r.message);
          snippet = parts.length > 0 ? parts.join("\n\n") : undefined;
        }
        setTestSendResult({ ok: true, message: msg, snippet });
        toast.success(msg);
      } else {
        const err = data.error || `Test failed${data.statusCode ? ` (HTTP ${data.statusCode})` : ""}.`;
        const snippet = typeof data.responseSnippet === "string" ? data.responseSnippet : undefined;
        setTestSendResult({ ok: false, message: err, snippet });
        toast.error(err);
      }
    } catch {
      setTestSendResult({ ok: false, message: "Network error while sending test." });
      toast.error("Network error while sending test.");
    } finally {
      setTestingSend(false);
    }
  }

  // ── Trigger Inspector ───────────────────────────────────────────────────────
  if (selectedId === "trigger" || !step) {
    const webhookUrl = !isAdmin
      ? "Hidden for non-admin staff"
      : webhookToken
        ? `${appBaseUrl}/api/webhooks/workflows/${webhookToken}`
        : "Save workflow to generate webhook URL";
    const stageMissing =
      triggerType === "lead.stage_changed" &&
      Boolean(triggerConfig.stageRef) &&
      !stageRefMatchesLookup(triggerConfig.stageRef, lookups?.stages);
    const entryFilter = triggerConfig.entryConditions ?? { match: "all" as const, conditions: [] };
    const excludeFilter = triggerConfig.excludeConditions ?? { match: "all" as const, conditions: [] };
    const capturedPaths = extractWebhookLeafPaths(lastWebhookPayload, 16);

    async function handleTriggerTypeChange(nextType: WorkflowTriggerType) {
      if (nextType === triggerType) return;
      const hasConfig = Object.entries(triggerConfig).some(
        ([k, v]) => k !== "entryConditions" && k !== "excludeConditions" && v != null && v !== "" && v !== "any",
      );
      if (hasConfig) {
        const ok = await confirm({
          title: "Change workflow trigger?",
          body: "Trigger-specific filters will reset, and recommended auto-stop rules will be updated for the new trigger.",
          confirmLabel: "Change trigger",
        });
        if (!ok) return;
      }
      onChangeTrigger(
        nextType,
        {
          entryConditions: triggerConfig.entryConditions ?? null,
          excludeConditions: triggerConfig.excludeConditions ?? null,
        },
        true,
      );
    }

    return (
      <aside className="wf-inspector">
        <div className="wf-inspector-head">
          <h3 className="wf-inspector-title">Trigger</h3>
          <span className="wf-chip wf-chip-blue">Event</span>
        </div>
        <div className="wf-inspector-body">
          <div className="wf-field">
            <label className="wf-label">When this happens</label>
            <select
              className="wf-select"
              value={triggerType}
              disabled={!isAdmin}
              onChange={(e) => void handleTriggerTypeChange(e.target.value as WorkflowTriggerType)}
            >
              {TRIGGER_GROUPS.map((g) => (
                <optgroup key={g} label={TRIGGER_GROUP_LABELS[g]}>
                  {WORKFLOW_TRIGGERS.filter((t) => t.group === g).map((t) => (
                    <option key={t.type} value={t.type}>
                      {t.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <span className="wf-hint">
              {WORKFLOW_TRIGGERS.find((t) => t.type === triggerType)?.description}
            </span>
          </div>

          {triggerType === "lead.created" && (
            <>
              <div className="wf-field">
                <label className="wf-label">Lead source filter</label>
                <select
                  className="wf-select"
                  value={triggerConfig.source ?? "any"}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeTrigger(triggerType, { ...triggerConfig, source: e.target.value })}
                >
                  <option value="any">Any source</option>
                  <option value="website_or_facebook">Website or Facebook Lead Ad</option>
                  <option value="website">Website form only</option>
                  <option value="facebook">Facebook Lead Ad only</option>
                  <option value="landing">Campaign landing page</option>
                  <option value="manual">Manual entry</option>
                  <option value="webhook">Incoming webhook</option>
                </select>
              </div>
              <div className="wf-field">
                <label className="wf-label">Campaign name contains (optional)</label>
                <input
                  type="text"
                  className="wf-input"
                  placeholder="Leave blank for all campaigns"
                  value={triggerConfig.campaignContains ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeTrigger(triggerType, { ...triggerConfig, campaignContains: e.target.value || null })
                  }
                />
              </div>
            </>
          )}

          {triggerType === "lead.stage_changed" && (
            <div className="wf-field">
              <label className="wf-label">Target pipeline stage</label>
              <select
                className="wf-select"
                value={triggerConfig.stageRef ?? ""}
                disabled={!isAdmin}
                onChange={(e) => onChangeTrigger(triggerType, { ...triggerConfig, stageRef: e.target.value || null })}
              >
                <option value="">Any stage change</option>
                {(lookups?.stages ?? []).map((st) => (
                  <option key={st.id} value={st.ref}>
                    {st.pipelineName}: {st.name}
                  </option>
                ))}
                {stageMissing && triggerConfig.stageRef && (
                  <option value={triggerConfig.stageRef}>Missing stage ({triggerConfig.stageRef})</option>
                )}
              </select>
              {stageMissing && (
                <div className="wf-banner wf-banner-warn" style={{ borderRadius: 8, border: "1px solid" }}>
                  <span className="wf-banner-inner">
                    <AlertTriangle size={14} />
                    This stage no longer exists. Pick a valid pipeline column.
                  </span>
                </div>
              )}
            </div>
          )}

          {triggerType === "lead.replied" && (
            <div className="wf-field">
              <label className="wf-label">Reply channel</label>
              <select
                className="wf-select"
                value={triggerConfig.channel ?? "any"}
                disabled={!isAdmin}
                onChange={(e) => onChangeTrigger(triggerType, { ...triggerConfig, channel: e.target.value })}
              >
                <option value="any">Any channel</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
                <option value="dm">Instagram / Messenger DM</option>
              </select>
            </div>
          )}

          {triggerType === "lead.tag_added" && (
            <div className="wf-field">
              <label className="wf-label">Tag filter (optional)</label>
              <input
                type="text"
                className="wf-input"
                placeholder="Leave blank for any tag (e.g. vip)"
                value={triggerConfig.tagSlug ?? ""}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeTrigger(triggerType, {
                    ...triggerConfig,
                    tagSlug: e.target.value.trim().toLowerCase() || null,
                  })
                }
              />
              {(lookups?.tags?.length ?? 0) > 0 && isAdmin && (
                <div className="wf-var-chips">
                  {lookups!.tags.slice(0, 12).map((t) => (
                    <button
                      key={t.slug}
                      type="button"
                      className="wf-var-chip"
                      onClick={() => onChangeTrigger(triggerType, { ...triggerConfig, tagSlug: t.slug })}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {triggerType === "form.submitted" && (
            <div className="wf-field">
              <label className="wf-label">Public form filter</label>
              {(lookups?.forms?.length ?? 0) > 0 ? (
                <select
                  className="wf-select"
                  value={triggerConfig.formSlug ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeTrigger(triggerType, { ...triggerConfig, formSlug: e.target.value || null })
                  }
                >
                  <option value="">Any public form</option>
                  {lookups!.forms!.map((f) => (
                    <option key={f.id} value={f.shareSlug ?? String(f.id)}>
                      {f.title}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className="wf-input"
                  placeholder="Leave blank for any form, or enter form slug"
                  value={triggerConfig.formSlug ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeTrigger(triggerType, { ...triggerConfig, formSlug: e.target.value.trim() || null })
                  }
                />
              )}
            </div>
          )}

          {(triggerType === "appointment.booked" ||
            triggerType === "appointment.rescheduled" ||
            triggerType === "appointment.cancelled" ||
            triggerType === "appointment.completed" ||
            triggerType === "appointment.no_show") && (
            <div className="wf-field">
              <label className="wf-label">Treatment / service filter</label>
              <select
                className="wf-select"
                value={triggerConfig.therapyId != null ? String(triggerConfig.therapyId) : ""}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeTrigger(triggerType, {
                    ...triggerConfig,
                    therapyId: e.target.value ? Number(e.target.value) : null,
                  })
                }
              >
                <option value="">Any treatment</option>
                {(lookups?.therapies ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(triggerType === "offer.purchased" || triggerType === "checkout.abandoned") && (
            <div className="wf-field">
              <label className="wf-label">Offer / voucher filter</label>
              <select
                className="wf-select"
                value={triggerConfig.offerId != null ? String(triggerConfig.offerId) : ""}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeTrigger(triggerType, {
                    ...triggerConfig,
                    offerId: e.target.value ? Number(e.target.value) : null,
                  })
                }
              >
                <option value="">Any offer or gift voucher</option>
                {(lookups?.offers ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {triggerType === "client.plan_assigned" && (
            <div className="wf-field">
              <label className="wf-label">Plan type</label>
              <select
                className="wf-select"
                value={triggerConfig.planKind ?? "any"}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeTrigger(triggerType, {
                    ...triggerConfig,
                    planKind: e.target.value as "any" | "workout" | "nutrition",
                  })
                }
              >
                <option value="any">Workout or nutrition plan</option>
                <option value="workout">Workout program only</option>
                <option value="nutrition">Nutrition plan only</option>
              </select>
            </div>
          )}

          {triggerType === "webhook.received" && (
            <>
              <div className="wf-field">
                <label className="wf-label">Webhook POST URL</label>
                <div className="wf-code-box">{webhookUrl}</div>
                {isAdmin && (
                  <div className="wf-row">
                    <button
                      type="button"
                      className="wf-btn wf-btn-sm"
                      disabled={!webhookToken}
                      onClick={() => {
                        if (!webhookToken) return;
                        void navigator.clipboard.writeText(webhookUrl);
                        setCopiedUrl(true);
                        toast.success("Webhook URL copied");
                        setTimeout(() => setCopiedUrl(false), 1800);
                      }}
                    >
                      {copiedUrl ? <Check size={13} /> : <Copy size={13} />}
                      {copiedUrl ? "Copied" : "Copy URL"}
                    </button>
                    <button type="button" className="wf-btn wf-btn-sm" onClick={onRegenerateWebhookToken}>
                      <RefreshCw size={13} />
                      Regenerate
                    </button>
                  </div>
                )}
              </div>
              <div className="wf-field">
                <label className="wf-label">Optional secret header (X-Webhook-Secret)</label>
                <input
                  type="text"
                  className="wf-input"
                  placeholder="Optional shared secret"
                  value={triggerConfig.secretHeader ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeTrigger(triggerType, { ...triggerConfig, secretHeader: e.target.value || null })
                  }
                />
                <span className="wf-hint">
                  Use JSON fields in downstream steps with {"{{webhook.first_name}}"}, {"{{webhook.email}}"}, etc.
                </span>
              </div>

              <div className="wf-field">
                <div className="wf-field-head">
                  <span className="wf-label">Last captured webhook payload</span>
                  {lastWebhookAt && (
                    <span className="wf-hint">
                      {new Date(lastWebhookAt).toLocaleString("en-IE", { dateStyle: "short", timeStyle: "short" })}
                    </span>
                  )}
                </div>
                {lastWebhookPayload ? (
                  <>
                    <div className="wf-code-box" style={{ maxHeight: 160, overflowY: "auto", fontSize: 11.5 }}>
                      {JSON.stringify(lastWebhookPayload, null, 2)}
                    </div>
                    {capturedPaths.length > 0 && (
                      <div className="wf-var-chips">
                        {capturedPaths.map((p) => (
                          <button
                            key={p}
                            type="button"
                            className="wf-var-chip"
                            title="Copy variable token"
                            onClick={() => {
                              void navigator.clipboard.writeText(`{{webhook.${p}}}`);
                              toast.success(`Copied {{webhook.${p}}}`);
                            }}
                          >
                            {`{{webhook.${p}}}`}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <span className="wf-hint">
                    No sample captured yet. Send a test POST request to the URL above (works even while paused/draft) and refresh to inspect real payload keys here.
                  </span>
                )}
              </div>
            </>
          )}

          {/* Trigger Entry Conditions (Only run if...) */}
          <div className="wf-section-divider">
            <ConditionListEditor
              title="Only run if... (Entry filter)"
              match={entryFilter.match}
              conditions={entryFilter.conditions}
              disabled={!isAdmin}
              allowEmpty
              lookups={lookups}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(next) =>
                onChangeTrigger(triggerType, {
                  ...triggerConfig,
                  entryConditions: next.conditions.length > 0 ? next : null,
                })
              }
            />
            {entryFilter.conditions.length === 0 && (
              <span className="wf-hint">Optional: require contacts to match rules before starting a run.</span>
            )}
          </div>

          {/* Trigger Exclusion Filters (Skip contact if...) */}
          <div className="wf-section-divider">
            <ConditionListEditor
              title="Skip contact if... (Exclusion filter)"
              match={excludeFilter.match}
              conditions={excludeFilter.conditions}
              disabled={!isAdmin}
              allowEmpty
              lookups={lookups}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(next) =>
                onChangeTrigger(triggerType, {
                  ...triggerConfig,
                  excludeConditions: next.conditions.length > 0 ? next : null,
                })
              }
            />
            {excludeFilter.conditions.length === 0 && (
              <span className="wf-hint">Optional: exclude contacts (e.g. tag &ldquo;vip&rdquo; or &ldquo;do-not-contact&rdquo;) from entering.</span>
            )}
          </div>
        </div>
      </aside>
    );
  }

  // ── Step Inspector ──────────────────────────────────────────────────────────
  const meta = STEP_CATALOG_MAP[step.type];
  const customFields = lookups?.customFields;
  const isMuted = Boolean(step.disabled);
  const retryAttempts = step.retryPolicy?.maxAttempts ?? 1;
  const retryBackoff = step.retryPolicy?.backoffSeconds ?? 300;
  const otherWorkflows = (lookups?.workflows ?? []).filter((w) => w.id !== workflowId);

  const stageMissingForMove =
    step.type === "move_lead_stage" &&
    Boolean(step.config.stageRef) &&
    !stageRefMatchesLookup(step.config.stageRef, lookups?.stages);

  const customJsonInvalid =
    step.type === "send_webhook" &&
    step.config.payloadMode === "custom" &&
    Boolean(step.config.customBodyJson?.trim()) &&
    !isValidJsonTemplate(step.config.customBodyJson ?? "");

  return (
    <aside className="wf-inspector">
      <div className="wf-inspector-head">
        <div style={{ minWidth: 0 }}>
          <h3 className="wf-inspector-title">{meta?.label ?? step.type}</h3>
        </div>
        <div className="wf-row" style={{ gap: 6, flexShrink: 0 }}>
          {isAdmin && (
            <>
              <button
                type="button"
                className={`wf-btn wf-btn-xs ${isMuted ? "wf-chip-amber" : ""}`}
                title={isMuted ? "Unmute step" : "Mute step (skip without deleting)"}
                onClick={() => onChangeStep({ ...step, disabled: !isMuted })}
              >
                {isMuted ? <Eye size={12} /> : <EyeOff size={12} />}
                {isMuted ? "Muted" : "Active"}
              </button>
              <button
                type="button"
                className="wf-icon-btn"
                title="Duplicate step"
                aria-label="Duplicate step"
                onClick={() => onDuplicateStep(step.id)}
              >
                <Copy size={14} />
              </button>
              <button
                type="button"
                className="wf-icon-btn wf-icon-btn-danger"
                title="Delete step"
                aria-label="Delete step"
                onClick={() => onDeleteStep(step.id)}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="wf-inspector-body">
        {meta?.description && <span className="wf-hint">{meta.description}</span>}

        {isMuted && (
          <div className="wf-banner wf-banner-warn" style={{ borderRadius: 8, border: "1px solid" }}>
            <span className="wf-banner-inner">
              <EyeOff size={14} />
              This step is muted — runs will skip it without losing your copy.
            </span>
          </div>
        )}

        <div className="wf-field">
          <label className="wf-label">Step label</label>
          <input
            type="text"
            className="wf-input"
            placeholder={meta?.label}
            value={step.label ?? ""}
            disabled={!isAdmin}
            onChange={(e) => onChangeStep({ ...step, label: e.target.value })}
          />
        </div>

        {/* ── DELAY ── */}
        {step.type === "delay" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Timing mode</label>
              <select
                className="wf-select"
                value={step.config.mode}
                disabled={!isAdmin}
                onChange={(e) => {
                  const nextMode = e.target.value as "after" | "before_event" | "until_time_of_day";
                  onChangeStep({
                    ...step,
                    config: {
                      ...step.config,
                      mode: nextMode,
                      timeOfDay: nextMode === "until_time_of_day" ? (step.config.timeOfDay || "09:00") : step.config.timeOfDay,
                      daysOfWeek:
                        nextMode === "until_time_of_day"
                          ? (step.config.daysOfWeek?.length ? step.config.daysOfWeek : [1, 2, 3, 4, 5])
                          : step.config.daysOfWeek,
                    },
                  });
                }}
              >
                <option value="after">Wait after previous step</option>
                <option value="before_event">Wait until before appointment / call</option>
                <option value="until_time_of_day">Wait until time of day</option>
              </select>
            </div>

            {step.config.mode === "until_time_of_day" ? (
              <>
                <div className="wf-field">
                  <div className="wf-field-head">
                    <label className="wf-label">Time of day</label>
                    {lookups?.timeZone && <span className="wf-chip">{lookups.timeZone}</span>}
                  </div>
                  <input
                    type="time"
                    className="wf-input"
                    value={step.config.timeOfDay ?? "09:00"}
                    disabled={!isAdmin}
                    onChange={(e) =>
                      onChangeStep({
                        ...step,
                        config: { ...step.config, timeOfDay: e.target.value },
                      })
                    }
                  />
                </div>
                <div className="wf-field">
                  <label className="wf-label">Allowed days (leave all unchecked for every day)</label>
                  <div className="wf-day-pills">
                    {DAY_LABELS.map((d) => {
                      const active = (step.config.daysOfWeek ?? []).includes(d.num);
                      return (
                        <button
                          key={d.num}
                          type="button"
                          className="wf-day-btn"
                          data-active={active}
                          disabled={!isAdmin}
                          onClick={() => {
                            const cur = step.config.daysOfWeek ?? [];
                            const next = active ? cur.filter((x) => x !== d.num) : [...cur, d.num];
                            onChangeStep({ ...step, config: { ...step.config, daysOfWeek: next } });
                          }}
                        >
                          {d.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="wf-field">
                  <label className="wf-label">Duration</label>
                  <div className="wf-row">
                    <input
                      type="number"
                      min={0}
                      className="wf-input"
                      style={{ width: 100 }}
                      value={step.config.value}
                      disabled={!isAdmin}
                      onChange={(e) =>
                        onChangeStep({
                          ...step,
                          config: { ...step.config, value: Math.max(0, Number(e.target.value) || 0) },
                        })
                      }
                    />
                    <select
                      className="wf-select"
                      value={step.config.unit}
                      disabled={!isAdmin}
                      onChange={(e) =>
                        onChangeStep({
                          ...step,
                          config: { ...step.config, unit: e.target.value as IntervalUnit },
                        })
                      }
                    >
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>
                </div>

                {step.config.mode === "before_event" && (
                  <label className="wf-check-row">
                    <input
                      type="checkbox"
                      checked={step.config.skipIfPassed ?? true}
                      disabled={!isAdmin}
                      onChange={(e) =>
                        onChangeStep({ ...step, config: { ...step.config, skipIfPassed: e.target.checked } })
                      }
                    />
                    <span>Skip following reminder if this time has already passed (prevents late-booking bursts)</span>
                  </label>
                )}

                <label className="wf-check-row">
                  <input
                    type="checkbox"
                    checked={step.config.respectSendingHours ?? true}
                    disabled={!isAdmin}
                    onChange={(e) =>
                      onChangeStep({ ...step, config: { ...step.config, respectSendingHours: e.target.checked } })
                    }
                  />
                  <span>Wait for sending hours ({effectiveWindow}) if delay ends overnight</span>
                </label>
              </>
            )}
          </>
        )}

        {/* ── FILTER ── */}
        {step.type === "filter" && (
          <ConditionListEditor
            match={step.config.match}
            conditions={step.config.conditions}
            disabled={!isAdmin}
            lookups={lookups}
            lastWebhookPayload={lastWebhookPayload}
            onChange={(next) => onChangeStep({ ...step, config: { ...step.config, ...next } })}
          />
        )}

        {/* ── BRANCH ── */}
        {step.type === "branch" && (
          <>
            <div className="wf-row">
              <div className="wf-field" style={{ flex: 1 }}>
                <label className="wf-label">Yes path label</label>
                <input
                  type="text"
                  className="wf-input"
                  value={step.config.yesLabel ?? "Yes"}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, yesLabel: e.target.value } })}
                />
              </div>
              <div className="wf-field" style={{ flex: 1 }}>
                <label className="wf-label">No path label</label>
                <input
                  type="text"
                  className="wf-input"
                  value={step.config.noLabel ?? "No"}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, noLabel: e.target.value } })}
                />
              </div>
            </div>
            <ConditionListEditor
              match={step.config.match}
              conditions={step.config.conditions}
              disabled={!isAdmin}
              lookups={lookups}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(next) => onChangeStep({ ...step, config: { ...step.config, ...next } })}
            />
          </>
        )}

        {/* ── CANCEL OTHER WORKFLOWS ── */}
        {step.type === "cancel_other_workflows" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Which workflows to stop</label>
              <select
                className="wf-select"
                value={step.config.scope}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, scope: e.target.value as "all_other" | "selected" },
                  })
                }
              >
                <option value="all_other">All other active workflows for this contact</option>
                <option value="selected">Only selected workflows</option>
              </select>
            </div>
            {step.config.scope === "selected" && (
              <div className="wf-field">
                <label className="wf-label">Select workflows to stop</label>
                <div className="wf-cond-card" style={{ maxHeight: 200, overflowY: "auto" }}>
                  {otherWorkflows.map((w) => {
                    const checked = (step.config.workflowIds ?? []).includes(w.id);
                    return (
                      <label key={w.id} className="wf-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!isAdmin}
                          onChange={(e) => {
                            const cur = step.config.workflowIds ?? [];
                            const next = e.target.checked
                              ? Array.from(new Set([...cur, w.id]))
                              : cur.filter((id) => id !== w.id);
                            onChangeStep({ ...step, config: { ...step.config, workflowIds: next } });
                          }}
                        />
                        <span>{w.name}</span>
                      </label>
                    );
                  })}
                  {otherWorkflows.length === 0 && <span className="wf-hint">No other workflows available.</span>}
                </div>
              </div>
            )}
          </>
        )}

        {/* ── TRIGGER WORKFLOW ── */}
        {step.type === "trigger_workflow" && (
          <div className="wf-field">
            <label className="wf-label">Target workflow</label>
            <select
              className="wf-select"
              value={step.config.targetWorkflowId != null ? String(step.config.targetWorkflowId) : ""}
              disabled={!isAdmin}
              onChange={(e) =>
                onChangeStep({
                  ...step,
                  config: { targetWorkflowId: e.target.value ? Number(e.target.value) : null },
                })
              }
            >
              <option value="">Choose workflow...</option>
              {otherWorkflows.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.status})
                </option>
              ))}
            </select>
            <span className="wf-hint">Target workflow must be Active to enroll contacts (protected against infinite loops).</span>
          </div>
        )}

        {/* ── SEND WHATSAPP ── */}
        {step.type === "send_whatsapp" && (
          <>
            <VarTextarea
              label="WhatsApp message"
              style={{ minHeight: 130 }}
              value={step.config.message}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(message) => onChangeStep({ ...step, config: { ...step.config, message } })}
            />
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={Boolean(step.config.requireMarketingConsent)}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({ ...step, config: { ...step.config, requireMarketingConsent: e.target.checked } })
                }
              />
              <span>Require marketing consent before sending (recommended for promotional follow-ups)</span>
            </label>
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={Boolean(step.config.fallbackToEmail)}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, fallbackToEmail: e.target.checked } })}
              />
              <span>Fall back to Email if contact has no phone or WhatsApp fails</span>
            </label>
            {step.config.fallbackToEmail && (
              <VarTextInput
                label="Fallback email subject"
                value={step.config.fallbackSubject ?? ""}
                disabled={!isAdmin}
                triggerType={triggerType}
                customFields={customFields}
                lastWebhookPayload={lastWebhookPayload}
                onChange={(fallbackSubject) =>
                  onChangeStep({ ...step, config: { ...step.config, fallbackSubject } })
                }
              />
            )}
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={step.config.respectSendingHours ?? true}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, respectSendingHours: e.target.checked } })}
              />
              <span>Hold until sending hours ({effectiveWindow})</span>
            </label>
            <div className="wf-field">
              <span className="wf-label">Live preview</span>
              <div className="wf-preview-box">{renderWorkflowTemplate(step.config.message, samplePreviewCtx)}</div>
            </div>
            {isAdmin && (
              <div className="wf-cond-card">
                <span className="wf-label">Send test to myself</span>
                <div className="wf-row">
                  <input
                    type="tel"
                    className="wf-input"
                    placeholder="+353 87 ..."
                    value={testToPhone}
                    onChange={(e) => setTestToPhone(e.target.value)}
                  />
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm"
                    disabled={testingSend}
                    onClick={() => void runLiveTestSend(step)}
                  >
                    <Send size={12} />
                    {testingSend ? "Sending..." : "Send test"}
                  </button>
                </div>
                {testSendResult && (
                  <div className={testSendResult.ok ? "wf-chip wf-chip-green" : "wf-chip wf-chip-red"}>
                    {testSendResult.message}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ── SEND EMAIL ── */}
        {step.type === "send_email" && (
          <>
            <VarTextInput
              label="Subject"
              value={step.config.subject}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(subject) => onChangeStep({ ...step, config: { ...step.config, subject } })}
            />
            <VarTextarea
              label="Email body"
              style={{ minHeight: 150 }}
              value={step.config.body}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(body) => onChangeStep({ ...step, config: { ...step.config, body } })}
            />
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={Boolean(step.config.requireMarketingConsent)}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({ ...step, config: { ...step.config, requireMarketingConsent: e.target.checked } })
                }
              />
              <span>Require marketing consent before sending</span>
            </label>
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={Boolean(step.config.includeUnsubscribe)}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({ ...step, config: { ...step.config, includeUnsubscribe: e.target.checked } })
                }
              />
              <span>Include signed unsubscribe link in footer</span>
            </label>
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={Boolean(step.config.respectSendingHours)}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({ ...step, config: { ...step.config, respectSendingHours: e.target.checked } })
                }
              />
              <span>Hold until sending hours ({effectiveWindow})</span>
            </label>
            <div className="wf-field">
              <span className="wf-label">Live preview</span>
              <div className="wf-preview-box">
                <strong>{renderWorkflowTemplate(step.config.subject, samplePreviewCtx)}</strong>
                {"\n\n"}
                {renderWorkflowTemplate(step.config.body, samplePreviewCtx)}
              </div>
            </div>
            {isAdmin && (
              <div className="wf-cond-card">
                <span className="wf-label">Send test to myself</span>
                <div className="wf-row">
                  <input
                    type="email"
                    className="wf-input"
                    placeholder="you@clinic.com"
                    value={testToEmail}
                    onChange={(e) => setTestToEmail(e.target.value)}
                  />
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm"
                    disabled={testingSend}
                    onClick={() => void runLiveTestSend(step)}
                  >
                    <Send size={12} />
                    {testingSend ? "Sending..." : "Send test"}
                  </button>
                </div>
                {testSendResult && (
                  <div className={testSendResult.ok ? "wf-chip wf-chip-green" : "wf-chip wf-chip-red"}>
                    {testSendResult.message}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ── SEND CLIENT CHAT ── */}
        {step.type === "send_client_chat" && (
          <>
            <VarTextarea
              label="Client app chat message"
              style={{ minHeight: 130 }}
              value={step.config.message}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(message) => onChangeStep({ ...step, config: { message } })}
            />
            <div className="wf-field">
              <span className="wf-label">Live preview</span>
              <div className="wf-preview-box">{renderWorkflowTemplate(step.config.message, samplePreviewCtx)}</div>
            </div>
          </>
        )}

        {/* ── SEND CLIENT PUSH ── */}
        {step.type === "send_client_push" && (
          <>
            <VarTextInput
              label="Notification title"
              value={step.config.title}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(title) => onChangeStep({ ...step, config: { ...step.config, title } })}
            />
            <VarTextarea
              label="Notification body"
              value={step.config.body}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(body) => onChangeStep({ ...step, config: { ...step.config, body } })}
            />
            <VarTextInput
              label="Open URL on tap (optional)"
              placeholder="/me"
              value={step.config.url ?? ""}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(url) => onChangeStep({ ...step, config: { ...step.config, url } })}
            />
            <div className="wf-field">
              <span className="wf-label">Live preview</span>
              <div className="wf-preview-box">
                <strong>{renderWorkflowTemplate(step.config.title, samplePreviewCtx)}</strong>
                {"\n"}
                {renderWorkflowTemplate(step.config.body, samplePreviewCtx)}
              </div>
            </div>
          </>
        )}

        {/* ── NOTIFY STAFF ── */}
        {step.type === "notify_staff" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Recipient</label>
              <select
                className="wf-select"
                value={step.config.userId != null ? String(step.config.userId) : ""}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, userId: e.target.value ? Number(e.target.value) : null },
                  })
                }
              >
                <option value="">All admins</option>
                {(lookups?.staff ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </option>
                ))}
              </select>
            </div>
            <VarTextInput
              label="Alert title"
              value={step.config.title}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(title) => onChangeStep({ ...step, config: { ...step.config, title } })}
            />
            <VarTextarea
              label="Details"
              value={step.config.body}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(body) => onChangeStep({ ...step, config: { ...step.config, body } })}
            />
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={Boolean(step.config.alsoSendWhatsApp)}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, alsoSendWhatsApp: e.target.checked } })}
              />
              <span>Also send to staff WhatsApp alert number</span>
            </label>
          </>
        )}

        {/* ── MOVE LEAD STAGE ── */}
        {step.type === "move_lead_stage" && (
          <div className="wf-field">
            <label className="wf-label">Move lead to column</label>
            <select
              className="wf-select"
              value={step.config.stageRef}
              disabled={!isAdmin}
              onChange={(e) => onChangeStep({ ...step, config: { stageRef: e.target.value } })}
            >
              <option value="">Choose column...</option>
              {(lookups?.stages ?? []).map((st) => (
                <option key={st.id} value={st.ref}>
                  {st.pipelineName}: {st.name}
                </option>
              ))}
              {stageMissingForMove && (
                <option value={step.config.stageRef}>Missing stage ({step.config.stageRef})</option>
              )}
            </select>
            {stageMissingForMove && (
              <div className="wf-banner wf-banner-warn" style={{ borderRadius: 8, border: "1px solid" }}>
                <span className="wf-banner-inner">
                  <AlertTriangle size={14} />
                  Selected stage no longer exists. Choose a current column.
                </span>
              </div>
            )}
          </div>
        )}

        {/* ── ASSIGN STAFF OWNER ── */}
        {step.type === "assign_staff_owner" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Assignment mode</label>
              <select
                className="wf-select"
                value={step.config.mode}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, mode: e.target.value as "fixed" | "round_robin" },
                  })
                }
              >
                <option value="fixed">Specific staff member</option>
                <option value="round_robin">Round-robin across selected team</option>
              </select>
            </div>
            {step.config.mode === "fixed" ? (
              <div className="wf-field">
                <label className="wf-label">Staff owner</label>
                <select
                  className="wf-select"
                  value={step.config.userId != null ? String(step.config.userId) : ""}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeStep({
                      ...step,
                      config: { ...step.config, userId: e.target.value ? Number(e.target.value) : null },
                    })
                  }
                >
                  <option value="">Choose staff member...</option>
                  {(lookups?.staff ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="wf-field">
                <label className="wf-label">Rotate between staff</label>
                <div className="wf-cond-card" style={{ maxHeight: 190, overflowY: "auto" }}>
                  {(lookups?.staff ?? []).map((u) => {
                    const checked = (step.config.userIds ?? []).includes(u.id);
                    return (
                      <label key={u.id} className="wf-check-row">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!isAdmin}
                          onChange={(e) => {
                            const cur = step.config.userIds ?? [];
                            const next = e.target.checked
                              ? Array.from(new Set([...cur, u.id]))
                              : cur.filter((id) => id !== u.id);
                            onChangeStep({ ...step, config: { ...step.config, userIds: next } });
                          }}
                        />
                        <span>{u.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* ── CREATE TASK ── */}
        {step.type === "create_task" && (
          <>
            <VarTextInput
              label="Task title"
              value={step.config.title}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(title) => onChangeStep({ ...step, config: { ...step.config, title } })}
            />
            <VarTextarea
              label="Description"
              value={step.config.description ?? ""}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(description) => onChangeStep({ ...step, config: { ...step.config, description } })}
            />
            <div className="wf-row">
              <div className="wf-field" style={{ flex: 1 }}>
                <label className="wf-label">Priority</label>
                <select
                  className="wf-select"
                  value={step.config.priority}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeStep({
                      ...step,
                      config: { ...step.config, priority: e.target.value as "high" | "medium" | "low" },
                    })
                  }
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div className="wf-field" style={{ flex: 1 }}>
                <label className="wf-label">Due in (days)</label>
                <input
                  type="number"
                  min={0}
                  className="wf-input"
                  value={step.config.dueInDays ?? 0}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeStep({
                      ...step,
                      config: { ...step.config, dueInDays: e.target.value === "" ? null : Number(e.target.value) },
                    })
                  }
                />
              </div>
            </div>
            <div className="wf-field">
              <label className="wf-label">Assignee</label>
              <select
                className="wf-select"
                value={step.config.assigneeUserId != null ? String(step.config.assigneeUserId) : ""}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, assigneeUserId: e.target.value ? Number(e.target.value) : null },
                  })
                }
              >
                <option value="">Unassigned</option>
                {(lookups?.staff ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="wf-field">
              <label className="wf-label">Task tags (comma-separated)</label>
              <input
                type="text"
                className="wf-input"
                placeholder="follow-up, call, urgent"
                value={(step.config.tags ?? []).join(", ")}
                disabled={!isAdmin}
                onChange={(e) => {
                  const tags = e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onChangeStep({ ...step, config: { ...step.config, tags } });
                }}
              />
            </div>
          </>
        )}

        {/* ── ADD / REMOVE TAG ── */}
        {(step.type === "add_tag" || step.type === "remove_tag") && (
          <div className="wf-field">
            <label className="wf-label">Tag name</label>
            <input
              type="text"
              className="wf-input"
              placeholder="e.g. vip, hot-lead, member"
              value={step.config.tag}
              disabled={!isAdmin}
              onChange={(e) => onChangeStep({ ...step, config: { tag: e.target.value } })}
            />
            {(lookups?.tags?.length ?? 0) > 0 && isAdmin && (
              <div className="wf-var-chips">
                {lookups!.tags.slice(0, 12).map((t) => (
                  <button
                    key={t.slug}
                    type="button"
                    className="wf-var-chip"
                    onClick={() => onChangeStep({ ...step, config: { tag: t.label } })}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── CREATE OR UPDATE LEAD ── */}
        {step.type === "create_or_update_lead" && (
          <>
            <span className="wf-hint">
              Map fields from an incoming webhook or contact using {"{{webhook.first_name}}"}, {"{{webhook.email}}"}, etc.
            </span>
            {(
              [
                ["firstName", "First name"],
                ["lastName", "Last name"],
                ["email", "Email"],
                ["phone", "Phone"],
                ["therapyInterest", "Therapy / interest"],
                ["source", "Source"],
                ["campaign", "Campaign"],
              ] as const
            ).map(([k, lbl]) => (
              <VarTextInput
                key={k}
                label={lbl}
                value={step.config[k] ?? ""}
                disabled={!isAdmin}
                triggerType={triggerType}
                customFields={customFields}
                lastWebhookPayload={lastWebhookPayload}
                onChange={(val) => onChangeStep({ ...step, config: { ...step.config, [k]: val } })}
              />
            ))}
            <VarTextarea
              label="Notes"
              style={{ minHeight: 76 }}
              value={step.config.notes ?? ""}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(notes) => onChangeStep({ ...step, config: { ...step.config, notes } })}
            />
          </>
        )}

        {/* ── UPDATE LEAD FIELD ── */}
        {step.type === "update_lead_field" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Field to update</label>
              <select
                className="wf-select"
                value={step.config.field}
                disabled={!isAdmin}
                onChange={(e) => {
                  const nextField = e.target.value as UpdatableLeadField;
                  const nextVal = BOOLEAN_LEAD_FIELDS.has(nextField)
                    ? step.config.value === "false"
                      ? "false"
                      : "true"
                    : BOOLEAN_LEAD_FIELDS.has(step.config.field)
                      ? ""
                      : step.config.value;
                  onChangeStep({
                    ...step,
                    config: { field: nextField, value: nextVal },
                  });
                }}
              >
                <option value="notes_append">Append internal note</option>
                <option value="therapy_interest">Set therapy / interest</option>
                <option value="source">Set lead source</option>
                <option value="campaign">Set campaign name</option>
                <option value="do_not_contact">Set Do Not Contact</option>
                <option value="do_not_call">Set Do Not Call</option>
                <option value="marketing_consent">Set Marketing Consent</option>
              </select>
            </div>

            {BOOLEAN_LEAD_FIELDS.has(step.config.field) ? (
              <div className="wf-field">
                <label className="wf-label">Boolean value</label>
                <select
                  className="wf-select"
                  value={step.config.value === "false" ? "false" : "true"}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, value: e.target.value } })}
                >
                  <option value="true">True (Enabled)</option>
                  <option value="false">False (Disabled)</option>
                </select>
              </div>
            ) : step.config.field === "notes_append" ? (
              <VarTextarea
                label="Note to append"
                style={{ minHeight: 90 }}
                value={step.config.value}
                disabled={!isAdmin}
                triggerType={triggerType}
                customFields={customFields}
                lastWebhookPayload={lastWebhookPayload}
                onChange={(value) => onChangeStep({ ...step, config: { ...step.config, value } })}
              />
            ) : (
              <VarTextInput
                label="Value"
                value={step.config.value}
                disabled={!isAdmin}
                triggerType={triggerType}
                customFields={customFields}
                lastWebhookPayload={lastWebhookPayload}
                onChange={(value) => onChangeStep({ ...step, config: { ...step.config, value } })}
              />
            )}
          </>
        )}

        {/* ── UPDATE CUSTOM FIELD ── */}
        {step.type === "update_custom_field" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Custom field</label>
              {(customFields?.length ?? 0) > 0 ? (
                <select
                  className="wf-select"
                  value={step.config.fieldKey}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, fieldKey: e.target.value } })}
                >
                  <option value="">Choose custom field...</option>
                  {customFields!.map((cf) => (
                    <option key={cf.key} value={cf.key}>
                      {cf.label} ({cf.key})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className="wf-input"
                  placeholder="Field key (e.g. membership_goal)"
                  value={step.config.fieldKey}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, fieldKey: e.target.value } })}
                />
              )}
            </div>
            <VarTextInput
              label="New value"
              value={step.config.value}
              disabled={!isAdmin}
              triggerType={triggerType}
              customFields={customFields}
              lastWebhookPayload={lastWebhookPayload}
              onChange={(value) => onChangeStep({ ...step, config: { ...step.config, value } })}
            />
          </>
        )}

        {/* ── SEND WEBHOOK ── */}
        {step.type === "send_webhook" && (
          <>
            <div className="wf-row" style={{ alignItems: "flex-end" }}>
              <div className="wf-field" style={{ width: 96, flexShrink: 0 }}>
                <label className="wf-label">Method</label>
                <select
                  className="wf-select"
                  value={step.config.method ?? "POST"}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeStep({
                      ...step,
                      config: { ...step.config, method: e.target.value as "POST" | "PUT" },
                    })
                  }
                >
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                </select>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <VarTextInput
                  label="Destination URL (HTTPS)"
                  type="url"
                  placeholder="https://hooks.zapier.com/hooks/catch/..."
                  value={step.config.url}
                  disabled={!isAdmin}
                  triggerType={triggerType}
                  customFields={customFields}
                  lastWebhookPayload={lastWebhookPayload}
                  onChange={(url) => onChangeStep({ ...step, config: { ...step.config, url } })}
                />
              </div>
            </div>
            <span className="wf-hint">Works with Zapier Catch Hook, Make, n8n, Slack, or your own API.</span>

            <div className="wf-field">
              <label className="wf-label">Payload format</label>
              <select
                className="wf-select"
                value={step.config.payloadMode}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, payloadMode: e.target.value as "default" | "custom" },
                  })
                }
              >
                <option value="default">Standard contact &amp; event JSON (recommended)</option>
                <option value="custom">Custom JSON body</option>
              </select>
            </div>
            {step.config.payloadMode === "custom" && (
              <>
                <VarTextarea
                  label="Custom JSON template"
                  style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 }}
                  placeholder={'{"name": "{{full_name}}", "email": "{{email}}"}'}
                  value={step.config.customBodyJson ?? ""}
                  disabled={!isAdmin}
                  triggerType={triggerType}
                  customFields={customFields}
                  lastWebhookPayload={lastWebhookPayload}
                  onChange={(customBodyJson) =>
                    onChangeStep({ ...step, config: { ...step.config, customBodyJson } })
                  }
                />
                {customJsonInvalid && (
                  <div className="wf-banner wf-banner-error" style={{ borderRadius: 8, border: "1px solid" }}>
                    <span className="wf-banner-inner">
                      <AlertCircle size={14} />
                      Invalid JSON syntax in custom body.
                    </span>
                  </div>
                )}
              </>
            )}
            <div className="wf-field">
              <label className="wf-label">HMAC signing secret (optional, X-Adonis-Signature)</label>
              <input
                type="password"
                className="wf-input"
                placeholder="Optional secret to sign payload with HMAC-SHA256"
                value={step.config.signingSecret ?? ""}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, signingSecret: e.target.value || null },
                  })
                }
              />
            </div>
            <div className="wf-field">
              <div className="wf-row" style={{ justifyContent: "space-between" }}>
                <span className="wf-label">Custom headers</span>
                {isAdmin && (
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm"
                    onClick={() =>
                      onChangeStep({
                        ...step,
                        config: { ...step.config, headers: [...(step.config.headers ?? []), { key: "", value: "" }] },
                      })
                    }
                  >
                    <Plus size={12} />
                    Header
                  </button>
                )}
              </div>
              {(step.config.headers ?? []).map((h, i) => (
                <div key={i} className="wf-row">
                  <input
                    type="text"
                    className="wf-input"
                    style={{ width: "42%" }}
                    placeholder="Header name"
                    value={h.key}
                    disabled={!isAdmin}
                    onChange={(e) => {
                      const next = (step.config.headers ?? []).map((x, j) => (j === i ? { ...x, key: e.target.value } : x));
                      onChangeStep({ ...step, config: { ...step.config, headers: next } });
                    }}
                  />
                  <HeaderValueInput
                    value={h.value}
                    disabled={!isAdmin}
                    triggerType={triggerType}
                    customFields={customFields}
                    lastWebhookPayload={lastWebhookPayload}
                    onChange={(val) => {
                      const next = (step.config.headers ?? []).map((x, j) => (j === i ? { ...x, value: val } : x));
                      onChangeStep({ ...step, config: { ...step.config, headers: next } });
                    }}
                  />
                  {isAdmin && (
                    <button
                      type="button"
                      className="wf-icon-btn wf-icon-btn-danger"
                      aria-label="Remove header"
                      onClick={() => {
                        const next = (step.config.headers ?? []).filter((_, j) => j !== i);
                        onChangeStep({ ...step, config: { ...step.config, headers: next } });
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {isAdmin && (
              <div className="wf-cond-card">
                <div className="wf-row" style={{ justifyContent: "space-between" }}>
                  <span className="wf-label">Live webhook test</span>
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm"
                    disabled={testingSend || !step.config.url.trim()}
                    onClick={() => void runLiveTestSend(step)}
                  >
                    <Send size={12} />
                    {testingSend ? "Sending..." : "Send test webhook"}
                  </button>
                </div>
                {testSendResult && (
                  <>
                    <div className={testSendResult.ok ? "wf-chip wf-chip-green" : "wf-chip wf-chip-red"}>
                      {testSendResult.message}
                    </div>
                    {testSendResult.snippet && (
                      <div className="wf-code-box" style={{ maxHeight: 120, overflowY: "auto", fontSize: 11.5 }}>
                        {testSendResult.snippet}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        {/* ── Per-step Error Handling & Retry Policy ── */}
        <div className="wf-section-divider">
          <div className="wf-field">
            <label className="wf-label">If this step fails</label>
            <select
              className="wf-select"
              value={step.onError ?? "stop"}
              disabled={!isAdmin}
              onChange={(e) =>
                onChangeStep({
                  ...step,
                  onError: e.target.value as "stop" | "continue",
                })
              }
            >
              <option value="stop">Stop workflow run (default)</option>
              <option value="continue">Log failure and continue to next step</option>
            </select>
          </div>
          <div className="wf-row">
            <div className="wf-field" style={{ flex: 1 }}>
              <label className="wf-label">Retry attempts</label>
              <select
                className="wf-select"
                value={String(retryAttempts)}
                disabled={!isAdmin}
                onChange={(e) => {
                  const maxAttempts = Number(e.target.value);
                  onChangeStep({
                    ...step,
                    retryPolicy: maxAttempts > 1 ? { maxAttempts, backoffSeconds: retryBackoff } : null,
                  });
                }}
              >
                <option value="1">No retry (1 attempt)</option>
                <option value="2">2 attempts</option>
                <option value="3">3 attempts</option>
                <option value="4">4 attempts</option>
                <option value="5">5 attempts</option>
              </select>
            </div>
            {retryAttempts > 1 && (
              <div className="wf-field" style={{ flex: 1 }}>
                <label className="wf-label">Backoff (seconds)</label>
                <input
                  type="number"
                  min={10}
                  max={86400}
                  className="wf-input"
                  value={retryBackoff}
                  disabled={!isAdmin}
                  onChange={(e) =>
                    onChangeStep({
                      ...step,
                      retryPolicy: {
                        maxAttempts: retryAttempts,
                        backoffSeconds: Math.max(0, Number(e.target.value) || 60),
                      },
                    })
                  }
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
