"use client";

import "./adonisWorkspace.css";
import { useEffect, useMemo, useState } from "react";
import { Check, RotateCcw, ShieldCheck } from "lucide-react";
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

export function RoutinesPanel({ isAdmin }: { isAdmin: boolean }) {
  const [saved, setSaved] = useState<AutonomyPolicy>(DEFAULT_AUTONOMY_POLICY);
  const [draft, setDraft] = useState<AutonomyPolicy>(DEFAULT_AUTONOMY_POLICY);
  const [trustScores, setTrustScores] = useState<EarnedTrustSummary[]>([]);
  const [lastBriefSentDate, setLastBriefSentDate] = useState<string | null>(null);
  const [whatsappConfigured, setWhatsappConfigured] = useState(false);
  const [canEdit, setCanEdit] = useState(isAdmin);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/adonis/routines", { cache: "no-store" });
        const data = (await res.json()) as RoutinesPayload;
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
