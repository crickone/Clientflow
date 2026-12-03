import "server-only";

import { listActionsForTrustAndKpis } from "./proactiveStore";
import {
  buildOutcomeMemory,
  EMPTY_OUTCOME_MEMORY,
  formatOutcomeMemoryPromptSection,
  type OutcomeMemorySummary,
} from "./outcomeMemoryModel";

/** Read the 60-day verified Outcome Memory summary for a tenant. */
export function getOutcomeMemoryForTenant(
  tenantId: number,
  nowMs = Date.now(),
): OutcomeMemorySummary {
  try {
    const rows = listActionsForTrustAndKpis(tenantId, nowMs);
    return buildOutcomeMemory(rows, nowMs);
  } catch (err) {
    console.error(`[adonis/outcomeMemory] failed for tenant ${tenantId}:`, err);
    return EMPTY_OUTCOME_MEMORY;
  }
}

/** Prompt section injected into `composeAgentSystem` strictly before `SAFETY_RAILS`. */
export function getOutcomeMemoryPromptSectionForTenant(
  tenantId: number,
  nowMs = Date.now(),
): string {
  return formatOutcomeMemoryPromptSection(getOutcomeMemoryForTenant(tenantId, nowMs));
}
