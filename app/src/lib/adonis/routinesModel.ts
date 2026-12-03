/**
 * Presentation & metadata model for Adonis Routines — the human-readable
 * Trigger -> Guardrail -> Action rules backed by `AutonomyPolicy`.
 */

import type { AutonomyDomain, AutonomyPolicy, AutonomyTier } from "./autonomyPolicy";

export interface RoutineDefinition {
  domain: AutonomyDomain;
  title: string;
  trigger: string;
  guardrail: string;
  action: string;
  scheduleSummary?: (policy: AutonomyPolicy) => string;
}

export const ROUTINE_DEFINITIONS: readonly RoutineDefinition[] = [
  {
    domain: "morning_brief",
    title: "Morning operations brief",
    trigger: "Daily local schedule",
    guardrail: "Owner WhatsApp number only",
    action: "Sends booked sessions, open slots, and waiting inbox count",
    scheduleSummary: (p) =>
      p.morningBriefPhone
        ? `Daily at ${p.morningBriefTimeHm} to ${p.morningBriefPhone}`
        : `Daily at ${p.morningBriefTimeHm} (add WhatsApp number below)`,
  },
  {
    domain: "inbox_replies",
    title: "Unified inbox triage & replies",
    trigger: "Inbound WhatsApp, email, DM or Google review",
    guardrail: "Clinical red flags and sensitive threads always hold",
    action: "Drafts or sends answers using live services, hours, and Studio Memory",
  },
  {
    domain: "slot_fill_outreach",
    title: "Open slot & waitlist fill",
    trigger: "Same-day cancellation or empty slot within 48h",
    guardrail: "Daytime hours only, 7-day client cooldown, daily outreach cap",
    action: "Invites matching members and unused-credit holders via WhatsApp",
    scheduleSummary: (p) =>
      `Daytime ${p.quietHoursEndHm}–${p.quietHoursStartHm} · max ${p.dailyProactiveOutreachCap}/day`,
  },
  {
    domain: "churn_recovery",
    title: "At-risk member & no-show win-back",
    trigger: "Regular client slowing down or marked no-show in last 48h",
    guardrail: "7-day client cooldown, clinical red flags always hold",
    action: "Sends a warm personal check-in in your studio's learned voice",
  },
  {
    domain: "lead_rescue",
    title: "Quiet hot-lead follow-up",
    trigger: "Open enquiry with no reply or quiet for 24–72 hours",
    guardrail: "Excludes opted-out, won, or already-contacted leads",
    action: "Sends one clear next-step nudge before they book elsewhere",
  },
  {
    domain: "review_replies",
    title: "Google review replies",
    trigger: "New unanswered review on your connected Google listing",
    guardrail: "1–3 star reviews always hold for human eyes",
    action: "Writes a grounded thank-you reply using your studio voice",
  },
  {
    domain: "ad_budget_shift",
    title: "Paid ad budget guard",
    trigger: "Daily room capacity, CPA, and ROAS check",
    guardrail: "Hard-capped by daily % and EUR ceiling",
    action: "Trims overspending or sold-out ads and scales converters into open rooms",
    scheduleSummary: (p) =>
      `Capped at ${p.dailyAdShiftCapPct}% / EUR ${(p.dailyAdShiftCapCents / 100).toFixed(0)} per day`,
  },
  {
    domain: "voice_booking",
    title: "Voice & phone booking handler",
    trigger: "Inbound call on connected voice line",
    guardrail: "Verified against live diary availability and opening hours",
    action: "Books or reschedules sessions without leaving voicemail gaps",
  },
];

export const TIER_OPTIONS: ReadonlyArray<{
  tier: AutonomyTier;
  label: string;
  shortDesc: string;
}> = [
  {
    tier: "shadow",
    label: "Shadow",
    shortDesc: "Log what Adonis would do; never queue or send",
  },
  {
    tier: "approve",
    label: "Approve",
    shortDesc: "Draft into the Approval Gate for human sign-off",
  },
  {
    tier: "autopilot",
    label: "Autopilot",
    shortDesc: "Execute automatically when confidence & guardrails pass",
  },
];

export interface RoutineTierCounts {
  autopilot: number;
  approve: number;
  shadow: number;
}

export function countRoutineTiers(policy: AutonomyPolicy): RoutineTierCounts {
  const counts: RoutineTierCounts = { autopilot: 0, approve: 0, shadow: 0 };
  for (const def of ROUTINE_DEFINITIONS) {
    counts[policy.tiers[def.domain]] += 1;
  }
  return counts;
}
