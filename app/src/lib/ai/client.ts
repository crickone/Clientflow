import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/**
 * Gym-facing model tiers.
 *
 * FABLE IS DELIBERATELY EXCLUDED (cost): at $10/$50 per million tokens it is
 * five times Sonnet, and nothing a gym asks for needs it. Still true as of
 * Fable 5.1 — revisit only if a tenant has a job Opus genuinely cannot do.
 *
 * 2026-10-01: Sonnet 5.5 and Opus 5.5 succeed Sonnet 5 and Opus 5. Sonnet
 * 5.5 is the same price ($2/$10); Opus 5.5 is CHEAPER than Opus 5 ($4/$20
 * against $5/$25). Haiku 4.5 is still the current Haiku -- its id moves from
 * the dated snapshot to the alias, which names the same model.
 *
 * Both 5.5 models reject two request shapes their predecessors accepted, and
 * this app sent each of them once: a forced `tool_choice` (inbox triage --
 * see triageMessage.ts) and a sampling parameter (the slide rewrite). Neither
 * may come back. Opus 5.5 also defaults to effort `medium` where Opus 5 ran
 * at `high`; every Opus call site sets effort explicitly for that reason.
 */
export const MODELS = {
  haiku: "claude-haiku-4-5",
  sonnet: "claude-sonnet-5-5",
  opus: "claude-opus-5-5",
} as const;
export type ModelTier = keyof typeof MODELS;
export const DEFAULT_AGENT_MODEL: ModelTier = "sonnet";

/**
 * The model Content Studio's one-shot generators run on — blog posts,
 * carousels, slide/caption refresh, campaign email bodies. Sonnet rather than
 * Opus: these fire on every Generate/Refresh and are the platform's biggest
 * AI-spend line, and Sonnet handles the copywriting well at a fraction of
 * Opus's per-token cost. Kept as ONE constant so the "content model" is a
 * single edit here (or, later, a per-tenant setting) rather than a value
 * duplicated across the generators.
 */
export const CONTENT_MODEL: string = MODELS.sonnet;

/**
 * Low-cost OpenRouter default for high-frequency background & structured jobs
 * (inbox triage, follow-up & review drafts, daily priorities brief, campaign
 * radar, post ideas, research summaries, workout spreadsheet import).
 * Benchmarked live on app/src/lib/adonisMap/evals: DeepSeek V4.1 Flash
 * ($0.03/$0.50 per 1M) beat both Qwen 3.8 Flash and Kimi K2.6 on score,
 * latency, and cost (~95-98% cheaper than Sonnet/Opus).
 */
export const BUDGET_OPEN_MODEL = "openrouter:deepseek/deepseek-v4.1-flash";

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

/** Adaptive thinking is supported only on native Claude Sonnet 5.5 and Opus 5.5 (not Haiku 4.5 or OpenRouter). */
export function supportsAdaptiveThinking(model: string): boolean {
  return /^claude-(sonnet|opus)-5-5/.test(model);
}

/**
 * List price in CENTS per 1,000,000 tokens.
 *
 * Checked against the published table on 2026-09-19. Sonnet 5 was priced
 * here at $3/$15 — the Sonnet 4.x rate. It is $2/$10, and has been since
 * Sonnet 5 shipped, so every tenant's metered spend on the platform's
 * busiest model (CONTENT_MODEL, below) was running 50% high and their
 * monthly cap tripping a third early. Recorded usage is not restated; this
 * only corrects what is metered from here on.
 *
 * Superseded ids are kept: a tenant's `agents.model` may still name one
 * until the migration reaches their database, and an unpriced id would fall
 * through to the default rate rather than fail loudly.
 *
 * Cache reads are priced at 0.1x input in estCostCents below. Sonnet 5.5 and
 * Opus 5.5 actually read cache at $0.20 per MTok -- 0.1x for Sonnet, 0.05x
 * for Opus -- so Opus 5.5 cache reads are slightly OVER-metered. Over is the
 * safe side of a spend cap; left as is rather than adding a per-model cache
 * rate this table has never carried.
 */
