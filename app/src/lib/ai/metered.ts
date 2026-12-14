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
  const params = buildParams();
  const message = await getAnthropic().messages.stream(params).finalMessage();
  meterAndCharge(meter.tenantId, meter.agentKey, params.model, usageFromMessage(message.usage));
  meterWebSearchSurcharge(meter, message.usage);
  return message;
}

/**
 * Provider-NEUTRAL one-shot metered completion — the same gate-then-meter
 * wrapper as `meteredCreate`, but routed through `getProvider(model).streamTurn`
 * (@/lib/ai/providers) so it can run an OpenRouter model too, not only native
 * Anthropic. A single user prompt in, the assistant's text out — no tools, no
 * `onText` (it accumulates internally and returns the full text). Usage is
 * metered under the REQUESTED `model` exactly like `meteredCreate` (PRICING has
 * entries for the OpenRouter ids). This is NOT raw-SDK access — it goes through
 * the provider abstraction (the same one `runAgentTurn` uses), so it stays a
 * proper metering chokepoint the CI guard (meteredGuard.test.ts) is happy with.
 *
 * Campaign generation uses this ONLY for its `openrouter:`-prefixed build
 * models; native Anthropic models keep going through `meteredCreate` above so
 * their adaptive `thinking` + system prompt caching are preserved unchanged.
 * `getProvider` throws OPENROUTER_MISSING_KEY_ERROR if an OpenRouter id is
 * passed with no OPENROUTER_API_KEY — same fail-loud contract as the chat.
 */
export async function meteredComplete(
  meter: MeterContext,
  args: { model: string; system: string; prompt: string; maxTokens: number },
): Promise<string> {
  assertAiAllowed(meter.tenantId);
  const result = await getProvider(args.model).streamTurn({
    model: args.model,
    system: args.system,
    tools: [],
    messages: [{ role: "user", content: args.prompt }],
    maxTokens: args.maxTokens,
  });
  meterAndCharge(meter.tenantId, meter.agentKey, args.model, result.usage);
  return result.text;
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

export interface BudgetTextResult {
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
): Promise<BudgetTextResult> {
  assertAiAllowed(meter.tenantId);
  const cfg = buildInput();
  const fallbackModel = cfg.fallbackModel ?? MODELS.sonnet;

  if (hasOpenRouterKey()) {
    try {
      const res = await getProvider(BUDGET_OPEN_MODEL).streamTurn({
        model: BUDGET_OPEN_MODEL,
        system: cfg.system,
        tools: [],
        messages: [{ role: "user", content: cfg.prompt }],
        maxTokens: cfg.maxTokens,
      });
      meterAndCharge(meter.tenantId, meter.agentKey, BUDGET_OPEN_MODEL, res.usage);
      const trimmed = res.text.trim();
      if (trimmed && (!cfg.validate || cfg.validate(trimmed))) {
        return {
          text: trimmed,
          model: BUDGET_OPEN_MODEL,
          stopReason: res.stopReason,
          usage: {
            inputTokens: res.usage.inputTokens,
            outputTokens: res.usage.outputTokens,
            cacheCreationInputTokens: res.usage.cacheCreateTokens ?? 0,
            cacheReadInputTokens: res.usage.cacheReadTokens ?? 0,
          },
        };
      }
      console.warn(`[ai-budget] ${meter.agentKey}: OpenRouter output empty or failed validation; falling back to ${fallbackModel}`);
    } catch (err) {
      if (err instanceof AiCapError) throw err;
      console.warn(`[ai-budget] ${meter.agentKey}: OpenRouter call failed, falling back to ${fallbackModel}:`, err);
    }
  }

  const outputConfig: Record<string, unknown> = {};
  if (supportsAdaptiveThinking(fallbackModel)) outputConfig.effort = "low";
  if (cfg.anthropicOutputFormat) outputConfig.format = cfg.anthropicOutputFormat;

  const message = await meteredCreate(meter, () => ({
    model: fallbackModel,
    max_tokens: cfg.maxTokens,
    ...(Object.keys(outputConfig).length > 0 ? { output_config: outputConfig } : {}),
    system: [{ type: "text", text: cfg.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: cfg.prompt }],
  }) as Anthropic.MessageCreateParamsNonStreaming);

  if (message.stop_reason === "refusal") {
    throw new Error(`Model declined request (${meter.agentKey})`);
  }
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  return {
    text,
    model: fallbackModel,
    stopReason: message.stop_reason,
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    },
  };
}

/** Fail-soft wrapper around `meteredBudgetText` — never throws, returns `fallback` on any cap/network/parse error. */
export async function meteredBudgetFailSoft<T>(
  meter: MeterContext,
  buildInput: () => BudgetTextInput,
  parseText: (text: string) => T,
  fallback: T,
  logTag: string,
): Promise<T> {
  try {
    const res = await meteredBudgetText(meter, buildInput);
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
  if (!/^claude-(sonnet|opus)-5-5/.test(String(params.model))) return params;
  const p = params as T & { output_config?: { effort?: string } };
  if (p.output_config?.effort) return params;
  const answer = params.max_tokens;
  return {
    ...params,
    output_config: { ...(p.output_config ?? {}), effort: answer <= 2000 ? "low" : "medium" },
    max_tokens: Math.min(answer + (answer <= 2000 ? 4000 : 8000), 32000),
  };
}
