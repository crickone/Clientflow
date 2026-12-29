import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { BUDGET_OPEN_MODEL, MODELS, getAnthropic, hasOpenRouterKey, supportsAdaptiveThinking } from "./client";
import { getProvider } from "./providers";
import { AiCapError, assertAiAllowed, meterAndCharge, meterAndChargeFlat } from "./usage";

/**
 * The ONE metered path for a one-shot (non-streaming) Anthropic call.
 *
 * Before this existed, every generator and one-shot call site hand-rolled the
 * same three steps around its own `new Anthropic().messages.create(...)`:
 * gate before, the SDK call, meter after — mapping `message.usage` to the
 * shared `Usage` shape by copy-paste. A NEW call site that forgot either half
 * would silently dodge the per-tenant AI spend accounting (@/lib/ai/usage).
 * Routing every such call through here makes both halves UNSKIPPABLE via
 * `assertAiAllowed` (free-tranche-or-credits gate) + `meterAndCharge` (record
 * usage, bill overflow), and a CI guard (meteredGuard.test.ts) fails the build
 * if any file outside the small sanctioned set constructs/streams the SDK.
 *
 * The AGENT tool-use loop is metered separately and does NOT come through here
 * — it streams (`provider.streamTurn`) and meters once per turn inside
 * `runAgentTurn` (@/lib/agents/runAgentTurn), the streaming chokepoint. This
 * function is only for the non-streaming, single-shot generators/utilities.
 *
 * `buildParams` is a THUNK, not a plain params object, on purpose:
 * `assertAiAllowed` must run BEFORE any per-call work — prompt assembly and the
 * DB reads it drags in (the venue-aware business context, the tag vocabulary)
 * — so a blocked tenant fails fast without burning that work, exactly the
 * ordering every call site documented ("checked first, before the API-key
 * guard"). It also keeps the gate the FIRST thing that can throw: several call
 * sites are exercised in tests with no ambient tenant, where building the
 * prompt would otherwise throw a tenant-resolution error before the gate ran
 * (see draftFollowup.test.ts / altText.test.ts).
 */
export interface MeterContext {
  /** The tenant this call is gated for (free-tranche-or-credits) and whose spend/overflow it is charged to. */
  tenantId: number;
  /** The per-agent bucket this call's spend is recorded under (drives the Agents-page breakdown), e.g. "blog", "triage", "carousel". */
  agentKey: string;
}

/** SDK `Message.usage` → the shared metering `Usage` shape (the mapping every call site had duplicated verbatim, including the may-be-null cache fields → 0). */
function usageFromMessage(u: Anthropic.Message["usage"]) {
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheCreateTokens: u.cache_creation_input_tokens ?? 0,
  };
}

/**
 * Gate, make one non-streaming Anthropic call, meter it. Returns the raw
 * `Message` — callers extract text / tool-use / structured output from it
 * exactly as they did from their own `messages.create` result.
 *
 * Spend is recorded under the REQUESTED model id (`params.model`, e.g.
 * `MODELS.sonnet`), not `message.model` — that's the id `PRICING` keys off and
 * the one every call site metered under before, so the per-model breakdown and
 * cost estimate are unchanged.
 *
 * `AiCapError` (from `assertAiAllowed` — free tranche used up + no credits) and
 * any SDK/network error propagate; callers decide whether to surface (most) or
 * swallow (best-effort ones like alt-text) them, the same choice they already
 * made around their inline call.
 */
function meterWebSearchSurcharge(meter: MeterContext, u: Anthropic.Message["usage"]): void {
  const serverTool = (u as { server_tool_use?: { web_search_requests?: number } }).server_tool_use;
  const searches = typeof serverTool?.web_search_requests === "number" ? Math.floor(serverTool.web_search_requests) : 0;
  // Anthropic web_search_20250305 costs $10 per 1,000 searches (1c per search).
  if (searches > 0) {
    meterAndChargeFlat(meter.tenantId, meter.agentKey, "anthropic:web-search", searches);
  }
}

export async function meteredCreate(
  meter: MeterContext,
  buildParams: () => Anthropic.MessageCreateParamsNonStreaming,
): Promise<Anthropic.Message> {
  assertAiAllowed(meter.tenantId);
  const params = withThinkingHeadroom(buildParams());
  const message = await getAnthropic().messages.create(params);
  if (message.stop_reason === "max_tokens" && !message.content.some((b) => b.type === "text" && b.text.trim())) {
    console.warn(`[ai] ${params.model} used all ${params.max_tokens} tokens without writing an answer (${meter.agentKey})`);
  }
  meterAndCharge(meter.tenantId, meter.agentKey, params.model, usageFromMessage(message.usage));
  meterWebSearchSurcharge(meter, message.usage);
  return message;
}

