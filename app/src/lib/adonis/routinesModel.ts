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
    trigger: "Same-day cancellation or empty slot within 24h",
    guardrail: "Opted-in active members only; never double-texts",
    action: "Offers open slots to matching members with a direct booking link",
  },
  {
    domain: "ad_budget_shift",
    title: "Paid ad budget guard",
    trigger: "Daily campaign ROAS and fatigue check",
    guardrail: "Hard-capped by daily % and EUR ceiling",
    action: "Shifts budget from fatigued creatives toward verified converters",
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
