/**
 * Single client-safe source of truth for all AI models across AdonisAgent:
 * ids, UI labels, picker eligibility, pricing (cents per 1M tokens),
 * adaptive-thinking support, and retired-model labels.
 *
 * ZERO imports, ZERO `server-only`, ZERO secrets — safe in `"use client"`
 * components, server routes, and plain unit tests alike. Adding or retiring
 * a model is a single edit here.
 */

export interface ModelChoice {
  id: string;
  label: string;
  provider: "anthropic" | "openrouter";
  needsOpenRouter?: boolean;
  note?: string;
}

export interface ModelPricing {
  inCents: number;
  outCents: number;
  cacheReadMult?: number;
}

export interface ModelSpec extends ModelPricing {
  id: string;
  label: string;
  provider: "anthropic" | "openrouter" | "other";
  inAgentPicker?: boolean;
  inCampaignPicker?: boolean;
  needsOpenRouter?: boolean;
  note?: string;
  adaptiveThinking?: boolean;
  progressUpdates?: boolean;
  maxOutputTokens?: number;
  retired?: boolean;
}

export const MODELS = {
  haiku: "claude-haiku-4-5",
  sonnet: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
} as const;

export type ModelTier = keyof typeof MODELS;
export const DEFAULT_AGENT_MODEL: ModelTier = "sonnet";
export const CONTENT_MODEL: string = MODELS.sonnet;
export const BUDGET_OPEN_MODEL = "openrouter:deepseek/deepseek-v4.1-flash";

/**
 * Canonical registry of every active, helper, and superseded model id.
 * Fable is deliberately excluded on cost ($10/$50 per MTok).
 */
export const MODEL_REGISTRY: readonly ModelSpec[] = [
  // ── Active Anthropic models ──
  {
    id: MODELS.haiku,
    label: "Haiku 4.5",
    provider: "anthropic",
    inAgentPicker: false,
    inCampaignPicker: true,
    note: "Fastest — lowest cost",
    maxOutputTokens: 32000,
    inCents: 100,
    outCents: 500,
  },
  {
    id: MODELS.sonnet,
    label: "Sonnet 5.5",
    provider: "anthropic",
    inAgentPicker: true,
    inCampaignPicker: true,
    adaptiveThinking: true,
    progressUpdates: true,
    maxOutputTokens: 64000,
    note: "Balanced default — best all-round tool use.",
    inCents: 200,
    outCents: 1000,
  },
  {
    id: MODELS.opus,
    label: "Opus 5.5",
    provider: "anthropic",
    inAgentPicker: true,
    inCampaignPicker: true,
    adaptiveThinking: true,
    progressUpdates: true,
    maxOutputTokens: 64000,
    note: "Most capable — for the hardest tasks.",
    inCents: 400,
    outCents: 2000,
    cacheReadMult: 0.05,
  },

  // ── Active OpenRouter models ──
  {
    id: BUDGET_OPEN_MODEL,
    label: "DeepSeek V4.1 Flash",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 32000,
    note: "Open model — lowest cost; tool use is good but benchmark before relying on it.",
    inCents: 3,
    outCents: 50,
  },
  {
    id: "openrouter:moonshotai/kimi-k2.6",
    label: "Kimi K2.6",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 32000,
    note: "Open model — excellent agentic tool use, great value.",
    inCents: 44,
    outCents: 183,
  },
  {
    id: "openrouter:qwen/qwen3.8-flash",
    label: "Qwen 3.8 Flash",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 32000,
    note: "Open model — very low cost, 1M-token context, solid tool use.",
    inCents: 15,
    outCents: 47,
  },
  {
    id: "openrouter:z-ai/glm-5.3",
    label: "GLM 5.3",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 32000,
    note: "Open model — 1M-token context, low cost, strong agentic tool use.",
    inCents: 24,
    outCents: 339,
  },
  {
    id: "openrouter:openai/gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 32000,
    note: "OpenAI flagship — top-tier reasoning, premium price.",
    inCents: 200,
    outCents: 1000,
  },
  {
    id: "openrouter:google/gemini-4-neon",
    label: "Gemini 4 Neon",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 64000,
    note: "Google frontier — 1M-token context, fast agentic tool use, implicit caching.",
    inCents: 300,
    outCents: 1500,
    cacheReadMult: 0.05,
  },
  {
    id: "openrouter:google/gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro",
    provider: "openrouter",
    inAgentPicker: true,
    inCampaignPicker: true,
    needsOpenRouter: true,
    maxOutputTokens: 64000,
    note: "Google Pro — huge 1M-token context, mid-premium price.",
    inCents: 200,
    outCents: 1200,
  },

  // ── Utility / Superseded models (priced + labelled for historical metering & un-migrated rows) ──
  {
    id: "typesafe-ai/jev",
    label: "Jev",
    provider: "other",
    inCents: 4.2,
    outCents: 0,
  },
  {
    id: "claude-haiku-4-5-20251001",
    label: "Haiku 4.5",
    provider: "anthropic",
    retired: true,
    inCents: 100,
    outCents: 500,
  },
  {
    id: "claude-sonnet-5",
    label: "Sonnet 5",
    provider: "anthropic",
    retired: true,
    inCents: 200,
    outCents: 1000,
  },
  {
    id: "claude-opus-5",
    label: "Opus 5",
    provider: "anthropic",
    retired: true,
    inCents: 500,
    outCents: 2500,
  },
  {
    id: "claude-opus-4-8",
    label: "Opus 4.8",
    provider: "anthropic",
    retired: true,
    inCents: 500,
    outCents: 2500,
  },
  {
    id: "openrouter:deepseek/deepseek-v4-flash-0731",
    label: "DeepSeek V4 Flash",
    provider: "openrouter",
    retired: true,
    inCents: 14,
    outCents: 28,
  },
  {
    id: "openrouter:moonshotai/kimi-k2-0905",
    label: "Kimi K2",
    provider: "openrouter",
    retired: true,
    inCents: 60,
    outCents: 250,
  },
  {
    id: "openrouter:qwen/qwen3-235b-a22b-2507",
    label: "Qwen3 235B",
    provider: "openrouter",
    retired: true,
    inCents: 9,
    outCents: 55,
  },
  {
    id: "openrouter:z-ai/glm-5.2",
    label: "GLM 5.2",
    provider: "openrouter",
    retired: true,
    inCents: 31,
    outCents: 97,
  },
  {
    id: "openrouter:openai/gpt-5",
    label: "GPT-5",
    provider: "openrouter",
    retired: true,
    inCents: 125,
    outCents: 1000,
  },
];

