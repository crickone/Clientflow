// Run: npm test -- src/lib/voice/geminiProtocol.test.ts
import assert from "node:assert/strict";

import {
  buildAudioInputMessage,
  buildGeminiWsUrl,
  buildOpeningTurnMessage,
  buildSetupMessage,
  buildToolResponseMessage,
  DEFAULT_GEMINI_LIVE_MODEL,
  parseServerMessage,
} from "../../../voice-bridge/geminiProtocol.mjs";

// 1. Default model is gemini-4-live and WebSocket URL targets v1beta BidiGenerateContent.
assert.equal(DEFAULT_GEMINI_LIVE_MODEL, "gemini-4-live");
const wsUrl = buildGeminiWsUrl("AIza-test-key");
assert.match(wsUrl, /\.v1beta\.GenerativeService\.BidiGenerateContent\?key=AIza-test-key$/);

// 2. Setup message follows v1beta BidiGenerateContentSetup with NON_BLOCKING tools & valid BCP-47 language.
const setup = buildSetupMessage({
  model: "gemini-4-live",
  voiceName: "Kore",
  languageCode: "en-GB",
  systemInstruction: "You represent Optimal Health.",
  tools: [
    {
      name: "check_availability",
      description: "Check free slots",
      parameters: { type: "OBJECT", properties: { date: { type: "STRING" } }, required: ["date"] },
    },
  ],
});
assert.equal(setup.setup.model, "models/gemini-4-live");
assert.deepEqual(setup.setup.generationConfig.responseModalities, ["AUDIO"]);
assert.equal(setup.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Kore");
assert.equal(setup.setup.generationConfig.speechConfig.languageCode, "en-GB");
assert.equal(setup.setup.tools?.[0]?.functionDeclarations[0]?.behavior, "NON_BLOCKING");
assert.deepEqual(setup.setup.inputAudioTranscription, {});
assert.deepEqual(setup.setup.outputAudioTranscription, {});

// Invalid language code falls back safely to en-GB (avoids 400 INVALID_ARGUMENT).
const fallbackSetup = buildSetupMessage({ languageCode: "en-IE", systemInstruction: "Hi" });
assert.equal(fallbackSetup.setup.generationConfig.speechConfig.languageCode, "en-GB");

// 3. Realtime audio frame uses native 8 kHz telephony PCM mime type.
const audioFrame = buildAudioInputMessage("AAAA");
assert.deepEqual(audioFrame, {
  realtimeInput: { audio: { mimeType: "audio/pcm;rate=8000", data: "AAAA" } },
});

// 4. Opening turn carries mandatory greeting text with turnComplete: true.
const opening = buildOpeningTurnMessage("Hi, this is an AI assistant calling on behalf of Optimal Health.");
assert.equal(opening.clientContent.turnComplete, true);
assert.match(opening.clientContent.turns[0].parts[0].text, /AI assistant calling on behalf of Optimal Health/);

// 5. Tool response mirrors function call ids.
const toolResp = buildToolResponseMessage([
  { id: "call-1", name: "check_availability", response: { ok: true, spoken: "We have 10am free." } },
]);
assert.equal(toolResp.toolResponse.functionResponses[0].id, "call-1");

// 6. Server parser extracts ALL parts simultaneously, interruptions, transcripts, tool calls, and resumption handles.
const parsed = parseServerMessage(
  JSON.stringify({
    serverContent: {
      interrupted: true,
      turnComplete: true,
      interactionStatus: "IDLE",
      inputTranscription: { text: "Do you have anything tomorrow?" },
      outputTranscription: { text: "Let me check our diary for you." },
      modelTurn: {
        parts: [
          { inlineData: { mimeType: "audio/pcm;rate=24000", data: "CHUNK1" } },
          { inlineData: { mimeType: "audio/pcm;rate=24000", data: "CHUNK2" } },
        ],
      },
    },
    toolCall: {
      functionCalls: [{ id: "fc-9", name: "check_availability", args: { date: "2026-12-04" } }],
    },
    sessionResumptionUpdate: { newHandle: "resume-abc", resumable: true },
  }),
);
assert.deepEqual(parsed.audioChunks, ["CHUNK1", "CHUNK2"]);
assert.equal(parsed.interrupted, true);
assert.equal(parsed.turnComplete, true);
assert.equal(parsed.interactionStatus, "IDLE");
assert.equal(parsed.inputTranscript, "Do you have anything tomorrow?");
assert.equal(parsed.outputTranscript, "Let me check our diary for you.");
assert.equal(parsed.toolCalls.length, 1);
assert.equal(parsed.toolCalls[0].id, "fc-9");
assert.equal(parsed.resumptionHandle, "resume-abc");

console.log("geminiProtocol.test.ts: all checks passed.");
