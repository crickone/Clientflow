/**
 * Graduated Autonomy Policy Engine for Adonis.
 *
 * Pure, dependency-free decision logic: every proposed autonomous action
 * passes through `evaluateAutonomy`, which enforces:
 *   1. Per-domain trust tier ("shadow" | "approve" | "autopilot")
 *   2. Deterministic clinical & medical safety guardrails (always holds)
 *   3. Confidence threshold floor
 *   4. Daily ad spend shift caps (% and absolute cents)
 */

export type AutonomyTier = "shadow" | "approve" | "autopilot";

export type AutonomyDomain =
  | "inbox_replies"
  | "slot_fill_outreach"
  | "churn_recovery"
  | "lead_rescue"
  | "review_replies"
  | "ad_budget_shift"
  | "voice_booking"
  | "morning_brief";

export interface AutonomyPolicy {
  tiers: Record<AutonomyDomain, AutonomyTier>;
  /** Minimum model confidence (0..1) required for autopilot execution. */
  minConfidence: number;
  /** Maximum single-day ad budget shift percentage (0..30). */
  dailyAdShiftCapPct: number;
  /** Maximum single-day ad budget shift in minor currency units (cents). */
  dailyAdShiftCapCents: number;
  /** Maximum proactive customer outreach messages auto-sent per day (1..40). */
  dailyProactiveOutreachCap: number;
  /** Local HH:MM time (24h) when proactive outreach quiet hours start. */
  quietHoursStartHm: string;
  /** Local HH:MM time (24h) when proactive outreach quiet hours end. */
  quietHoursEndHm: string;
  /** Optional owner WhatsApp number (E.164 or local digits) for Morning Brief. */
  morningBriefPhone: string | null;
  /** Local HH:MM time (24h) for Morning Operations Brief delivery. */
  morningBriefTimeHm: string;
}

export const HARD_MAX_AD_SHIFT_PCT = 30;
export const HARD_MAX_AD_SHIFT_CENTS = 50_000; // EUR 500/day absolute platform ceiling
export const HARD_MAX_PROACTIVE_OUTREACH_PER_DAY = 40;

export const PROACTIVE_OUTREACH_DOMAINS: ReadonlySet<AutonomyDomain> = new Set([
  "slot_fill_outreach",
  "churn_recovery",
  "lead_rescue",
]);

export const DEFAULT_AUTONOMY_POLICY: AutonomyPolicy = {
  tiers: {
    inbox_replies: "approve",
    slot_fill_outreach: "approve",
    churn_recovery: "approve",
    lead_rescue: "approve",
    review_replies: "approve",
    ad_budget_shift: "approve",
    voice_booking: "approve",
    morning_brief: "approve",
  },
  minConfidence: 0.88,
  dailyAdShiftCapPct: 20,
  dailyAdShiftCapCents: 10_000, // EUR 100/day default cap
  dailyProactiveOutreachCap: 15,
  quietHoursStartHm: "20:00",
  quietHoursEndHm: "08:30",
  morningBriefPhone: null,
  morningBriefTimeHm: "07:30",
};

const VALID_TIERS = new Set<AutonomyTier>(["shadow", "approve", "autopilot"]);
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export type PartialAutonomyPolicyInput = Omit<Partial<AutonomyPolicy>, "tiers"> & {
  tiers?: Partial<Record<AutonomyDomain, AutonomyTier>>;
};

