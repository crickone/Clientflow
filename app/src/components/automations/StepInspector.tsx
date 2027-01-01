"use client";

import { useState } from "react";
import { Check, Copy, Plus, RefreshCw, Trash2 } from "lucide-react";

import {
  CONDITION_FIELDS,
  CONDITION_OPERATORS,
  STEP_CATALOG_MAP,
  TRIGGER_GROUP_LABELS,
  WORKFLOW_TRIGGERS,
  WORKFLOW_VARIABLES,
  makeStepId,
  renderWorkflowTemplate,
  type ConditionField,
  type ConditionOperator,
  type ConditionRule,
  type IntervalUnit,
  type TriggerGroup,
  type WorkflowStep,
  type WorkflowTriggerConfig,
  type WorkflowTriggerType,
} from "@/lib/workflows/model";
import type { WorkflowBuilderLookups } from "@/lib/workflows/store";

const TRIGGER_GROUPS: TriggerGroup[] = ["leads", "appointments", "sales", "clients", "integrations"];

function VariableChips({ onInsert }: { onInsert: (token: string) => void }) {
  return (
    <div className="wf-field" style={{ gap: 5 }}>
      <span className="wf-hint">Insert variable:</span>
      <div className="wf-var-chips">
        {WORKFLOW_VARIABLES.map((v) => (
          <button
            key={v.token}
            type="button"
            className="wf-var-chip"
            onClick={() => onInsert(v.token)}
            title={v.token}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ConditionListEditor({
  match,
  conditions,
  disabled,
  onChange,
}: {
  match: "all" | "any";
  conditions: ConditionRule[];
  disabled: boolean;
  onChange: (next: { match: "all" | "any"; conditions: ConditionRule[] }) => void;
}) {
  function updateRule(idx: number, patch: Partial<ConditionRule>) {
    const next = conditions.map((c, i) => {
      if (i !== idx) return c;
      const merged = { ...c, ...patch };
      if (patch.field && patch.field !== c.field) {
        const meta = CONDITION_FIELDS.find((f) => f.value === patch.field);
        const firstOp = CONDITION_OPERATORS.find((o) => o.forKinds.includes(meta?.kind ?? "text"));
        if (firstOp) merged.operator = firstOp.value;
      }
      return merged;
    });
    onChange({ match, conditions: next });
  }

  return (
    <div className="wf-field" style={{ gap: 10 }}>
      <div className="wf-row" style={{ justifyContent: "space-between" }}>
        <span className="wf-label">Match conditions</span>
        <select
          className="wf-select"
          style={{ width: "auto", padding: "4px 8px", fontSize: 13 }}
          value={match}
          disabled={disabled}
          onChange={(e) => onChange({ match: e.target.value as "all" | "any", conditions })}
        >
          <option value="all">All conditions (AND)</option>
          <option value="any">Any condition (OR)</option>
        </select>
      </div>

      {conditions.map((rule, idx) => {
        const fieldMeta = CONDITION_FIELDS.find((f) => f.value === rule.field) ?? CONDITION_FIELDS[0];
        const ops = CONDITION_OPERATORS.filter((o) => o.forKinds.includes(fieldMeta.kind));
        const needsValue = !["is_true", "is_false", "is_empty", "is_not_empty"].includes(rule.operator);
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
              {!disabled && conditions.length > 1 && (
                <button
                  type="button"
                  className="wf-icon-btn"
                  title="Remove condition"
                  onClick={() => onChange({ match, conditions: conditions.filter((_, i) => i !== idx) })}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>

            {rule.field === "webhook_field" && (
              <input
                type="text"
                className="wf-input"
                placeholder="JSON path (e.g. data.plan or source)"
                value={rule.fieldPath ?? ""}
                disabled={disabled}
                onChange={(e) => updateRule(idx, { fieldPath: e.target.value })}
              />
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
              <input
                type="text"
                className="wf-input"
                placeholder={rule.operator === "contains_any" ? "hbot, hyperbaric, sauna" : "Value..."}
                value={rule.value ?? ""}
                disabled={disabled}
                onChange={(e) => updateRule(idx, { value: e.target.value })}
              />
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
  selectedId,
  triggerType,
  triggerConfig,
  webhookToken,
  appBaseUrl,
  businessName,
  step,
  lookups,
  isAdmin,
  onChangeTrigger,
  onRegenerateWebhookToken,
  onChangeStep,
  onDeleteStep,
}: {
  selectedId: string;
  triggerType: WorkflowTriggerType;
  triggerConfig: WorkflowTriggerConfig;
  webhookToken: string | null;
  appBaseUrl: string;
  businessName: string;
  step: WorkflowStep | null;
  lookups: WorkflowBuilderLookups | null;
  isAdmin: boolean;
  onChangeTrigger: (type: WorkflowTriggerType, config: WorkflowTriggerConfig) => void;
  onRegenerateWebhookToken: () => void;
  onChangeStep: (next: WorkflowStep) => void;
  onDeleteStep: (stepId: string) => void;
}) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const samplePreviewCtx = {
    firstName: "Aoife",
    lastName: "Murphy",
    fullName: "Aoife Murphy",
    email: "aoife@example.com",
    phone: "+353 87 123 4567",
    therapyInterest: "Hyperbaric Oxygen",
    leadSource: "Facebook",
    leadStage: "New Lead",
    businessName,
    businessPhone: "083 000 0000",
    callDay: "Thursday",
    callTime: "10:30",
    treatment: "Hyperbaric Oxygen",
    appointmentDay: "Thu 14 Jan",
    appointmentTime: "14:00",
    offerName: "Starter Pack",
    offerLink: `${appBaseUrl}/offers/starter`,
    amount: "€99.00",
  };

  if (selectedId === "trigger" || !step) {
    const webhookUrl = webhookToken ? `${appBaseUrl}/api/webhooks/workflows/${webhookToken}` : "Save workflow to generate webhook URL";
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
              onChange={(e) => onChangeTrigger(e.target.value as WorkflowTriggerType, {})}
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
                  onChange={(e) => onChangeTrigger(triggerType, { ...triggerConfig, campaignContains: e.target.value || null })}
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
              </select>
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
                onChange={(e) => onChangeTrigger(triggerType, { ...triggerConfig, tagSlug: e.target.value.trim().toLowerCase() || null })}
              />
            </div>
          )}

          {(triggerType === "appointment.booked" ||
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
                <div className="wf-row">
                  <button
                    type="button"
                    className="wf-btn wf-btn-sm"
                    disabled={!webhookToken}
                    onClick={() => {
                      if (!webhookToken) return;
                      void navigator.clipboard.writeText(webhookUrl);
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 1800);
                    }}
                  >
                    {copiedUrl ? <Check size={13} /> : <Copy size={13} />}
                    {copiedUrl ? "Copied" : "Copy URL"}
                  </button>
                  {isAdmin && (
                    <button type="button" className="wf-btn wf-btn-sm" onClick={onRegenerateWebhookToken}>
                      <RefreshCw size={13} />
                      Regenerate
                    </button>
                  )}
                </div>
              </div>
              <div className="wf-field">
                <label className="wf-label">Optional secret header (X-Webhook-Secret)</label>
                <input
                  type="text"
                  className="wf-input"
                  placeholder="Optional shared secret"
                  value={triggerConfig.secretHeader ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeTrigger(triggerType, { ...triggerConfig, secretHeader: e.target.value || null })}
                />
                <span className="wf-hint">
                  Use JSON fields in downstream steps with {"{{webhook.first_name}}"}, {"{{webhook.email}}"}, etc.
                </span>
              </div>
            </>
          )}
        </div>
      </aside>
    );
  }

  const meta = STEP_CATALOG_MAP[step.type];

  return (
    <aside className="wf-inspector">
      <div className="wf-inspector-head">
        <h3 className="wf-inspector-title">{meta?.label ?? step.type}</h3>
        {isAdmin && (
          <button
            type="button"
            className="wf-icon-btn"
            title="Delete step"
            onClick={() => onDeleteStep(step.id)}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>

      <div className="wf-inspector-body">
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

        {step.type === "delay" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Timing mode</label>
              <select
                className="wf-select"
                value={step.config.mode}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: { ...step.config, mode: e.target.value as "after" | "before_event" },
                  })
                }
              >
                <option value="after">Wait after previous step</option>
                <option value="before_event">Wait until before appointment / call</option>
              </select>
            </div>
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
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={step.config.respectSendingHours ?? true}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({ ...step, config: { ...step.config, respectSendingHours: e.target.checked } })
                }
              />
              <span>Wait for business sending hours if delay ends overnight</span>
            </label>
          </>
        )}

        {step.type === "filter" && (
          <ConditionListEditor
            match={step.config.match}
            conditions={step.config.conditions}
            disabled={!isAdmin}
            onChange={(next) => onChangeStep({ ...step, config: { ...step.config, ...next } })}
          />
        )}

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
              onChange={(next) => onChangeStep({ ...step, config: { ...step.config, ...next } })}
            />
          </>
        )}

        {step.type === "send_whatsapp" && (
          <>
            <div className="wf-field">
              <label className="wf-label">WhatsApp message</label>
              <textarea
                className="wf-textarea"
                style={{ minHeight: 130 }}
                value={step.config.message}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, message: e.target.value } })}
              />
            </div>
            {isAdmin && (
              <VariableChips
                onInsert={(tok) =>
                  onChangeStep({ ...step, config: { ...step.config, message: `${step.config.message}${tok}` } })
                }
              />
            )}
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
              <div className="wf-field">
                <label className="wf-label">Fallback email subject</label>
                <input
                  type="text"
                  className="wf-input"
                  value={step.config.fallbackSubject ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, fallbackSubject: e.target.value } })}
                />
              </div>
            )}
            <label className="wf-check-row">
              <input
                type="checkbox"
                checked={step.config.respectSendingHours ?? true}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, respectSendingHours: e.target.checked } })}
              />
              <span>Hold until business sending hours (09:00-21:00)</span>
            </label>
            <div className="wf-field">
              <span className="wf-label">Live preview</span>
              <div className="wf-preview-box">{renderWorkflowTemplate(step.config.message, samplePreviewCtx)}</div>
            </div>
          </>
        )}

        {step.type === "send_email" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Subject</label>
              <input
                type="text"
                className="wf-input"
                value={step.config.subject}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, subject: e.target.value } })}
              />
            </div>
            <div className="wf-field">
              <label className="wf-label">Email body</label>
              <textarea
                className="wf-textarea"
                style={{ minHeight: 150 }}
                value={step.config.body}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, body: e.target.value } })}
              />
            </div>
            {isAdmin && (
              <VariableChips
                onInsert={(tok) =>
                  onChangeStep({ ...step, config: { ...step.config, body: `${step.config.body}${tok}` } })
                }
              />
            )}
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
            <div className="wf-field">
              <span className="wf-label">Live preview</span>
              <div className="wf-preview-box">
                <strong>{renderWorkflowTemplate(step.config.subject, samplePreviewCtx)}</strong>
                {"\n\n"}
                {renderWorkflowTemplate(step.config.body, samplePreviewCtx)}
              </div>
            </div>
          </>
        )}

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
            <div className="wf-field">
              <label className="wf-label">Alert title</label>
              <input
                type="text"
                className="wf-input"
                value={step.config.title}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, title: e.target.value } })}
              />
            </div>
            <div className="wf-field">
              <label className="wf-label">Details</label>
              <textarea
                className="wf-textarea"
                value={step.config.body}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, body: e.target.value } })}
              />
            </div>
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

        {step.type === "move_lead_stage" && (
          <div className="wf-field">
            <label className="wf-label">Move lead to column</label>
            <select
              className="wf-select"
              value={step.config.stageRef}
              disabled={!isAdmin}
              onChange={(e) => onChangeStep({ ...step, config: { ...step.config, stageRef: e.target.value } })}
            >
              <option value="">Choose column...</option>
              {(lookups?.stages ?? []).map((st) => (
                <option key={st.id} value={st.ref}>
                  {st.pipelineName}: {st.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {step.type === "create_task" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Task title</label>
              <input
                type="text"
                className="wf-input"
                value={step.config.title}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, title: e.target.value } })}
              />
            </div>
            <div className="wf-field">
              <label className="wf-label">Description</label>
              <textarea
                className="wf-textarea"
                value={step.config.description ?? ""}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, description: e.target.value } })}
              />
            </div>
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
          </>
        )}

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

        {step.type === "create_or_update_lead" && (
          <>
            <span className="wf-hint">
              Map fields from an incoming webhook using {"{{webhook.first_name}}"}, {"{{webhook.email}}"}, etc.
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
                ["notes", "Notes"],
              ] as const
            ).map(([k, lbl]) => (
              <div key={k} className="wf-field">
                <label className="wf-label">{lbl}</label>
                <input
                  type="text"
                  className="wf-input"
                  value={step.config[k] ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, [k]: e.target.value } })}
                />
              </div>
            ))}
          </>
        )}

        {step.type === "update_lead_field" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Field to update</label>
              <select
                className="wf-select"
                value={step.config.field}
                disabled={!isAdmin}
                onChange={(e) =>
                  onChangeStep({
                    ...step,
                    config: {
                      ...step.config,
                      field: e.target.value as "therapy_interest" | "notes_append" | "do_not_contact",
                    },
                  })
                }
              >
                <option value="notes_append">Append internal note</option>
                <option value="therapy_interest">Set therapy / interest</option>
                <option value="do_not_contact">Set Do Not Contact (true/false)</option>
              </select>
            </div>
            <div className="wf-field">
              <label className="wf-label">Value</label>
              <input
                type="text"
                className="wf-input"
                value={step.config.value}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, value: e.target.value } })}
              />
            </div>
          </>
        )}

        {step.type === "send_webhook" && (
          <>
            <div className="wf-field">
              <label className="wf-label">Destination URL (HTTPS)</label>
              <input
                type="url"
                className="wf-input"
                placeholder="https://hooks.zapier.com/hooks/catch/..."
                value={step.config.url}
                disabled={!isAdmin}
                onChange={(e) => onChangeStep({ ...step, config: { ...step.config, url: e.target.value } })}
              />
              <span className="wf-hint">Works with Zapier Catch Hook, Make, n8n, Slack, or your own API.</span>
            </div>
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
              <div className="wf-field">
                <label className="wf-label">Custom JSON template</label>
                <textarea
                  className="wf-textarea"
                  style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 }}
                  placeholder={'{"name": "{{full_name}}", "email": "{{email}}"}'}
                  value={step.config.customBodyJson ?? ""}
                  disabled={!isAdmin}
                  onChange={(e) => onChangeStep({ ...step, config: { ...step.config, customBodyJson: e.target.value } })}
                />
              </div>
            )}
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
                    placeholder="Header name"
                    value={h.key}
                    disabled={!isAdmin}
                    onChange={(e) => {
                      const next = (step.config.headers ?? []).map((x, j) => (j === i ? { ...x, key: e.target.value } : x));
                      onChangeStep({ ...step, config: { ...step.config, headers: next } });
                    }}
                  />
                  <input
                    type="text"
                    className="wf-input"
                    placeholder="Value"
                    value={h.value}
                    disabled={!isAdmin}
                    onChange={(e) => {
                      const next = (step.config.headers ?? []).map((x, j) => (j === i ? { ...x, value: e.target.value } : x));
                      onChangeStep({ ...step, config: { ...step.config, headers: next } });
                    }}
                  />
                  {isAdmin && (
                    <button
                      type="button"
                      className="wf-icon-btn"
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
          </>
        )}
      </div>
    </aside>
  );
}
