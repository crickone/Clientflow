"use client";

import "./adonisWorkspace.css";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  DEFAULT_AUTONOMY_POLICY,
  HARD_MAX_AD_SHIFT_CENTS,
  HARD_MAX_AD_SHIFT_PCT,
  HARD_MAX_PROACTIVE_OUTREACH_PER_DAY,
  type AutonomyDomain,
  type AutonomyPolicy,
  type AutonomyTier,
} from "@/lib/adonis/autonomyPolicy";
import {
  CUSTOM_ROUTINE_TEMPLATES,
  formatCustomRoutineSchedule,
  MAX_CUSTOM_ROUTINES,
  MAX_ROUTINE_NAME_CHARS,
  MAX_ROUTINE_PROMPT_CHARS,
  WEEKDAY_OPTIONS,
  type CustomRoutine,
  type CustomRoutineCadence,
  type CustomRoutineTemplate,
  type WeekdayKey,
} from "@/lib/adonis/customRoutinesModel";
import type { EarnedTrustSummary } from "@/lib/adonis/proactiveModel";
import {
  countRoutineTiers,
  ROUTINE_DEFINITIONS,
  TIER_OPTIONS,
} from "@/lib/adonis/routinesModel";

interface RoutinesPayload {
  ok: boolean;
  policy: AutonomyPolicy;
  trustScores?: EarnedTrustSummary[];
  lastBriefSentDate: string | null;
  whatsappConfigured: boolean;
  canEdit: boolean;
  error?: string;
}

interface CustomFormState {
  editingId: string | null;
  name: string;
  prompt: string;
  cadence: CustomRoutineCadence;
  timeHm: string;
  dayOfWeek: WeekdayKey;
  dayOfMonth: number;
  notifyAdmin: boolean;
  deliverWhatsApp: boolean;
}

const EMPTY_CUSTOM_FORM: CustomFormState = {
  editingId: null,
  name: "",
  prompt: "",
  cadence: "weekly",
  timeHm: "08:00",
  dayOfWeek: "mon",
  dayOfMonth: 1,
  notifyAdmin: true,
  deliverWhatsApp: false,
};