/** Coerce untrusted/partial stored JSON into a safe, bounded AutonomyPolicy. */
export function normalizeAutonomyPolicy(raw: PartialAutonomyPolicyInput | null | undefined): AutonomyPolicy {
  const tiers: Record<AutonomyDomain, AutonomyTier> = { ...DEFAULT_AUTONOMY_POLICY.tiers };
  if (raw?.tiers && typeof raw.tiers === "object") {
    for (const k of Object.keys(tiers) as AutonomyDomain[]) {
      const candidate = raw.tiers[k];
      if (candidate && VALID_TIERS.has(candidate)) {
        tiers[k] = candidate;
      }
    }
  }
  const minConfidence =
    typeof raw?.minConfidence === "number" && Number.isFinite(raw.minConfidence)
      ? Math.max(0.5, Math.min(0.99, raw.minConfidence))
      : DEFAULT_AUTONOMY_POLICY.minConfidence;

  const dailyAdShiftCapPct =
    typeof raw?.dailyAdShiftCapPct === "number" && Number.isFinite(raw.dailyAdShiftCapPct)
      ? Math.max(0, Math.min(HARD_MAX_AD_SHIFT_PCT, Math.round(raw.dailyAdShiftCapPct)))
      : DEFAULT_AUTONOMY_POLICY.dailyAdShiftCapPct;

  const dailyAdShiftCapCents =
    typeof raw?.dailyAdShiftCapCents === "number" && Number.isFinite(raw.dailyAdShiftCapCents)
      ? Math.max(0, Math.min(HARD_MAX_AD_SHIFT_CENTS, Math.round(raw.dailyAdShiftCapCents)))
      : DEFAULT_AUTONOMY_POLICY.dailyAdShiftCapCents;

  const dailyProactiveOutreachCap =
    typeof raw?.dailyProactiveOutreachCap === "number" && Number.isFinite(raw.dailyProactiveOutreachCap)
      ? Math.max(1, Math.min(HARD_MAX_PROACTIVE_OUTREACH_PER_DAY, Math.round(raw.dailyProactiveOutreachCap)))
      : DEFAULT_AUTONOMY_POLICY.dailyProactiveOutreachCap;

  const quietHoursStartHm =
    typeof raw?.quietHoursStartHm === "string" && HM_RE.test(raw.quietHoursStartHm.trim())
      ? raw.quietHoursStartHm.trim()
      : DEFAULT_AUTONOMY_POLICY.quietHoursStartHm;

  const quietHoursEndHm =
    typeof raw?.quietHoursEndHm === "string" && HM_RE.test(raw.quietHoursEndHm.trim())
      ? raw.quietHoursEndHm.trim()
      : DEFAULT_AUTONOMY_POLICY.quietHoursEndHm;

  const phone = typeof raw?.morningBriefPhone === "string" && raw.morningBriefPhone.trim()
    ? raw.morningBriefPhone.trim()
    : null;

  const hm =
    typeof raw?.morningBriefTimeHm === "string" && HM_RE.test(raw.morningBriefTimeHm.trim())
      ? raw.morningBriefTimeHm.trim()
      : DEFAULT_AUTONOMY_POLICY.morningBriefTimeHm;

  return {
    tiers,
    minConfidence,
    dailyAdShiftCapPct,
    dailyAdShiftCapCents,
    dailyProactiveOutreachCap,
    quietHoursStartHm,
    quietHoursEndHm,
    morningBriefPhone: phone,
    morningBriefTimeHm: hm,
  };
}

/** Pure check: returns true if `nowMs` falls within studio quiet hours (handles overnight wrap e.g. 20:00 -> 08:30). */
export function isWithinQuietHours(
  nowMs: number,
  startHm: string,
  endHm: string,
  timeZone = "Europe/Dublin",
): boolean {
  if (!HM_RE.test(startHm) || !HM_RE.test(endHm) || startHm === endHm) return false;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const rawHour = parts.find((p) => p.type === "hour")?.value ?? "12";
  const hour = rawHour === "24" ? "00" : rawHour;
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const nowHm = `${hour}:${minute}`;
  if (startHm > endHm) {
    // Overnight window, e.g. 20:00 to 08:30
    return nowHm >= startHm || nowHm < endHm;
  }
  return nowHm >= startHm && nowHm < endHm;
}

export interface ClinicalGuardrailMatch {
  flagged: boolean;
  reasons: string[];
}

const CLINICAL_GUARDRAIL_RULES: Array<{ reason: string; re: RegExp }> = [
  {
    reason: "medical_diagnosis_or_cure_claim",
    re: /\b(diagnos(e|is|ing)|cur(e|es|ed|ing)\s+(your|the|cancer|disease|diabetes|depression|arthritis|asthma|pain)|guaranteed\s+(cure|recovery|heal|medical\s+result)|prescrib(e|ing)\s+(medication|dosage|drugs)|stop\s+taking\s+your\s+(medication|meds|prescription))\b/i,
  },
  {
    reason: "clinical_emergency_or_red_flag",
    re: /\b(chest\s+pain|shortness\s+of\s+breath|suicid(al|e)|self[-\s]?harm|miscarriage|ectopic|blood\s+clot|stroke\s+symptoms|unconscious|seizure)\b/i,
  },
  {
    reason: "contraindicated_medical_advice",
    re: /\b(safe\s+during\s+(chemo|chemotherapy|pregnancy\s+complication)|replace\s+your\s+(doctor|gp|physician|surgeon|oncologist))\b/i,
  },
];

/**
 * Deterministic clinical-claim and red-flag scanner.
 * Runs synchronously without an LLM call so unsafe health/medical language can
 * never slip through autopilot.
 */
export function checkClinicalGuardrail(text: string | null | undefined): ClinicalGuardrailMatch {
  const s = (text ?? "").trim();
  if (!s) return { flagged: false, reasons: [] };
  const reasons: string[] = [];
  for (const rule of CLINICAL_GUARDRAIL_RULES) {
    if (rule.re.test(s)) reasons.push(rule.reason);
  }
  return { flagged: reasons.length > 0, reasons };
}

export type AutonomyVerdict = "execute_now" | "queue_approval" | "log_shadow" | "hold_for_human";

export interface AutonomyEvaluation {
  verdict: AutonomyVerdict;
  reason: string;
  guardrailReasons: string[];
}

