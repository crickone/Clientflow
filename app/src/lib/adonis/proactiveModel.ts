import type { AutonomyDomain, AutonomyPolicy, AutonomyTier } from "./autonomyPolicy";

/** Domains tracked in the unified `adonis_actions` proactive ledger. */
export type ProactiveDomain =
  | "slot_fill_outreach"
  | "churn_recovery"
  | "lead_rescue"
  | "review_replies"
  | "ad_budget_shift"
  | "inbox_replies";

export const PROACTIVE_DOMAINS: readonly ProactiveDomain[] = [
  "slot_fill_outreach",
  "churn_recovery",
  "lead_rescue",
  "review_replies",
  "ad_budget_shift",
  "inbox_replies",
];

export type ProactiveActionStatus =
  | "pending"
  | "shadow"
  | "auto_executed"
  | "approved"
  | "edited_approved"
  | "dismissed"
  | "held"
  | "expired"
  | "failed";

export type ProactiveTargetType =
  | "client"
  | "lead"
  | "google_review"
  | "ad_set"
  | "message";

export type ProactiveActionPayload =
  | {
      kind: "client_message";
      clientId: number;
      text: string;
      channel: "whatsapp";
      serviceName?: string;
      slotDate?: string;
      slotTime?: string;
    }
  | {
      kind: "lead_message";
      leadId: number;
      text: string;
      channel: "whatsapp";
    }
  | {
      kind: "inbox_reply";
      ownerType: "lead" | "client";
      ownerId: number;
      messageId: number;
      text: string;
      channel: "whatsapp" | "messenger" | "instagram";
    }
  | {
      kind: "google_review_reply";
      reviewId: number;
      rating: number;
      reviewerName: string;
      text: string;
    }
  | {
      kind: "ad_budget_shift";
      campaignRowId: number;
      adSetIndex: number | null;
      adSetName: string;
      serviceName: string;
      currentDailyBudgetCents: number;
      proposedDailyBudgetCents: number;
      deltaCents: number;
      deltaPct: number;
    };

export interface ProactiveActionRecord {
  id: number;
  domain: ProactiveDomain;
  dedupeKey: string;
  status: ProactiveActionStatus;
  priority: number;
  confidence: number;
  targetType: ProactiveTargetType;
  targetId: string;
  targetLabel: string;
  title: string;
  rationale: string;
  previewText: string;
  editedText: string | null;
  payload: ProactiveActionPayload;
  expectedValueCents: number;
  verifiedValueCents: number | null;
  verifiedReason: string | null;
  verifiedAt: number | null;
  minutesSaved: number;
  autonomyTier: AutonomyTier;
  guardrailReasons: string[];
  outcomeError: string | null;
  decidedByUserId: number | null;
  createdAt: number;
  decidedAt: number | null;
  executedAt: number | null;
  expiresAt: number | null;
}

export interface EarnedTrustSummary {
  domain: ProactiveDomain;
  label: string;
  tier: AutonomyTier;
  approvedUnchanged: number;
  editedApproved: number;
  dismissed: number;
  totalDecided: number;
  unchangedRate: number;
  readyForAutopilot: boolean;
  promptDismissed: boolean;
}

export interface VerifiedProofItem {
  id: number;
  domain: ProactiveDomain;
  targetLabel: string;
  title: string;
  verifiedValueCents: number;
  verifiedReason: string;
  verifiedAt: number;
}

export interface ProactiveKpis30d {
  verifiedValueCents: number;
  pendingOpportunityCents: number;
  minutesSaved: number;
  actionsExecuted: number;
  actionsShadowLogged: number;
  verifiedCount: number;
  verifiedProofs: VerifiedProofItem[];
}

export const EARNED_TRUST_MIN_SAMPLE = 10;
export const EARNED_TRUST_MIN_RATE = 0.9;
export const EARNED_TRUST_WINDOW_MS = 60 * 86_400_000;
export const KPI_WINDOW_MS = 30 * 86_400_000;

export const PROACTIVE_DOMAIN_LABELS: Record<ProactiveDomain, string> = {
  slot_fill_outreach: "Open slot fill",
  churn_recovery: "Member win-back",
  lead_rescue: "Lead follow-up",
  review_replies: "Google reviews",
  ad_budget_shift: "Ad budget guard",
  inbox_replies: "Inbox replies",
};

export function proactiveDomainLabel(domain: ProactiveDomain): string {
  return PROACTIVE_DOMAIN_LABELS[domain] ?? domain;
}

