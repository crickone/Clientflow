/**
 * Test support: import it FIRST in a test whose messages arrive through
 * lib/chat messageArrived, so the background AI triage reads every message as
 * "other" (low priority, no suggested reply) instead of calling the model.
 * No AI is ever reached from a test.
 */
import Module from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "@/lib/ai/triageMessage" || /(^|\/)ai\/triageMessage$/.test(request))
    return {
      triageMessage: async () => ({
        category: "other",
        priority: "low",
        tags: [],
        summary: "A message.",
        confidence: 0.9,
        sensitive: false,
        autoReplyEligible: false,
        suggestedReply: null,
        usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      }),
    };
  return realLoad.call(this, request, ...rest);
};
