// Run: npm test -- src/lib/ai/meteredText.test.ts
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";

import { BUDGET_OPEN_MODEL, MODELS } from "./modelRegistry";
import { meteredBudgetText, meteredText, type MeteredTextDeps } from "./metered";
import { AiCapError } from "./usage";

function makeAnthropicMessage(
  text: string,
  usage = { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 20, cache_creation_input_tokens: 10 },
  stopReason: Anthropic.Message["stop_reason"] = "end_turn",
): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: MODELS.sonnet,
    content: [{ type: "text", text, citations: null }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      ...usage,
      cache_creation: null,
      inference_geo: null,
      server_tool_use: null,
      service_tier: null,
    },
  } as unknown as Anthropic.Message;
}

(async () => {
  const meter = { tenantId: 999, agentKey: "test_agent" };

  // 1. Pre-thunk gate: blocked tenant throws BEFORE buildInput runs
  {
    let thunkRan = false;
    const deps: MeteredTextDeps = {
      assertAllowed: () => {
        throw new AiCapError("Monthly AI allowance reached");
      },
      charge: () => {
        throw new Error("charge must not run when blocked");
      },
    };
    await assert.rejects(
      () =>
        meteredText(
          meter,
          () => {
            thunkRan = true;
            return { model: MODELS.sonnet, system: "sys", prompt: "hi", maxTokens: 500 };
          },
          deps,
        ),
      AiCapError,
    );
    assert.equal(thunkRan, false, "buildInput thunk must not execute when assertAllowed throws");
  }

  // 2. OpenRouter routing returns real usage and charges the requested OpenRouter model
  {
    const charged: { model: string; inputTokens: number; outputTokens: number }[] = [];
    const deps: MeteredTextDeps = {
      assertAllowed: () => {},
      hasOpenRouterKey: () => true,
      getProvider: () => ({
        streamTurn: async (req) => ({
          text: `  reply from ${req.model}  `,
          toolCalls: [],
          stopReason: "end",
          usage: { inputTokens: 321, outputTokens: 89, cacheReadTokens: 12, cacheCreateTokens: 0 },
        }),
      }),
      charge: (_tid, _agent, model, usage) => {
        charged.push({ model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
        return { costCents: 1, billedCents: 0, balanceCents: 0 };
      },
    };

    const res = await meteredText(
      meter,
      () => ({
        model: BUDGET_OPEN_MODEL,
        system: "system rules",
        prompt: "write copy",
        maxTokens: 1000,
      }),
      deps,
    );

    assert.equal(res.text, `reply from ${BUDGET_OPEN_MODEL}`);
    assert.equal(res.model, BUDGET_OPEN_MODEL);
    assert.equal(res.usage.inputTokens, 321);
    assert.equal(res.usage.outputTokens, 89);
    assert.equal(res.usage.cacheReadInputTokens, 12);
    assert.deepEqual(charged, [{ model: BUDGET_OPEN_MODEL, inputTokens: 321, outputTokens: 89 }]);
  }

  // 3. Native Anthropic routing applies ephemeral cache_control, adaptive thinking, and withThinkingHeadroom
  {
    let seenParams: Anthropic.MessageCreateParamsNonStreaming | null = null;
    const charged: string[] = [];
    const deps: MeteredTextDeps = {
      assertAllowed: () => {},
      createAnthropic: async (params) => {
        seenParams = params;
        return makeAnthropicMessage("  hello world  ");
      },
      charge: (_tid, _agent, model) => {
        charged.push(model);
        return { costCents: 1, billedCents: 0, balanceCents: 0 };
      },
    };

    const res = await meteredText(
      meter,
      () => ({
        model: MODELS.sonnet,
        system: "brand voice",
        prompt: "draft post",
        maxTokens: 1500,
        thinking: "adaptive",
      }),
      deps,
    );

    assert.equal(res.text, "hello world");
    assert.equal(res.model, MODELS.sonnet);
    assert.equal(res.usage.inputTokens, 100);
    assert.equal(res.usage.outputTokens, 40);
    assert.equal(res.usage.cacheCreationInputTokens, 10);
    assert.equal(res.usage.cacheReadInputTokens, 20);
    assert.deepEqual(charged, [MODELS.sonnet]);

    assert.ok(seenParams);
    const p = seenParams as Anthropic.MessageCreateParamsNonStreaming & {
      output_config?: { effort?: string };
      thinking?: { type: string };
    };
    assert.equal(p.max_tokens, 5500, "withThinkingHeadroom adds 4000 tokens for <=2000 answer size");
    assert.equal(p.output_config?.effort, "low");
    assert.deepEqual(p.thinking, { type: "adaptive" });
    assert.ok(Array.isArray(p.system) && p.system[0]?.cache_control?.type === "ephemeral");
  }

  // 4. meteredBudgetText falls back cleanly when OpenRouter output fails validate
  {
    const charged: string[] = [];
    const deps: MeteredTextDeps = {
      assertAllowed: () => {},
      hasOpenRouterKey: () => true,
      getProvider: () => ({
        streamTurn: async () => ({
          text: "not valid json",
          toolCalls: [],
          stopReason: "end",
          usage: { inputTokens: 50, outputTokens: 10, cacheReadTokens: 0, cacheCreateTokens: 0 },
        }),
      }),
      createAnthropic: async () => makeAnthropicMessage('{"ok":true}'),
      charge: (_tid, _agent, model) => {
        charged.push(model);
        return { costCents: 1, billedCents: 0, balanceCents: 0 };
      },
    };

    const res = await meteredBudgetText(
      meter,
      () => ({
        system: "return json",
        prompt: "go",
        maxTokens: 500,
        fallbackModel: MODELS.haiku,
        validate: (t) => t.startsWith("{"),
      }),
      deps,
    );

    assert.equal(res.model, MODELS.haiku);
    assert.equal(res.text, '{"ok":true}');
    assert.deepEqual(charged, [BUDGET_OPEN_MODEL, MODELS.haiku]);
  }

  // 5. meteredBudgetText skips OpenRouter when key is absent and passes effort=low to Sonnet 5.5
  {
    let providerCalled = false;
    let seenEffort: string | undefined;
    const deps: MeteredTextDeps = {
      assertAllowed: () => {},
      hasOpenRouterKey: () => false,
      getProvider: () => {
        providerCalled = true;
        throw new Error("should not call OpenRouter");
      },
      createAnthropic: async (params) => {
        seenEffort = (params as { output_config?: { effort?: string } }).output_config?.effort;
        return makeAnthropicMessage("fallback ok");
      },
      charge: () => ({ costCents: 1, billedCents: 0, balanceCents: 0 }),
    };

    const res = await meteredBudgetText(
      meter,
      () => ({ system: "s", prompt: "p", maxTokens: 400 }),
      deps,
    );

    assert.equal(providerCalled, false);
    assert.equal(res.model, MODELS.sonnet);
    assert.equal(res.text, "fallback ok");
    assert.equal(seenEffort, "low");
  }

  console.log("ai/meteredText.test.ts: all assertions passed");
})();