export interface EvaluateAutonomyInput {
  domain: AutonomyDomain;
  policy: AutonomyPolicy;
  /** Model confidence 0..1 (defaults to 1 for deterministic scheduled tasks). */
  confidence?: number;
  /** Outbound text (message/ad copy) checked against clinical guardrails. */
  outboundText?: string | null;
  /** Explicit upstream sensitive flag (e.g. from inbox triage). */
  sensitive?: boolean;
  /** Star rating (1..5) for Google review replies; 1-3 star reviews always hold for humans. */
  reviewRating?: number | null;
  /** Current timestamp in ms for studio quiet-hours enforcement on proactive outreach. */
  nowMs?: number;
  /** Studio IANA timezone for quiet-hours check (defaults to Europe/Dublin). */
  timeZone?: string;
  /** Number of proactive outreach messages already auto-sent today. */
  alreadySentProactiveToday?: number;
  /** Proposed ad spend delta for `ad_budget_shift` domain. */
  adSpendDelta?: {
    deltaPct: number;
    deltaCents: number;
    alreadyShiftedTodayCents?: number;
  };
}

/**
 * Decide whether Adonis executes autonomously, queues an approval card, logs
 * in shadow mode, or holds for human intervention.
 */
export function evaluateAutonomy(input: EvaluateAutonomyInput): AutonomyEvaluation {
  const guardrail = checkClinicalGuardrail(input.outboundText);
  if (input.sensitive || guardrail.flagged) {
    return {
      verdict: "hold_for_human",
      reason: guardrail.flagged
        ? `Held by clinical safety guardrail (${guardrail.reasons.join(", ")})`
        : "Held because conversation was marked sensitive",
      guardrailReasons: guardrail.reasons.length ? guardrail.reasons : ["sensitive_conversation"],
    };
  }

  if (
    input.domain === "review_replies" &&
    typeof input.reviewRating === "number" &&
    input.reviewRating <= 3
  ) {
    return {
      verdict: "hold_for_human",
      reason: `Held for human review (${input.reviewRating}-star Google review)`,
      guardrailReasons: ["low_star_review"],
    };
  }

  const tier = input.policy.tiers[input.domain];
  if (tier === "shadow") {
    return {
      verdict: "log_shadow",
      reason: `${input.domain} is in shadow mode`,
      guardrailReasons: [],
    };
  }

  if (tier === "approve") {
    return {
      verdict: "queue_approval",
      reason: `${input.domain} requires operator approval`,
      guardrailReasons: [],
    };
  }

  // Autopilot tier: enforce confidence, quiet hours, daily outreach cap, and spend-cap invariants before executing.
  const confidence = input.confidence ?? 1;
  if (confidence < input.policy.minConfidence) {
    return {
      verdict: "queue_approval",
      reason: `Confidence ${(confidence * 100).toFixed(0)}% is below autopilot threshold ${(input.policy.minConfidence * 100).toFixed(0)}%`,
      guardrailReasons: [],
    };
  }

  if (PROACTIVE_OUTREACH_DOMAINS.has(input.domain)) {
    if (
      typeof input.nowMs === "number" &&
      isWithinQuietHours(
        input.nowMs,
        input.policy.quietHoursStartHm,
        input.policy.quietHoursEndHm,
        input.timeZone,
      )
    ) {
      return {
        verdict: "queue_approval",
        reason: `Queued outside studio daytime hours (${input.policy.quietHoursEndHm}–${input.policy.quietHoursStartHm})`,
        guardrailReasons: [],
      };
    }
    const sentToday = Math.max(0, input.alreadySentProactiveToday ?? 0);
    if (sentToday >= input.policy.dailyProactiveOutreachCap) {
      return {
        verdict: "queue_approval",
        reason: `Daily proactive message cap reached (${sentToday}/${input.policy.dailyProactiveOutreachCap})`,
        guardrailReasons: [],
      };
    }
  }

  if (input.domain === "ad_budget_shift" && input.adSpendDelta) {
    const absPct = Math.abs(input.adSpendDelta.deltaPct);
    const absCents = Math.abs(input.adSpendDelta.deltaCents);
    const priorCents = Math.max(0, input.adSpendDelta.alreadyShiftedTodayCents ?? 0);

    if (absPct > input.policy.dailyAdShiftCapPct) {
      return {
        verdict: "queue_approval",
        reason: `Budget shift ${absPct.toFixed(0)}% exceeds daily cap ${input.policy.dailyAdShiftCapPct}%`,
        guardrailReasons: [],
      };
    }
    if (priorCents + absCents > input.policy.dailyAdShiftCapCents) {
      return {
        verdict: "queue_approval",
        reason: `Cumulative daily budget shift exceeds cap`,
        guardrailReasons: [],
      };
    }
  }

  return {
    verdict: "execute_now",
    reason: `Approved by ${input.domain} autopilot policy`,
    guardrailReasons: [],
  };
}
