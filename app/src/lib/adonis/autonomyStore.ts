import "server-only";

import { readKey, readKeyForTenant, setKey } from "@/lib/settings";
import {
  normalizeAutonomyPolicy,
  type AutonomyPolicy,
} from "./autonomyPolicy";

const AUTONOMY_SETTINGS_KEY = "adonis_autonomy_policy";
const BRIEF_LAST_SENT_KEY = "adonis_morning_brief_last_sent";

export function getAutonomyPolicy(): AutonomyPolicy {
  return normalizeAutonomyPolicy(readKey<Partial<AutonomyPolicy> | null>(AUTONOMY_SETTINGS_KEY, null));
}

export function getAutonomyPolicyForTenant(tenantId: number): AutonomyPolicy {
  return normalizeAutonomyPolicy(
    readKeyForTenant<Partial<AutonomyPolicy> | null>(tenantId, AUTONOMY_SETTINGS_KEY, null),
  );
}

export function saveAutonomyPolicy(policy: Partial<AutonomyPolicy>): AutonomyPolicy {
  const normalized = normalizeAutonomyPolicy(policy);
  setKey(AUTONOMY_SETTINGS_KEY, normalized);
  return normalized;
}

export function getMorningBriefLastSentDate(): string | null {
  const raw = readKey<string | null>(BRIEF_LAST_SENT_KEY, null);
  return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

export function markMorningBriefSent(dateIso: string): void {
  setKey(BRIEF_LAST_SENT_KEY, dateIso);
}