/**
 * The same gate-then-meter wrapper as `meteredCreate`, but STREAMED.
 *
 * Not an optimisation -- a requirement. The SDK refuses a non-streaming request
 * whose `max_tokens` is high enough that it could exceed the 10-minute HTTP
 * limit, and rejects it outright rather than timing out. Anything asking for a
 * large output (Content Studio's design pass writes a full HTML design per
 * slide) has to stream.
 *
 * The caller still gets one finished `Anthropic.Message` -- `finalMessage()`
 * accumulates the stream -- so metering, usage and every call site's parsing
 * stay identical to the non-streaming path. It lives here, beside
 * `meteredCreate`, because this file is the reviewed raw-SDK chokepoint: a
 * streamed call outside it would dodge the cap exactly as a created one would.
 */
export async function meteredCreateStreamed(
  meter: MeterContext,
  buildParams: () => Anthropic.MessageCreateParamsNonStreaming,
): Promise<Anthropic.Message> {
  assertAiAllowed(meter.tenantId);
  const params = withThinkingHeadroom(buildParams());
  const message = await getAnthropic().messages.stream(params).finalMessage();
  if (message.stop_reason === "max_tokens" && !message.content.some((b) => b.type === "text" && b.text.trim())) {
    console.warn(`[ai] ${params.model} used all ${params.max_tokens} tokens without writing an answer (${meter.agentKey})`);
  }
  meterAndCharge(meter.tenantId, meter.agentKey, params.model, usageFromMessage(message.usage));
  meterWebSearchSurcharge(meter, message.usage);
  return message;
}

export interface MeteredTextInput {
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
  /** Enable adaptive thinking on models that support it (used by long-form content generators). */
  thinking?: "adaptive" | "none";
  /** Explicit reasoning effort for models that support adaptive thinking (e.g. "low" for budget/structured jobs). */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Optional native Anthropic fallback model used when an OpenRouter model is unconfigured, transiently fails, or fails `validate`. */
  fallbackModel?: string;
  /** Optional Anthropic structured-output JSON schema (applied on native Anthropic calls). */
  anthropicOutputFormat?: { type: "json_schema"; schema: Record<string, unknown> };
  /** Optional validator; when `fallbackModel` is set and OpenRouter output fails validation, falls back cleanly to Anthropic. */
  validate?: (text: string) => boolean;
  /** Trim extracted text (default true). */
  trim?: boolean;
}

export interface MeteredTextResult {
  text: string;
  model: string;
  stopReason: string | null;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheCreationInputTokens: number;
    cacheReadInputTokens: number;
  };
}