export function RoutinesPanel({
  isAdmin,
  onOpenConversation,
}: {
  isAdmin: boolean;
  onOpenConversation?: (conversationId: string) => void;
}) {
  const [saved, setSaved] = useState<AutonomyPolicy>(DEFAULT_AUTONOMY_POLICY);
  const [draft, setDraft] = useState<AutonomyPolicy>(DEFAULT_AUTONOMY_POLICY);
  const [trustScores, setTrustScores] = useState<EarnedTrustSummary[]>([]);
  const [lastBriefSentDate, setLastBriefSentDate] = useState<string | null>(null);
  const [whatsappConfigured, setWhatsappConfigured] = useState(false);
  const [canEdit, setCanEdit] = useState(isAdmin);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [customRoutines, setCustomRoutines] = useState<CustomRoutine[]>([]);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customForm, setCustomForm] = useState<CustomFormState>(EMPTY_CUSTOM_FORM);
  const [customSaving, setCustomSaving] = useState(false);
  const [customBusyId, setCustomBusyId] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [res, crRes] = await Promise.all([
          fetch("/api/adonis/routines", { cache: "no-store" }),
          fetch("/api/adonis/custom-routines", { cache: "no-store" }),
        ]);
        const data = (await res.json()) as RoutinesPayload;
        const crData = (await crRes.json().catch(() => ({}))) as { ok?: boolean; routines?: CustomRoutine[] };
        if (!active) return;
        if (res.ok && data.ok) {
          setSaved(data.policy);
          setDraft(data.policy);
          setTrustScores(data.trustScores ?? []);
          setLastBriefSentDate(data.lastBriefSentDate);
          setWhatsappConfigured(data.whatsappConfigured);
          setCanEdit(data.canEdit);
        } else {
          toast.error(data.error || "Could not load routines.");
        }
        if (crRes.ok && crData.ok && Array.isArray(crData.routines)) {
          setCustomRoutines(crData.routines);
        }
      } catch {
        if (active) toast.error("Could not load routines.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);
  const counts = useMemo(() => countRoutineTiers(draft), [draft]);

  function setTier(domain: AutonomyDomain, tier: AutonomyTier) {
    if (!canEdit) return;
    setDraft((prev) => ({
      ...prev,
      tiers: { ...prev.tiers, [domain]: tier },
    }));
  }

  async function saveChanges() {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/adonis/routines", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await res.json()) as { ok: boolean; policy?: AutonomyPolicy; error?: string };
      if (!res.ok || !data.ok || !data.policy) {
        toast.error(data.error || "Could not save routines.");
        return;
      }
      setSaved(data.policy);
      setDraft(data.policy);
      toast.success("Routines saved");
    } catch {
      toast.error("Could not save routines.");
    } finally {
      setSaving(false);
    }
  }

  function openNewRoutineForm(template?: CustomRoutineTemplate) {
    if (!canEdit) return;
    if (template) {
      setCustomForm({
        editingId: null,
        name: template.name,
        prompt: template.prompt,
        cadence: template.cadence,
        timeHm: template.timeHm,
        dayOfWeek: template.dayOfWeek,
        dayOfMonth: template.dayOfMonth,
        notifyAdmin: true,
        deliverWhatsApp: false,
      });
    } else {
      setCustomForm(EMPTY_CUSTOM_FORM);
    }
    setShowCustomForm(true);
  }

  function openEditRoutineForm(r: CustomRoutine) {
    if (!canEdit) return;
    setCustomForm({
      editingId: r.id,
      name: r.name,
      prompt: r.prompt,
      cadence: r.cadence,
      timeHm: r.timeHm,
      dayOfWeek: r.dayOfWeek,
      dayOfMonth: r.dayOfMonth,
      notifyAdmin: r.notifyAdmin,
      deliverWhatsApp: r.deliverWhatsApp,
    });
    setShowCustomForm(true);
  }

  async function saveCustomRoutine(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || customSaving) return;
    setCustomSaving(true);
    try {
      const isEdit = Boolean(customForm.editingId);
      const res = await fetch("/api/adonis/custom-routines", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit ? { id: customForm.editingId } : {}),
          name: customForm.name,
          prompt: customForm.prompt,
          cadence: customForm.cadence,
          timeHm: customForm.timeHm,
          dayOfWeek: customForm.dayOfWeek,
          dayOfMonth: customForm.dayOfMonth,
          notifyAdmin: customForm.notifyAdmin,
          deliverWhatsApp: customForm.deliverWhatsApp,
        }),
      });
      const data = (await res.json()) as { ok: boolean; routines?: CustomRoutine[]; error?: string };
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not save custom routine.");
        return;
      }
      if (data.routines) setCustomRoutines(data.routines);
      setShowCustomForm(false);
      setCustomForm(EMPTY_CUSTOM_FORM);
      toast.success(isEdit ? "Custom routine updated" : "Custom routine created");
    } catch {
      toast.error("Could not save custom routine.");
    } finally {
      setCustomSaving(false);
    }
  }

  async function toggleCustomRoutineEnabled(r: CustomRoutine) {
    if (!canEdit || customBusyId) return;
    setCustomBusyId(r.id);
    try {
      const res = await fetch("/api/adonis/custom-routines", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: r.id, enabled: !r.enabled }),
      });
      const data = (await res.json()) as { ok: boolean; routines?: CustomRoutine[]; error?: string };
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not update routine.");
        return;
      }
      if (data.routines) setCustomRoutines(data.routines);
      toast.success(r.enabled ? "Routine paused" : "Routine resumed");
    } catch {
      toast.error("Could not update routine.");
    } finally {
      setCustomBusyId(null);
    }
  }

  async function removeCustomRoutine(r: CustomRoutine) {
    if (!canEdit || customBusyId) return;
    setCustomBusyId(r.id);
    try {
      const res = await fetch(`/api/adonis/custom-routines?id=${encodeURIComponent(r.id)}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { ok: boolean; routines?: CustomRoutine[]; error?: string };
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Could not delete routine.");
        return;
      }
      if (data.routines) setCustomRoutines(data.routines);
      toast.success("Custom routine deleted");
    } catch {
      toast.error("Could not delete routine.");
    } finally {
      setCustomBusyId(null);
    }
  }

  async function runCustomRoutineNow(r: CustomRoutine) {
    if (!canEdit || runningId) return;
    setRunningId(r.id);
    try {
      const res = await fetch(`/api/adonis/custom-routines/${encodeURIComponent(r.id)}/run`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        ok: boolean;
        conversationId?: string | null;
        pendingCount?: number;
        routines?: CustomRoutine[];
        error?: string | null;
      };
      if (data.routines) setCustomRoutines(data.routines);
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Routine run failed.");
        return;
      }
      const note =
        data.pendingCount && data.pendingCount > 0
          ? `Ready — ${data.pendingCount} ${data.pendingCount === 1 ? "action" : "actions"} waiting for approval`
          : "Routine finished — opening chat thread";
      toast.success(note);
      if (data.conversationId && onOpenConversation) {
        onOpenConversation(data.conversationId);
      }
    } catch {
      toast.error("Could not run custom routine.");
    } finally {
      setRunningId(null);
    }
  }

  return (
    <div className="adonis-panel-scroll">
      <div className="adonis-panel-inner">
        <header className="adonis-panel-head">
          <div>
            <h1 className="adonis-panel-title">Routines</h1>
            <p className="adonis-panel-sub">
              Control exactly which recurring jobs Adonis observes, drafts for approval, or runs automatically.
              Clinical safety guardrails stay locked on across every tier.
            </p>
          </div>
          {canEdit && (
            <div className="adonis-panel-actions">
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDraft(saved)}
                  disabled={saving}
                >
                  <RotateCcw size={13} aria-hidden />
                  Discard
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={saving}
                disabled={!dirty || loading}
                onClick={() => void saveChanges()}
              >
                <Check size={14} aria-hidden />
                Save changes
              </Button>
            </div>
          )}
        </header>

        <div className="adonis-stat-strip">
          <div className="adonis-stat-group">
            <span className="adonis-stat-item">
              <span className="adonis-stat-dot adonis-stat-dot--autopilot" aria-hidden />
              {counts.autopilot} autopilot
            </span>
            <span className="adonis-stat-item">
              <span className="adonis-stat-dot adonis-stat-dot--approve" aria-hidden />
              {counts.approve} approve first
            </span>
            <span className="adonis-stat-item">
              <span className="adonis-stat-dot" aria-hidden />
              {counts.shadow} shadow
            </span>
          </div>
          <span className="adonis-guardrail-pill">
            <ShieldCheck size={14} strokeWidth={1.8} aria-hidden />
            Clinical red flags always hold for human review
          </span>
        </div>

        {loading ? (
          <div className="adonis-mem-empty">Loading workspace routines...</div>
        ) : (
          <>
            <div className="adonis-routine-list" role="list">
              {ROUTINE_DEFINITIONS.map((def) => {
                const currentTier = draft.tiers[def.domain];
                const schedLine = def.scheduleSummary ? def.scheduleSummary(draft) : null;
                const trust = trustScores.find((t) => t.domain === def.domain);
                return (
                  <div key={def.domain} className="adonis-routine-row" role="listitem">
                    <div>
                      <h2 className="adonis-routine-name">{def.title}</h2>
                      {schedLine && <p className="adonis-routine-sched">{schedLine}</p>}
                      {trust && trust.totalDecided > 0 && (
                        <p className="adonis-routine-trust tabular">
                          Earned trust: {Math.round(trust.unchangedRate * 100)}% unchanged across {trust.totalDecided}{" "}
                          {trust.totalDecided === 1 ? "review" : "reviews"}
                          {trust.readyForAutopilot ? " · Ready for Autopilot" : ""}
                        </p>
                      )}
                      <div className="adonis-routine-flow">
                        <div className="adonis-routine-flow-line">
                          <span className="adonis-routine-flow-k">Trigger</span>
                          <span>{def.trigger}</span>
                        </div>
                        <div className="adonis-routine-flow-line">
                          <span className="adonis-routine-flow-k">Guardrail</span>
                          <span>{def.guardrail}</span>
                        </div>
                        <div className="adonis-routine-flow-line">
                          <span className="adonis-routine-flow-k">Action</span>
                          <span>{def.action}</span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="adonis-tier-seg"
                      role="radiogroup"
                      aria-label={`${def.title} autonomy mode`}
                    >
                      {TIER_OPTIONS.map((opt) => {
                        const active = currentTier === opt.tier;
                        return (
                          <button
                            key={opt.tier}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            title={opt.shortDesc}
                            className="adonis-tier-btn"
                            data-active={active ? "true" : "false"}
                            data-tier={opt.tier}
                            disabled={!canEdit}
                            onClick={() => setTier(def.domain, opt.tier)}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <section className="adonis-custom-section" aria-label="Custom plain-English routines">
              <div className="adonis-learn-head">
                <div>
                  <h2 className="adonis-learn-title">Custom routines</h2>
                  <p className="adonis-panel-sub">
                    Describe any recurring check, audit, or briefing in plain English. Adonis runs it on schedule
                    and saves the result as a chat thread — any proposed sends or changes always wait for your approval.
                  </p>
                </div>
                {canEdit && customRoutines.length < MAX_CUSTOM_ROUTINES && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => (showCustomForm ? setShowCustomForm(false) : openNewRoutineForm())}
                  >
                    <Plus size={14} aria-hidden />
                    {showCustomForm ? "Close editor" : "New routine"}
                  </Button>
                )}
              </div>

              {canEdit && !showCustomForm && customRoutines.length < MAX_CUSTOM_ROUTINES && (
                <div className="adonis-template-bar" aria-label="Starter templates">
                  <span className="adonis-template-label">Starter templates:</span>
                  {CUSTOM_ROUTINE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.key}
                      type="button"
                      className="adonis-template-chip"
                      onClick={() => openNewRoutineForm(tpl)}
                    >
                      + {tpl.name}
                    </button>
                  ))}
                </div>
              )}

              {canEdit && showCustomForm && (
                <form className="adonis-cr-form" onSubmit={(e) => void saveCustomRoutine(e)}>
                  <div className="adonis-field-group">
                    <label className="adonis-field-label" htmlFor="cr-name">
                      Routine name
                    </label>
                    <input
                      id="cr-name"
                      type="text"
                      className="adonis-input"
                      maxLength={MAX_ROUTINE_NAME_CHARS}
                      placeholder="e.g. Monday revenue and pipeline brief"
                      value={customForm.name}
                      onChange={(e) => setCustomForm((prev) => ({ ...prev, name: e.target.value }))}
                      required
                    />
                  </div>

                  <div className="adonis-field-group">
                    <label className="adonis-field-label" htmlFor="cr-prompt">
                      What should Adonis do? (plain English)
                    </label>
                    <textarea
                      id="cr-prompt"
                      className="adonis-q-textarea"
                      rows={4}
                      maxLength={MAX_ROUTINE_PROMPT_CHARS}
                      placeholder="Check last week's revenue, paid packages, and empty slots for the next 3 days, then summarize priorities and draft up to 3 fill messages for my approval."
                      value={customForm.prompt}
                      onChange={(e) => setCustomForm((prev) => ({ ...prev, prompt: e.target.value }))}
                      required
                    />
                  </div>

                  <div className="adonis-cr-sched-grid">
                    <div className="adonis-field-group">
                      <label className="adonis-field-label" htmlFor="cr-cadence">
                        Schedule
                      </label>
                      <select
                        id="cr-cadence"
                        className="adonis-input"
                        value={customForm.cadence}
                        onChange={(e) =>
                          setCustomForm((prev) => ({
                            ...prev,
                            cadence: e.target.value as CustomRoutineCadence,
                          }))
                        }
                      >
                        <option value="daily">Every day</option>
                        <option value="weekdays">Weekdays (Mon-Fri)</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </div>

                    {customForm.cadence === "weekly" && (
                      <div className="adonis-field-group">
                        <label className="adonis-field-label" htmlFor="cr-weekday">
                          Day of week
                        </label>
                        <select
                          id="cr-weekday"
                          className="adonis-input"
                          value={customForm.dayOfWeek}
                          onChange={(e) =>
                            setCustomForm((prev) => ({
                              ...prev,
                              dayOfWeek: e.target.value as WeekdayKey,
                            }))
                          }
                        >
                          {WEEKDAY_OPTIONS.map((w) => (
                            <option key={w.key} value={w.key}>
                              {w.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {customForm.cadence === "monthly" && (
                      <div className="adonis-field-group">
                        <label className="adonis-field-label" htmlFor="cr-dom">
                          Day of month (1-28)
                        </label>
                        <input
                          id="cr-dom"
                          type="number"
                          min={1}
                          max={28}
                          className="adonis-input"
                          value={customForm.dayOfMonth}
                          onChange={(e) =>
                            setCustomForm((prev) => ({
                              ...prev,
                              dayOfMonth: Math.max(1, Math.min(28, Number(e.target.value) || 1)),
                            }))
                          }
                        />
                      </div>
                    )}

                    <div className="adonis-field-group">
                      <label className="adonis-field-label" htmlFor="cr-time">
                        Time (Irish local)
                      </label>
                      <input
                        id="cr-time"
                        type="time"
                        className="adonis-input"
                        value={customForm.timeHm}
                        onChange={(e) =>
                          setCustomForm((prev) => ({ ...prev, timeHm: e.target.value || "08:00" }))
                        }
                      />
                    </div>
                  </div>

                  <div className="adonis-cr-checks">
                    <label className="adonis-cr-check">
                      <input
                        type="checkbox"
                        checked={customForm.notifyAdmin}
                        onChange={(e) =>
                          setCustomForm((prev) => ({ ...prev, notifyAdmin: e.target.checked }))
                        }
                      />
                      <span>Alert me in notifications and phone push when finished</span>
                    </label>
                    <label className="adonis-cr-check">
                      <input
                        type="checkbox"
                        checked={customForm.deliverWhatsApp}
                        onChange={(e) =>
                          setCustomForm((prev) => ({ ...prev, deliverWhatsApp: e.target.checked }))
                        }
                      />
                      <span>Also send a brief summary to my WhatsApp number below</span>
                    </label>
                  </div>

                  <div className="adonis-q-btns">
                    <Button type="submit" variant="secondary" size="sm" loading={customSaving}>
                      <Check size={13} aria-hidden />
                      {customForm.editingId ? "Save routine" : "Create routine"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setShowCustomForm(false);
                        setCustomForm(EMPTY_CUSTOM_FORM);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}

              {customRoutines.length === 0 ? (
                <div className="adonis-mem-empty" style={{ padding: "20px 0" }}>
                  No custom routines yet. Pick a starter template above or write your own recurring check in plain English.
                </div>
              ) : (
                <div className="adonis-routine-list" role="list">
                  {customRoutines.map((r) => (
                    <div
                      key={r.id}
                      className="adonis-cr-row"
                      data-paused={r.enabled ? "false" : "true"}
                      role="listitem"
                    >
                      <div>
                        <div className="adonis-cr-head">
                          <h3 className="adonis-routine-name" style={{ margin: 0 }}>
                            {r.name}
                          </h3>
                          {!r.enabled && <span className="adonis-learn-pill">Paused</span>}
                          {r.lastPendingCount > 0 && (
                            <span className="adonis-learn-pill">
                              {r.lastPendingCount} awaiting approval
                            </span>
                          )}
                        </div>
                        <p className="adonis-routine-sched" style={{ marginTop: 4 }}>
                          {formatCustomRoutineSchedule(r)}
                          {r.lastRunAt
                            ? ` · Last run ${new Date(r.lastRunAt).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
                            : " · Not run yet"}
                        </p>
                        <p className="adonis-cr-prompt">{r.prompt}</p>
                        {r.lastRunSummary && r.lastRunStatus === "ok" && (
                          <p className="adonis-cr-last">Last result: {r.lastRunSummary}</p>
                        )}
                        {r.lastError && r.lastRunStatus === "error" && (
                          <p className="adonis-cr-err">Last error: {r.lastError}</p>
                        )}
                      </div>

                      <div className="adonis-learn-acts">
                        {r.lastConversationId && onOpenConversation && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => onOpenConversation(r.lastConversationId!)}
                          >
                            <ArrowUpRight size={13} aria-hidden />
                            Open last run
                          </Button>
                        )}
                        {canEdit && (
                          <>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              loading={runningId === r.id}
                              onClick={() => void runCustomRoutineNow(r)}
                            >
                              <Play size={12} aria-hidden />
                              Run now
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              loading={customBusyId === r.id}
                              onClick={() => void toggleCustomRoutineEnabled(r)}
                            >
                              {r.enabled ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
                              {r.enabled ? "Pause" : "Resume"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Edit custom routine"
                              onClick={() => openEditRoutineForm(r)}
                            >
                              <Pencil size={13} aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Delete custom routine"
                              loading={customBusyId === r.id}
                              onClick={() => void removeCustomRoutine(r)}
                            >
                              <Trash2 size={13} aria-hidden />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="adonis-limits-section" aria-label="Schedule and safety limits">
              <h2 className="adonis-limits-heading">Schedule &amp; safety ceilings</h2>
              <div className="adonis-limits-grid">
                <div className="adonis-field-group">
                  <label className="adonis-field-label" htmlFor="routine-brief-phone">
                    Morning brief WhatsApp number
                  </label>
                  <input
                    id="routine-brief-phone"
                    type="tel"
                    className="adonis-input"
                    placeholder="+353 87 123 4567"
                    disabled={!canEdit}
                    value={draft.morningBriefPhone ?? ""}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        morningBriefPhone: e.target.value.trim() ? e.target.value : null,
                      }))
                    }
                  />
                  <span className="adonis-field-hint">
                    {whatsappConfigured
                      ? lastBriefSentDate
                        ? `WhatsApp connected. Last brief sent ${lastBriefSentDate}.`
                        : "WhatsApp connected. Set Morning operations brief to Autopilot to deliver daily."
                      : "Connect WhatsApp under Settings before enabling automatic delivery."}
                  </span>
                </div>

                <div className="adonis-field-group">
                  <label className="adonis-field-label" htmlFor="routine-brief-time">
                    Morning brief send time (24h local)
                  </label>
                  <input
                    id="routine-brief-time"
                    type="time"
                    className="adonis-input"
                    disabled={!canEdit}
                    value={draft.morningBriefTimeHm}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        morningBriefTimeHm: e.target.value || "07:30",
                      }))
                    }
                  />
                  <span className="adonis-field-hint">
                    Dispatched once per day at or after this local studio time.
                  </span>
                </div>

                <div className="adonis-field-group">
                  <label className="adonis-field-label" htmlFor="routine-confidence">
                    Autopilot confidence floor ({Math.round(draft.minConfidence * 100)}%)
                  </label>
                  <input
                    id="routine-confidence"
                    type="range"
                    min={50}
                    max={99}
                    step={1}
                    disabled={!canEdit}
                    value={Math.round(draft.minConfidence * 100)}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        minConfidence: Number(e.target.value) / 100,
                      }))
                    }
                  />
                  <span className="adonis-field-hint">
                    Any proposed autopilot action below this confidence drops into Approval Gate.
                  </span>
                </div>

                <div className="adonis-field-group">
                  <label className="adonis-field-label" htmlFor="routine-ad-pct">
                    Daily paid ad shift cap (% / EUR)
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <input
                      id="routine-ad-pct"
                      type="number"
                      min={0}
                      max={HARD_MAX_AD_SHIFT_PCT}
                      className="adonis-input"
                      aria-label="Daily ad budget shift percentage cap"
                      disabled={!canEdit}
                      value={draft.dailyAdShiftCapPct}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          dailyAdShiftCapPct: Math.max(
                            0,
                            Math.min(HARD_MAX_AD_SHIFT_PCT, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                    />
                    <input
                      id="routine-ad-eur"
                      type="number"
                      min={0}
                      max={Math.floor(HARD_MAX_AD_SHIFT_CENTS / 100)}
                      className="adonis-input"
                      aria-label="Daily ad budget shift euro cap"
                      disabled={!canEdit}
                      value={Math.round(draft.dailyAdShiftCapCents / 100)}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          dailyAdShiftCapCents: Math.max(
                            0,
                            Math.min(
                              HARD_MAX_AD_SHIFT_CENTS,
                              Math.round((Number(e.target.value) || 0) * 100),
                            ),
                          ),
                        }))
                      }
                    />
                  </div>
                  <span className="adonis-field-hint">
                    Hard platform ceiling: {HARD_MAX_AD_SHIFT_PCT}% and EUR {HARD_MAX_AD_SHIFT_CENTS / 100}/day.
                  </span>
                </div>

                <div className="adonis-field-group">
                  <label className="adonis-field-label" htmlFor="routine-outreach-cap">
                    Daily proactive outreach cap (messages/day)
                  </label>
                  <input
                    id="routine-outreach-cap"
                    type="number"
                    min={1}
                    max={HARD_MAX_PROACTIVE_OUTREACH_PER_DAY}
                    className="adonis-input"
                    disabled={!canEdit}
                    value={draft.dailyProactiveOutreachCap}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        dailyProactiveOutreachCap: Math.max(
                          1,
                          Math.min(HARD_MAX_PROACTIVE_OUTREACH_PER_DAY, Number(e.target.value) || 1),
                        ),
                      }))
                    }
                  />
                  <span className="adonis-field-hint">
                    Hard platform ceiling: {HARD_MAX_PROACTIVE_OUTREACH_PER_DAY}/day. Clients also have a 7-day cooldown.
                  </span>
                </div>

                <div className="adonis-field-group">
                  <label className="adonis-field-label" htmlFor="routine-quiet-end">
                    Studio daytime hours (proactive messaging window)
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <input
                      id="routine-quiet-end"
                      type="time"
                      className="adonis-input"
                      aria-label="Proactive outreach earliest start time"
                      disabled={!canEdit}
                      value={draft.quietHoursEndHm}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          quietHoursEndHm: e.target.value || "08:30",
                        }))
                      }
                    />
                    <input
                      id="routine-quiet-start"
                      type="time"
                      className="adonis-input"
                      aria-label="Proactive outreach latest send time"
                      disabled={!canEdit}
                      value={draft.quietHoursStartHm}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          quietHoursStartHm: e.target.value || "20:00",
                        }))
                      }
                    />
                  </div>
                  <span className="adonis-field-hint">
                    Outside these hours, Autopilot queues messages for morning instead of texting late.
                  </span>
                </div>
              </div>
              {!canEdit && (
                <p className="adonis-field-hint" style={{ marginTop: 12 }}>
                  Only workspace admins can edit routine tiers or spend ceilings.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