export function isProactiveDomain(value: string): value is ProactiveDomain {
  return (PROACTIVE_DOMAINS as readonly string[]).includes(value);
}

/**
 * Only `pending` rows with no guardrail holds are eligible for 1-click
 * "Approve all safe". `held` rows (clinical flags, sensitive threads, 1-3 star
 * reviews) ALWAYS require individual human review.
 */
export function isSafeForBatchApprove(row: {
  status: string;
  guardrailReasons?: readonly string[];
}): boolean {
  if (row.status !== "pending") return false;
  if (row.guardrailReasons && row.guardrailReasons.length > 0) return false;
  return true;
}

export function isEditableTextAction(payload: ProactiveActionPayload): boolean {
  return payload.kind !== "ad_budget_shift";
}

export function parsePayloadJson(raw: string): ProactiveActionPayload | null {
  try {
    const parsed = JSON.parse(raw) as ProactiveActionPayload;
    if (!parsed || typeof parsed !== "object" || typeof parsed.kind !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseGuardrailReasons(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

export function formatGuardrailLabel(reason: string): string {
  switch (reason) {
    case "medical_diagnosis_or_cure_claim":
      return "Held: health or medical claim check";
    case "clinical_emergency_or_red_flag":
      return "Held: clinical red flag";
    case "contraindicated_medical_advice":
      return "Held: medical advice guardrail";
    case "sensitive_conversation":
      return "Held: sensitive conversation";
    case "low_star_review":
      return "Held: 1–3 star review requires personal reply";
    default:
      return "Held for human review";
  }
}

/**
 * Computes per-routine Earned Trust over the last 60 days of human decisions.
 * A routine currently in `approve` tier qualifies for a calm 1-click Autopilot
 * prompt once it has >= 10 decided actions and >= 90% unchanged approvals.
 */
export function computeEarnedTrust(
  rows: ReadonlyArray<{
    domain: string;
    status: string;
    decidedAt: number | null;
    createdAt: number;
  }>,
  policy: AutonomyPolicy,
  dismissedDomains: ReadonlySet<string>,
  nowMs = Date.now(),
): EarnedTrustSummary[] {
  const cutoff = nowMs - EARNED_TRUST_WINDOW_MS;
  const counts = new Map<
    ProactiveDomain,
    { approved: number; edited: number; dismissed: number }
  >();
  for (const d of PROACTIVE_DOMAINS) {
    counts.set(d, { approved: 0, edited: 0, dismissed: 0 });
  }

  for (const r of rows) {
    if (!isProactiveDomain(r.domain)) continue;
    const ts = r.decidedAt ?? r.createdAt;
    if (ts < cutoff) continue;
    const bucket = counts.get(r.domain)!;
    if (r.status === "approved") bucket.approved++;
    else if (r.status === "edited_approved") bucket.edited++;
    else if (r.status === "dismissed") bucket.dismissed++;
  }

  return PROACTIVE_DOMAINS.map((domain) => {
    const b = counts.get(domain)!;
    const totalDecided = b.approved + b.edited + b.dismissed;
    const unchangedRate = totalDecided > 0 ? b.approved / totalDecided : 0;
    const tier = policy.tiers[domain as AutonomyDomain];
    const promptDismissed = dismissedDomains.has(domain);
    const readyForAutopilot =
      tier === "approve" &&
      !promptDismissed &&
      totalDecided >= EARNED_TRUST_MIN_SAMPLE &&
      unchangedRate >= EARNED_TRUST_MIN_RATE;

    return {
      domain,
      label: proactiveDomainLabel(domain),
      tier,
      approvedUnchanged: b.approved,
      editedApproved: b.edited,
      dismissed: b.dismissed,
      totalDecided,
      unchangedRate,
      readyForAutopilot,
      promptDismissed,
    };
  });
}

/**
 * Computes strictly separated 30-day Verified Impact, Pending Opportunity, and
 * Hours Saved from `adonis_actions` rows. Never inflates pending items into
 * verified revenue.
 */
export function computeProactiveKpis30d(
  rows: ReadonlyArray<{
    id: number;
    domain: string;
    status: string;
    targetLabel: string;
    title: string;
    expectedValueCents: number;
    verifiedValueCents: number | null;
    verifiedReason: string | null;
    verifiedAt: number | null;
    minutesSaved: number;
    createdAt: number;
    executedAt: number | null;
  }>,
  nowMs = Date.now(),
): ProactiveKpis30d {
  const cutoff = nowMs - KPI_WINDOW_MS;
  let verifiedValueCents = 0;
  let pendingOpportunityCents = 0;
  let minutesSaved = 0;
  let actionsExecuted = 0;
  let actionsShadowLogged = 0;
  const verifiedProofs: VerifiedProofItem[] = [];

  for (const r of rows) {
    if (r.status === "pending" || r.status === "held") {
      pendingOpportunityCents += Math.max(0, r.expectedValueCents || 0);
      continue;
    }

    if (r.status === "shadow" && r.createdAt >= cutoff) {
      actionsShadowLogged++;
      continue;
    }

    const isExecuted =
      r.status === "approved" ||
      r.status === "edited_approved" ||
      r.status === "auto_executed";
    if (!isExecuted) continue;

    const execTs = r.executedAt ?? r.createdAt;
    if (execTs < cutoff) continue;

    actionsExecuted++;
    minutesSaved += Math.max(0, r.minutesSaved || 0);

    if (r.verifiedValueCents != null && r.verifiedValueCents > 0 && r.verifiedAt != null) {
      verifiedValueCents += r.verifiedValueCents;
      if (isProactiveDomain(r.domain)) {
        verifiedProofs.push({
          id: r.id,
          domain: r.domain,
          targetLabel: r.targetLabel,
          title: r.title,
          verifiedValueCents: r.verifiedValueCents,
          verifiedReason: r.verifiedReason || "Verified booking or spend saving",
          verifiedAt: r.verifiedAt,
        });
      }
    }
  }

  verifiedProofs.sort((a, b) => b.verifiedAt - a.verifiedAt);

  return {
    verifiedValueCents,
    pendingOpportunityCents,
    minutesSaved,
    actionsExecuted,
    actionsShadowLogged,
    verifiedCount: verifiedProofs.length,
    verifiedProofs: verifiedProofs.slice(0, 20),
  };
}

export function formatEurWhole(cents: number): string {
  const euros = Math.round((cents || 0) / 100);
  return `€${euros.toLocaleString("en-IE")}`;
}

export function formatHoursSaved(minutes: number): string {
  if (minutes <= 0) return "0h";
  if (minutes < 60) return `${minutes}m`;
  const hrs = minutes / 60;
  return `${hrs >= 10 ? Math.round(hrs) : hrs.toFixed(1)}h`;
}

export interface ProactivePushAlert {
  title: string;
  body: string;
  href: string;
  focusId: number;
}

/**
 * Bundles newly created urgent proactive items into at most ONE calm admin
 * push notification deep-linking straight to `/adonis?tab=queue&focus=<id>`.
 * Returns null when nothing urgent needs human attention (zero spam).
 */
export function buildProactivePushAlert(
  created: ReadonlyArray<{
    id: number;
    status: string;
    priority: number;
    title: string;
    expectedValueCents: number;
  }>,
): ProactivePushAlert | null {
  const held = created
    .filter((a) => a.status === "held")
    .sort((a, b) => b.priority - a.priority);
  const urgentPending = created
    .filter((a) => a.status === "pending" && a.priority >= 80)
    .sort((a, b) => b.priority - a.priority);

  if (held.length === 0 && urgentPending.length === 0) return null;

  if (held.length > 0) {
    const top = held[0]!;
    const body =
      held.length === 1 && urgentPending.length === 0
        ? top.title
        : `${held.length} held for personal review${
            urgentPending.length > 0 ? ` + ${urgentPending.length} ready to approve` : ""
          }`;
    return {
      title: "Adonis needs your review",
      body,
      href: `/adonis?tab=queue&focus=${top.id}`,
      focusId: top.id,
    };
  }

  const top = urgentPending[0]!;
  const totalEst = urgentPending.reduce((sum, a) => sum + Math.max(0, a.expectedValueCents || 0), 0);
  if (urgentPending.length === 1) {
    return {
      title: "Adonis proposal ready",
      body: `${top.title}${totalEst > 0 ? ` (Est. ${formatEurWhole(totalEst)})` : ""}`,
      href: `/adonis?tab=queue&focus=${top.id}`,
      focusId: top.id,
    };
  }

  return {
    title: `Adonis: ${urgentPending.length} proposals ready`,
    body: `${top.title}${totalEst > 0 ? ` · Est. ${formatEurWhole(totalEst)} total` : ""}`,
    href: `/adonis?tab=queue&focus=${top.id}`,
    focusId: top.id,
  };
}