/** Injectable provider/gate seam for deterministic unit testing of `meteredText` / `meteredBudgetText`. */
export interface MeteredTextDeps {
  assertAllowed?: (tenantId: number) => void;
  charge?: typeof meterAndCharge;
  hasOpenRouterKey?: () => boolean;
  getProvider?: typeof getProvider;
  createAnthropic?: (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
}

/**
 * The ONE provider-neutral, thunk-gated, metered text completion chokepoint.
 *
 * 1. Gates via `assertAiAllowed` BEFORE running `buildInput()`, so a blocked
 *    tenant fails fast before any DB reads or prompt assembly.
 * 2. Routes `openrouter:*` models through `getProvider(model).streamTurn` and
 *    native Anthropic models through `messages.create` with ephemeral system
 *    prompt caching and `withThinkingHeadroom`.
 * 3. Always meters usage under the model that ran and returns real token usage
 *    for both OpenRouter and native Anthropic calls.
 * 4. When `fallbackModel` is supplied for an OpenRouter call, falls back
 *    cleanly to native Anthropic if OpenRouter is unconfigured, transiently
 *    errors, or returns empty / invalid output.
 */
export async function meteredText(
  meter: MeterContext,
  buildInput: () => MeteredTextInput,
  deps?: MeteredTextDeps,
): Promise<MeteredTextResult> {
  const checkAllowed = deps?.assertAllowed ?? assertAiAllowed;
  const charge = deps?.charge ?? meterAndCharge;
  const checkOpenRouterKey = deps?.hasOpenRouterKey ?? hasOpenRouterKey;
  const resolveProvider = deps?.getProvider ?? getProvider;
  const createAnthropic = deps?.createAnthropic ?? ((p: Anthropic.MessageCreateParamsNonStreaming) => getAnthropic().messages.create(p));

  checkAllowed(meter.tenantId);
  const cfg = buildInput();
  const shouldTrim = cfg.trim !== false;

  if (cfg.model.startsWith("openrouter:")) {
    if (checkOpenRouterKey() || !cfg.fallbackModel) {
      try {
        const res = await resolveProvider(cfg.model).streamTurn({
          model: cfg.model,
          system: cfg.system,
          tools: [],
          messages: [{ role: "user", content: cfg.prompt }],
          maxTokens: cfg.maxTokens,
        });
        charge(meter.tenantId, meter.agentKey, cfg.model, res.usage);
        const text = shouldTrim ? res.text.trim() : res.text;
        const usage = {
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
          cacheCreationInputTokens: res.usage.cacheCreateTokens ?? 0,
          cacheReadInputTokens: res.usage.cacheReadTokens ?? 0,
        };

        if (!cfg.fallbackModel || (text.trim() && (!cfg.validate || cfg.validate(text.trim())))) {
          return {
            text,
            model: cfg.model,
            stopReason: res.stopReason,
            usage,
          };
        }
        console.warn(`[ai] ${meter.agentKey}: OpenRouter output empty or failed validation; falling back to ${cfg.fallbackModel}`);
      } catch (err) {
        if (!cfg.fallbackModel || err instanceof AiCapError) throw err;
        console.warn(`[ai] ${meter.agentKey}: OpenRouter call failed, falling back to ${cfg.fallbackModel}:`, err);
      }
    }
  }

  const targetModel = cfg.model.startsWith("openrouter:") && cfg.fallbackModel ? cfg.fallbackModel : cfg.model;
  const outputConfig: Record<string, unknown> = {};
  if (cfg.effort && supportsAdaptiveThinking(targetModel)) outputConfig.effort = cfg.effort;
  if (cfg.anthropicOutputFormat) outputConfig.format = cfg.anthropicOutputFormat;

  const rawParams = {
    model: targetModel,
    max_tokens: cfg.maxTokens,
    ...(cfg.thinking === "adaptive" && supportsAdaptiveThinking(targetModel)
      ? { thinking: { type: "adaptive" as const } }
      : {}),
    ...(Object.keys(outputConfig).length > 0 ? { output_config: outputConfig } : {}),
    system: [{ type: "text" as const, text: cfg.system, cache_control: { type: "ephemeral" as const } }],
    messages: [{ role: "user" as const, content: cfg.prompt }],
  } as Anthropic.MessageCreateParamsNonStreaming;

  const params = withThinkingHeadroom(rawParams);
  const message = await createAnthropic(params);
  if (message.stop_reason === "max_tokens" && !message.content.some((b) => b.type === "text" && b.text.trim())) {
    console.warn(`[ai] ${params.model} used all ${params.max_tokens} tokens without writing an answer (${meter.agentKey})`);
  }
  charge(meter.tenantId, meter.agentKey, params.model, usageFromMessage(message.usage));
  if (!deps?.charge) meterWebSearchSurcharge(meter, message.usage);

  if (message.stop_reason === "refusal") {
    throw new Error(`Model declined request (${meter.agentKey})`);
  }
  const joined = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  return {
    text: shouldTrim ? joined.trim() : joined,
    model: targetModel,
    stopReason: message.stop_reason,
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    },
  };
}

/**
 * Convenience wrapper returning just the text from `meteredText`.
 * Kept for backwards compatibility with existing callers; new callers should prefer `meteredText`.
 */
export async function meteredComplete(
  meter: MeterContext,
  args: { model: string; system: string; prompt: string; maxTokens: number },
): Promise<string> {
  const res = await meteredText(meter, () => ({ ...args, trim: false }));
  return res.text;
}

export interface BudgetTextInput {
  system: string;
  prompt: string;
  maxTokens: number;
  /** Native Anthropic model used when OpenRouter is unconfigured or transiently fails. Default: Sonnet 5.5. */
  fallbackModel?: string;
  /** Optional Anthropic structured-output JSON schema (used on fallback path). */
  anthropicOutputFormat?: { type: "json_schema"; schema: Record<string, unknown> };
  /** Optional validator (e.g. JSON parse check); if OpenRouter output fails validation, falls back cleanly to Anthropic. */
  validate?: (text: string) => boolean;
}

export type BudgetTextResult = MeteredTextResult;

/**
 * Low-cost one-shot completion for background & structured jobs:
 * 1. Gates via `assertAiAllowed` BEFORE running `buildInput()` (no DB reads for capped tenants).
 * 2. Runs `BUDGET_OPEN_MODEL` (DeepSeek V4.1 Flash at $0.03/$0.50 per 1M) via OpenRouter when configured.
 * 3. If OpenRouter is unconfigured, transiently errors, or fails `validate`, falls back seamlessly
 *    to native Anthropic (`fallbackModel`, default Sonnet 5.5) with prompt caching.
 */
export async function meteredBudgetText(
  meter: MeterContext,
  buildInput: () => BudgetTextInput,
  deps?: MeteredTextDeps,
): Promise<BudgetTextResult> {
  return meteredText(
    meter,
    () => {
      const cfg = buildInput();
      return {
        model: BUDGET_OPEN_MODEL,
        fallbackModel: cfg.fallbackModel ?? MODELS.sonnet,
        system: cfg.system,
        prompt: cfg.prompt,
        maxTokens: cfg.maxTokens,
        effort: "low",
        anthropicOutputFormat: cfg.anthropicOutputFormat,
        validate: cfg.validate,
      };
    },
    deps,
  );
}