export const PRICING: Record<string, { inCents: number; outCents: number; cacheReadMult?: number }> = {
  [MODELS.haiku]: { inCents: 100, outCents: 500 },
  [MODELS.sonnet]: { inCents: 200, outCents: 1000 },
  [MODELS.opus]: { inCents: 400, outCents: 2000, cacheReadMult: 0.05 },
  // Superseded, still answered by the API; priced so an un-migrated agent
  // meters correctly rather than silently at the fallback rate.
  "claude-haiku-4-5-20251001": { inCents: 100, outCents: 500 },
  // Jev (TypeSafe AI) via Vercel's AI Gateway: $0.042 per million input tokens, output free.
  "typesafe-ai/jev": { inCents: 4.2, outCents: 0 },
  "claude-sonnet-5": { inCents: 200, outCents: 1000 },
  "claude-opus-5": { inCents: 500, outCents: 2500 },
  "claude-opus-4-8": { inCents: 500, outCents: 2500 },

  // ---- OpenRouter models in the picker (2026-10-01) ----------------------
  // OpenRouter's LISTED price per model (openrouter.ai/api/v1/models),
  // rounded up to whole cents per M tokens, sourced live on 2026-10-01. The
  // per-endpoint prices behind a listing vary widely for some of these --
  // GLM 5.3 runs from $0.12 to $1.40 input across its 39 providers -- and
  // OpenRouter's default routing weights toward the cheaper ones, so the
  // listed price is the better estimate of what a run actually costs. Each
  // id must match MODEL_CATALOG exactly, or estCostCents silently prices the
  // model at the Sonnet fallback rate.
  "openrouter:deepseek/deepseek-v4.1-flash": { inCents: 3, outCents: 50 },
  "openrouter:moonshotai/kimi-k2.6": { inCents: 44, outCents: 183 },
  "openrouter:qwen/qwen3.8-flash": { inCents: 15, outCents: 47 },
  "openrouter:z-ai/glm-5.3": { inCents: 24, outCents: 339 },
  "openrouter:openai/gpt-6.1-sol": { inCents: 200, outCents: 1000 },
  // Google Gemini 4 Neon (November 2026): $3.00 in / $15.00 out per 1M tokens
  // (implicit cache reads $0.15/M = 0.05x, conservatively metered at 0.1x by
  // estCostCents like Opus 5.5). Sourced live from openrouter.ai/api/v1/models
  // and Google Gemini Developer API pricing docs on 2026-12-11.
  "openrouter:google/gemini-4-neon": { inCents: 300, outCents: 1500, cacheReadMult: 0.05 },
  // Unchanged on 2026-10-01: no newer Gemini Pro is served.
  // OpenRouter Gemini 3.1 Pro Preview (Google's current flagship "Pro" tier
  // — see the matching catalog comment for why it's still "-preview" naming
  // and why this is the current best pick). $2.00 in / $12.00 out per 1M
  // tokens is OpenRouter's BASE-tier list price (prompts <200K tokens),
  // sourced live from openrouter.ai/api/v1/models on 2026-08-09; OpenRouter
  // roughly doubles both rates above 200K prompt tokens ($4.00/$18.00),
  // which this flat per-model rate can't represent — a known
  // under-estimate for very-long-context Gemini runs against the
  // €25/tenant cap, same class of simplification the rest of this table
  // already makes (no per-tier or cache-write-tier pricing anywhere else
  // either).
  "openrouter:google/gemini-3.1-pro-preview": { inCents: 200, outCents: 1200 },

  // ---- Superseded OpenRouter ids -----------------------------------------
  // Replaced in the picker on 2026-10-01 and moved by tenant migration 0009.
  // Kept priced so an agent still naming one meters at its own rate until
  // the migration reaches that database. The notes below are as written
  // when each was added.
  //
  // OpenRouter DeepSeek V4 Flash (dated snapshot "0731" — matches the catalog
  // id in @/lib/ai/modelCatalog's MODEL_CATALOG; pinned rather than the
  // "-latest" alias so this price can't silently drift if OpenRouter
  // repoints "latest" at a different snapshot). $0.14 in / $0.28 out per 1M
  // tokens is OpenRouter's MODAL price for this model: of the ~24 backend
  // providers OpenRouter fronts for it, 11 — including DeepSeek's own
  // official OpenRouter endpoint — price it at exactly this rate (a few
  // undercut it, e.g. DigitalOcean ~$0.08/$0.25; a few run pricier, e.g.
  // Wafer ~$0.28/$0.56). Sourced live from
  // openrouter.ai/api/v1/models/deepseek/deepseek-v4-flash-0731/endpoints.
  // Without this entry estCostCents would silently price every DeepSeek run
  // at the Sonnet fallback rate above (~21x too high on input, ~54x too high
  // on output), undermining the €25/tenant cap.
  "openrouter:deepseek/deepseek-v4-flash-0731": { inCents: 14, outCents: 28 },
  // OpenRouter Kimi K2 (dated refresh "0905" — matches the catalog id in
  // @/lib/ai/modelCatalog's MODEL_CATALOG). $0.60 in / $2.50 out per 1M
  // tokens is OpenRouter's listed price for moonshotai/kimi-k2-0905, sourced
  // live from openrouter.ai/api/v1/models on 2026-08-09. Without this entry
  // estCostCents would silently price every Kimi K2 run at the Sonnet
  // fallback rate above (5x too high on input, 6x too high on output),
  // undermining the €25/tenant cap.
  "openrouter:moonshotai/kimi-k2-0905": { inCents: 60, outCents: 250 },
  // OpenRouter Qwen3 235B A22B Instruct ("-2507" dated refresh — matches the
  // catalog id). $0.09 in / $0.55 out per 1M tokens, sourced live from
  // openrouter.ai/api/v1/models on 2026-08-09 — the cheapest model in the
  // whole catalog. Without this entry it would silently fall back to the
  // Sonnet rate above (~33x too high on input, ~27x too high on output).
  "openrouter:qwen/qwen3-235b-a22b-2507": { inCents: 9, outCents: 55 },
  // OpenRouter GLM 5.2 (Z.ai, bare "glm-5.2" — matches the catalog id; NOT the
  // ":batch" async variant). $0.308 in / $0.968 out per 1M tokens, sourced live
  // from openrouter.ai/z-ai on 2026-08-16 (rounded up to whole cents → 31/97).
  // Without this entry estCostCents would silently price every GLM run at the
  // Sonnet fallback rate above (~10x too high on input, ~15x too high on
  // output), undermining the €25/tenant cap.
  "openrouter:z-ai/glm-5.2": { inCents: 31, outCents: 97 },
  // OpenRouter GPT-5 (OpenAI's flagship, bare "gpt-5" id — see the matching
  // catalog comment for why this id and not -mini/-nano/-pro/-codex or the
  // newer 5.1/5.2/... line). $1.25 in / $10.00 out per 1M tokens, sourced
  // live from openrouter.ai/api/v1/models on 2026-08-09. Without this entry
  // it would silently fall back to the Sonnet rate above, under-pricing
  // every GPT-5 run against the €25/tenant cap.
  "openrouter:openai/gpt-5": { inCents: 125, outCents: 1000 },
};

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

let _client: Anthropic | null = null;
export function getAnthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
  if (!_client) _client = new Anthropic();
  return _client;
}
