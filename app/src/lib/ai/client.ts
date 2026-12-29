import "server-only";
import Anthropic from "@anthropic-ai/sdk";

import { BUDGET_OPEN_MODEL, MODELS } from "./modelRegistry";

export {
  BUDGET_OPEN_MODEL,
  CONTENT_MODEL,
  DEFAULT_AGENT_MODEL,
  DEFAULT_THINKING_EFFORT,
  MODELS,
  PRICING,
  estCostCents,
  clampMaxOutputTokens,
  effortLabel,
  isThinkingEffort,
  normalizeThinkingEffort,
  supportsAdaptiveThinking,
  supportsProgressUpdates,
  supportsThinkingEffort,
  type ModelTier,
  type ThinkingEffort,
  type Usage,
} from "./modelRegistry";

/** True when OpenRouter is configured in this runtime. */
export function hasOpenRouterKey(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

/**
 * Resolve the lowest-cost model for background jobs: uses `BUDGET_OPEN_MODEL`
 * whenever `OPENROUTER_API_KEY` is configured (production), falling back to
 * `fallback` in local dev/CI where only `ANTHROPIC_API_KEY` is present.
 */
export function resolveBudgetModel(fallback: string = MODELS.haiku): string {
  return hasOpenRouterKey() ? BUDGET_OPEN_MODEL : fallback;
}

let _client: Anthropic | null = null;
export function getAnthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  // 10-minute timeout so massive streamed tool outputs (e.g. multi-week programs)
  // never drop mid-stream under heavy reasoning.
  if (!_client) _client = new Anthropic({ timeout: 10 * 60 * 1000 });
  return _client;
}