/** Fail-soft wrapper around `meteredBudgetText` — never throws, returns `fallback` on any cap/network/parse error. */
export async function meteredBudgetFailSoft<T>(
  meter: MeterContext,
  buildInput: () => BudgetTextInput,
  parseText: (text: string) => T,
  fallback: T,
  logTag: string,
  deps?: MeteredTextDeps,
): Promise<T> {
  try {
    const res = await meteredBudgetText(meter, buildInput, deps);
    return parseText(res.text);
  } catch (err) {
    console.error(`[${logTag}] fallback:`, err);
    return fallback;
  }
}

/**
 * The ONE shape for a metered, best-effort text completion that NEVER
 * throws — "gate → call → extract text → parse → NEVER throw → return a
 * neutral default". Before this existed, ~5 call sites (research/summary.ts's
 * competitorThemes/landscapeSummary/adAngle, ai/altText.ts's generateAltText,
 * marketing/campaignRadar.ts's getCampaignRadar) hand-rolled this same shell
 * around their own `try { meteredCreate(...); extract text; parse; } catch
 * { log; return fallback; }` — identical plumbing, only the prompt, the
 * parse/validation step, and the fallback value actually varied per call
 * site. Centralizing the plumbing here means a new best-effort call site
 * can't forget the catch, forget to log, or accidentally let something
 * throw past it.
 *
 * Routes through `meteredCreate` above (not the raw SDK), so `assertAiAllowed`
 * (the cap gate) and `meterAndCharge` (usage recording) still run exactly as
 * they did inline, and the CI guard (meteredGuard.test.ts) — which only
 * sanctions this file, `client.ts`, `providers/anthropic.ts`, and
 * `image/falClient.ts` to touch the SDK directly — stays satisfied, since
 * this is a same-module call to `meteredCreate`, not a new SDK access point.
 * `buildParams` keeps the same THUNK contract `meteredCreate` documents above
 * (gate runs before any per-call work); it's called unchanged, so a blocked
 * tenant still fails fast before prompt assembly.
 *
 * Text extraction is the ONE fixed shape every migrated call site already
 * used: filter to text blocks, join with "\n", trim. `parseText` receives
 * that trimmed text and turns it into the caller's `T` — this is where each
 * call site's own validation lives (e.g. a no-fabrication line-parser, a
 * JSON parse, a plain pass-through), including any caching/side-effect work
 * a caller used to do inline after a successful parse (throwing from
 * `parseText` — e.g. a cache write failing — lands in the same catch as a
 * network error, exactly like the hand-rolled version did when that write
 * was still inside its `try`).
 *
 * NEVER throws: `meteredCreate` failing (`AiCapError` from an over-cap
 * tenant, a missing/misconfigured API key, a network error) and `parseText`
 * throwing both land in the same catch, get logged as
 * `[${logTag}] fallback: <err>`, and resolve to `fallback` — the neutral,
 * locally-computed default every migrated call site already had on hand.
 */
export async function meteredCreateFailSoft<T>(
  meter: MeterContext,
  buildParams: () => Anthropic.MessageCreateParamsNonStreaming,
  parseText: (text: string) => T,
  fallback: T,
  logTag: string,
): Promise<T> {
  try {
    const message = await meteredCreate(meter, buildParams);
    const text = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    return parseText(text);
  } catch (err) {
    console.error(`[${logTag}] fallback:`, err);
    return fallback;
  }
}

/**
 * Sonnet 5.5 and Opus 5.5 always think, and thinking spends the same
 * max_tokens as the answer. Call sites written for earlier models set
 * max_tokens for the ANSWER alone and no effort, so Sonnet 5.5 (default effort
 * high) could think through the whole allowance and return no text at all --
 * post ideas did exactly that: 72 s, 8,000 tokens, an empty reply. Where a
 * call site has not chosen an effort, pick one from the size of the job
 * (short answers are simple jobs) and add room for the thinking on top of the
 * answer. max_tokens is a ceiling, not a charge: usage is metered on what was
 * actually generated.
 */
export function withThinkingHeadroom<T extends Anthropic.MessageCreateParamsNonStreaming>(params: T): T {
  if (!supportsAdaptiveThinking(String(params.model))) return params;
  const p = params as T & { output_config?: { effort?: string } };
  if (p.output_config?.effort) return params;
  const answer = params.max_tokens;
  return {
    ...params,
    output_config: { ...(p.output_config ?? {}), effort: answer <= 2000 ? "low" : "medium" },
    max_tokens: Math.min(answer + (answer <= 2000 ? 4000 : 8000), 32000),
  };
}