const REGISTRY_BY_ID = new Map<string, ModelSpec>(MODEL_REGISTRY.map((m) => [m.id, m]));

/** Curated user-visible picker choices for per-agent model selection. */
export const MODEL_CATALOG: ModelChoice[] = MODEL_REGISTRY
  .filter((m): m is ModelSpec & { provider: "anthropic" | "openrouter" } => Boolean(m.inAgentPicker))
  .map((m) => ({
    id: m.id,
    label: m.label,
    provider: m.provider,
    ...(m.needsOpenRouter ? { needsOpenRouter: true } : {}),
    ...(m.note ? { note: m.note } : {}),
  }));

/** Campaign kit build model choices (Haiku + full agent catalog). */
export const CAMPAIGN_MODEL_SPECS: Array<{ id: string; label: string; hint: string }> = MODEL_REGISTRY
  .filter((m) => Boolean(m.inCampaignPicker))
  .map((m) => ({ id: m.id, label: m.label, hint: m.note ?? "" }));

/** Pricing lookup keyed by model id (cents per 1,000,000 tokens). */
export const PRICING: Record<string, ModelPricing> = Object.fromEntries(
  MODEL_REGISTRY.map((m) => [
    m.id,
    {
      inCents: m.inCents,
      outCents: m.outCents,
      ...(m.cacheReadMult !== undefined ? { cacheReadMult: m.cacheReadMult } : {}),
    },
  ]),
);

export function modelLabel(id: string): string {
  return REGISTRY_BY_ID.get(id)?.label ?? id;
}

export function isCatalogModel(id: string): boolean {
  return Boolean(REGISTRY_BY_ID.get(id)?.inAgentPicker);
}

/** Adaptive thinking is supported only on native Claude Sonnet 5.5 and Opus 5.5. */
export function supportsAdaptiveThinking(model: string): boolean {
  const spec = REGISTRY_BY_ID.get(model);
  if (spec) return Boolean(spec.adaptiveThinking);
  return /^claude-(sonnet|opus)-5-5/.test(model);
}

/** Progress-updates beta display is supported only on native Claude Sonnet 5.5 and Opus 5.5. */
export function supportsProgressUpdates(model: string): boolean {
  return Boolean(REGISTRY_BY_ID.get(model)?.progressUpdates);
}

/** Clamp a requested output token budget to the model's safe maximum so older models never 400. */
export function clampMaxOutputTokens(model: string, requested: number): number {
  const cap = REGISTRY_BY_ID.get(model)?.maxOutputTokens ?? 16000;
  return Math.max(1, Math.min(Math.round(requested), cap));
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreateTokens?: number;
  /** Exact provider-billed cost in USD cents when reported (e.g. OpenRouter `usage.cost * 100`). */
  exactCostCents?: number;
}

/** Estimated spend in cents. Uses exact provider cost when reported; else token table. */
export function estCostCents(model: string, u: Usage): number {
  if (typeof u.exactCostCents === "number" && Number.isFinite(u.exactCostCents) && u.exactCostCents >= 0) {
    return u.exactCostCents;
  }
  const p = PRICING[model] ?? PRICING[MODELS.sonnet];
  const cacheReadMult = p.cacheReadMult ?? 0.1;
  const perM = (tokens: number, centsPerM: number) => (tokens / 1_000_000) * centsPerM;
  return (
    perM(u.inputTokens, p.inCents) +
    perM(u.outputTokens, p.outCents) +
    perM(u.cacheReadTokens ?? 0, p.inCents * cacheReadMult) +
    perM(u.cacheCreateTokens ?? 0, p.inCents * 1.25)
  );
}
