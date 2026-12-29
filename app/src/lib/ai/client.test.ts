/**
 * Unit tests for the shared Claude client + model tiers: the pinned model IDs
 * (incl. the "never Fable" cost guard) and the cents-per-1M cost estimator.
 * Pure, no I/O — never touches ANTHROPIC_API_KEY or the network.
 *
 * Extended for multi-provider Task 4 (MP4): pins the real OpenRouter rates
 * for the four new catalog models (Kimi K2, Qwen3, GPT-5, Gemini), and adds
 * a coverage guard proving every MODEL_CATALOG id has a dedicated PRICING
 * entry — see that block below for why this matters.
 * Run: npx tsx src/lib/ai/client.test.ts
 */
import assert from "node:assert/strict";

import { MODELS, PRICING, estCostCents, supportsAdaptiveThinking } from "./client";
import { MODEL_CATALOG } from "./modelCatalog";

let passed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  assert.deepEqual(
    actual,
    expected,
    `${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
  passed++;
  console.log("  ✓", name);
}
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

// Model IDs must be pinned exactly, and Fable must never appear anywhere in
// MODELS — it's deliberately excluded for cost reasons (see client.ts).
check("MODELS.sonnet is claude-sonnet-5-6", MODELS.sonnet, "claude-sonnet-5-6");
check("MODELS.opus is claude-opus-5-6", MODELS.opus, "claude-opus-5-6");
check("MODELS.haiku is claude-haiku-5-5", MODELS.haiku, "claude-haiku-5-5");
ok(
  "MODELS never mentions fable",
  !/fable/i.test(JSON.stringify(MODELS)),
);

// estCostCents — list pricing, cents per 1M tokens.
//
// Sonnet 5 is $2/1M in, $10/1M out -> 200c / 1000c. It was pinned here at
// the Sonnet 4.x rate of $3/$15 long after Sonnet 5 shipped, which metered
// every tenant 50% high on the platform's busiest model and tripped their
// monthly cap a third early. Figures verified against the published pricing
// table, not inferred from the previous generation.
check(
  "1M input + 1M output tokens on sonnet costs 1200c",
  estCostCents(MODELS.sonnet, { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  1200,
);
// cache read is 0.05x input price on Sonnet 5.6 ($0.10 / MTok)
check(
  "1M cache-read tokens on sonnet 5.6 costs 10c (0.05x input price)",
  estCostCents(MODELS.sonnet, {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 1_000_000,
  }),
  10,
);
// Haiku 5.5 is $0.10/$0.50 per MTok (10x cheaper than Haiku 4.5!)
check(
  "1M input + 1M output tokens on haiku 5.5 costs 60c",
  estCostCents(MODELS.haiku, { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  60,
);
// Opus 5.5 is $4/$20 -- CHEAPER than the Opus 5 it replaced ($5/$25). Pinned
// so a copy-paste of the old rate can't quietly over-meter every Opus call.
check(
  "1M input + 1M output tokens on opus costs 2400c",
  estCostCents(MODELS.opus, { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  2400,
);
// The superseded id stays priced: a tenant's agents.model may still name it
// until the migration reaches their database, and an unpriced id would fall
// through to the default rate instead of failing loudly.
check(
  "the retired Opus 4.8 id is still priced correctly",
  estCostCents("claude-opus-4-8", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  3000,
);
check(
  "the retired Opus 5 id is still priced at its own rate, not the new one",
  estCostCents("claude-opus-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  3000,
);
check(
  "the retired Sonnet 5 id is still priced",
  estCostCents("claude-sonnet-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  1200,
);
check(
  "the retired Sonnet 5.5 id is still priced",
  estCostCents("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  1200,
);
check(
  "the retired Opus 5.5 id is still priced",
  estCostCents("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  2400,
);
check(
  "the retired Haiku 4.5 alias is still priced",
  estCostCents("claude-haiku-4-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  600,
);
check(
  "the dated Haiku 4.5 snapshot is still priced",
  estCostCents("claude-haiku-4-5-20251001", { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
  600,
);
// Every tier must be cheaper than the one above it, or the picker's "most
// capable / balanced / fastest" ordering is a lie about cost.
ok(
  "haiku < sonnet < opus on both input and output",
  PRICING[MODELS.haiku].inCents < PRICING[MODELS.sonnet].inCents &&
    PRICING[MODELS.sonnet].inCents < PRICING[MODELS.opus].inCents &&
    PRICING[MODELS.haiku].outCents < PRICING[MODELS.sonnet].outCents &&
    PRICING[MODELS.sonnet].outCents < PRICING[MODELS.opus].outCents,
);

// MP3: DeepSeek (via OpenRouter) must be priced for real, not silently
// falling back to the Sonnet default in estCostCents (that fallback is meant
// for genuinely-unpriced/legacy ids, not a model the picker actively
// offers) — otherwise the €25/tenant cap is wrong for every agent someone
// switches to it. Read the id from MODEL_CATALOG rather than hardcoding it a
// second time, so a future slug change can't silently desync the two files.
{
  const deepseek = MODEL_CATALOG.find((m) => m.provider === "openrouter");
  assert.ok(deepseek, "MODEL_CATALOG has an OpenRouter (DeepSeek) entry");
  const id = deepseek!.id;
  ok(`PRICING has a dedicated entry for ${id}`, id in PRICING);
  ok(
    "that entry is NOT the Sonnet fallback values — it's priced for real",
    PRICING[id].inCents !== PRICING[MODELS.sonnet].inCents || PRICING[id].outCents !== PRICING[MODELS.sonnet].outCents,
  );
  ok(
    "DeepSeek is in fact cheaper than Sonnet on both input and output (the point of offering a low-cost option)",
    PRICING[id].inCents < PRICING[MODELS.sonnet].inCents && PRICING[id].outCents < PRICING[MODELS.sonnet].outCents,
  );
  check(
    "1M input + 1M output tokens on DeepSeek V4.1 Flash costs 53c (3c in + 50c out per 1M)",
    estCostCents(id, { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
    53,
  );
}

// The rest of the OpenRouter picker -- same "priced for real, not the
// Sonnet fallback" guarantee as DeepSeek above, pinned per model (rather
// than looped generically) so a future price edit to one model can't
// silently break another's without a named failure. Listed rates sourced
// live from openrouter.ai/api/v1/models on 2026-10-01 (Gemini on
// 2026-08-09, unchanged since) -- see modelCatalog.ts's per-entry comments.
{
  const newModelRates: Record<string, { inCents: number; outCents: number; cacheReadMult?: number }> = {
    "openrouter:moonshotai/kimi-k2.6": { inCents: 44, outCents: 183 },
    "openrouter:qwen/qwen3.8-flash": { inCents: 15, outCents: 47 },
    "openrouter:z-ai/glm-5.3": { inCents: 24, outCents: 339 },
    "openrouter:openai/gpt-6.1-sol": { inCents: 200, outCents: 1000 },
    "openrouter:google/gemini-4-neon": { inCents: 300, outCents: 1500, cacheReadMult: 0.05 },
    "openrouter:google/gemini-3.1-pro-preview": { inCents: 200, outCents: 1200 },
  };
  for (const [id, expected] of Object.entries(newModelRates)) {
    ok(`MODEL_CATALOG includes ${id}`, MODEL_CATALOG.some((m) => m.id === id));
    check(`PRICING[${id}] matches the sourced OpenRouter rate`, PRICING[id], expected);
    check(
      `1M input + 1M output tokens on ${id} costs ${expected.inCents + expected.outCents}c`,
      estCostCents(id, { inputTokens: 1_000_000, outputTokens: 1_000_000 }),
      expected.inCents + expected.outCents,
    );
  }
}

// Cache-read 0.05x rate on Opus 5.5 + Gemini 4 Neon, OpenRouter exactCostCents
// pass-through, and adaptive thinking capability guard.
{
  check(
    "1M cache-read tokens on opus 5.5 costs 20c (0.05x input price)",
    estCostCents(MODELS.opus, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }),
    20,
  );
  check(
    "1M cache-read tokens on gemini-4-neon costs 15c (0.05x input price)",
    estCostCents("openrouter:google/gemini-4-neon", {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 1_000_000,
    }),
    15,
  );
  check(
    "exactCostCents from OpenRouter overrides token-table estimate",
    estCostCents("openrouter:google/gemini-4-neon", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      exactCostCents: 42.5,
    }),
    42.5,
  );
  check("supportsAdaptiveThinking true for opus 5.6", supportsAdaptiveThinking(MODELS.opus), true);
  check("supportsAdaptiveThinking true for sonnet 5.6", supportsAdaptiveThinking(MODELS.sonnet), true);
  check("supportsAdaptiveThinking true for haiku 5.5", supportsAdaptiveThinking(MODELS.haiku), true);
  check("supportsAdaptiveThinking false for retired haiku 4.5", supportsAdaptiveThinking("claude-haiku-4-5"), false);
  check(
    "supportsAdaptiveThinking false for openrouter models",
    supportsAdaptiveThinking("openrouter:google/gemini-4-neon"),
    false,
  );
}

// MP4 coverage guard: every MODEL_CATALOG id must have a dedicated PRICING
// entry. This is the backstop against ANY catalog model — today's four new
// ones, or the next one anybody adds later — silently falling back to the
// Sonnet rate in estCostCents and mis-metering the €25/tenant cap (the exact
// failure mode the DeepSeek entry above was added to prevent, generalised
// to the whole catalog). Deliberately loops over MODEL_CATALOG itself
// rather than a hardcoded id list, so this keeps enforcing itself the next
// time the catalog grows.
{
  ok("MODEL_CATALOG has at least 7 entries for this guard to be meaningful", MODEL_CATALOG.length >= 7);
  for (const { id } of MODEL_CATALOG) {
    ok(`PRICING has a dedicated entry for catalog model ${id}`, id in PRICING);
  }
}

console.log(`\nai/client.test.ts: ${passed} checks passed.`);
