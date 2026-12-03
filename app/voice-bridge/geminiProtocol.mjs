/**
 * Pure Google Gemini Live API (`v1beta` `BidiGenerateContent`) wire message
 * builders and response parsers. Zero network or DB side effects so every
 * frame format can be exhaustively unit tested.
 */

export const DEFAULT_GEMINI_LIVE_MODEL = "gemini-4-live";

export const GEMINI_LIVE_WS_BASE =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

/**
 * Curated preset voices for phone reception and outbound lead follow-up.
 * Supported on both `gemini-4-live` and `gemini-3.8-live`.
 */
export const GEMINI_VOICE_PRESETS = [
  { id: "Aoede", label: "Aoede — Warm & natural" },
  { id: "Kore", label: "Kore — Clear & professional" },
  { id: "Leda", label: "Leda — Calm & welcoming" },
  { id: "Zephyr", label: "Zephyr — Bright & conversational" },
  { id: "Puck", label: "Puck — Friendly & energetic" },
  { id: "Charon", label: "Charon — Deep & steady" },
  { id: "Fenrir", label: "Fenrir — Confident & direct" },
  { id: "Orus", label: "Orus — Reassuring & composed" },
];

/** Valid BCP-47 speechConfig.languageCode options for English-speaking clinics (v1beta schema). */
export const GEMINI_LANGUAGE_OPTIONS = [
  { code: "en-GB", label: "English (Ireland / UK)" },
  { code: "en-US", label: "English (US)" },
  { code: "en-AU", label: "English (Australia)" },
];

const VALID_LANGUAGE_CODES = new Set(GEMINI_LANGUAGE_OPTIONS.map((l) => l.code));

export function normalizeModelResource(model) {
  const clean = String(model || DEFAULT_GEMINI_LIVE_MODEL).trim() || DEFAULT_GEMINI_LIVE_MODEL;
  return clean.startsWith("models/") ? clean : `models/${clean}`;
}

export function buildGeminiWsUrl(apiKey) {
  return `${GEMINI_LIVE_WS_BASE}?key=${encodeURIComponent(String(apiKey || "").trim())}`;
}

/**
 * Build the mandatory first `BidiGenerateContentSetup` WebSocket frame.
 * Targets `gemini-4-live` fast default mode (omits thinkingConfig for lowest
 * latency), enables native 8 kHz input transcription + 24 kHz output
 * transcription, context window compression, and session resumption.
 */
export function buildSetupMessage({
  model = DEFAULT_GEMINI_LIVE_MODEL,
  voiceName = "Aoede",
  languageCode = "en-GB",
  systemInstruction,
  tools = [],
  resumeHandle = null,
}) {
  const cleanVoice = String(voiceName || "Aoede").trim() || "Aoede";
  const cleanLang = VALID_LANGUAGE_CODES.has(languageCode) ? languageCode : "en-GB";

  const setup = {
    model: normalizeModelResource(model),
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: cleanVoice,
          },
        },
        languageCode: cleanLang,
      },
    },
    systemInstruction: {
      parts: [{ text: String(systemInstruction || "") }],
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: {
      slidingWindow: {},
    },
    sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
  };

  if (Array.isArray(tools) && tools.length > 0) {
    setup.tools = [
      {
        functionDeclarations: tools.map((fn) => ({
          ...fn,
          behavior: fn.behavior || "NON_BLOCKING",
        })),
      },
    ];
  }

  return { setup };
}

/** Build a realtime 8 kHz mono PCM16 audio chunk frame (native telephony VAD). */
export function buildAudioInputMessage(base64Pcm8k) {
  return {
    realtimeInput: {
      audio: {
        mimeType: "audio/pcm;rate=8000",
        data: base64Pcm8k,
      },
    },
  };
}

/**
 * Trigger the agent to speak its required opening greeting immediately once
 * the Twilio stream starts (carries mandatory EU AI Act disclosure).
 */
export function buildOpeningTurnMessage(firstMessage) {
  return {
    clientContent: {
      turns: [
        {
          role: "user",
          parts: [
            {
              text:
                `The phone call has just connected. Say this opening line word-for-word in a warm, natural phone voice, then pause and listen for the caller: "${firstMessage}"`,
            },
          ],
        },
      ],
      turnComplete: true,
    },
  };
}

/** Build a `BidiGenerateContentToolResponse` frame matching `toolCall.functionCalls` by id. */
export function buildToolResponseMessage(functionResponses) {
  return {
    toolResponse: {
      functionResponses: functionResponses.map((r) => ({
        id: r.id,
        name: r.name,
        response: r.response,
      })),
    },
  };
}

/**
 * Parse a raw JSON server message from Gemini Live into a normalized event.
 * Always scans ALL parts in `serverContent.modelTurn.parts` because a single
 * server frame can carry multiple audio chunks and transcript updates together.
 */
export function parseServerMessage(raw) {
  let msg = raw;
  if (typeof raw === "string") {
    try {
      msg = JSON.parse(raw);
    } catch {
      return {
        setupComplete: false,
        audioChunks: [],
        interrupted: false,
        turnComplete: false,
        interactionStatus: null,
        inputTranscript: null,
        outputTranscript: null,
        toolCalls: [],
        cancelledToolIds: [],
        goAwayTimeLeft: null,
        resumptionHandle: null,
      };
    }
  }
  if (!msg || typeof msg !== "object") {
    return {
      setupComplete: false,
      audioChunks: [],
      interrupted: false,
      turnComplete: false,
      interactionStatus: null,
      inputTranscript: null,
      outputTranscript: null,
      toolCalls: [],
      cancelledToolIds: [],
      goAwayTimeLeft: null,
      resumptionHandle: null,
    };
  }

  const audioChunks = [];
  const serverContent = msg.serverContent ?? msg.server_content ?? null;
  const modelTurn = serverContent?.modelTurn ?? serverContent?.model_turn ?? null;
  const parts = Array.isArray(modelTurn?.parts) ? modelTurn.parts : [];
  for (const part of parts) {
    const inline = part?.inlineData ?? part?.inline_data ?? null;
    if (inline && typeof inline.data === "string" && inline.data.length > 0) {
      audioChunks.push(inline.data);
    }
  }

  const inputTr = serverContent?.inputTranscription ?? serverContent?.input_transcription ?? null;
  const outputTr = serverContent?.outputTranscription ?? serverContent?.output_transcription ?? null;

  const toolCallObj = msg.toolCall ?? msg.tool_call ?? null;
  const rawCalls = Array.isArray(toolCallObj?.functionCalls)
    ? toolCallObj.functionCalls
    : Array.isArray(toolCallObj?.function_calls)
      ? toolCallObj.function_calls
      : [];
  const toolCalls = rawCalls
    .filter((c) => c && typeof c.name === "string")
    .map((c) => ({
      id: String(c.id ?? ""),
      name: c.name,
      args: c.args && typeof c.args === "object" ? c.args : {},
    }));

  const cancelObj = msg.toolCallCancellation ?? msg.tool_call_cancellation ?? null;
  const cancelledToolIds = Array.isArray(cancelObj?.ids) ? cancelObj.ids.map(String) : [];

  const goAway = msg.goAway ?? msg.go_away ?? null;
  const resumption = msg.sessionResumptionUpdate ?? msg.session_resumption_update ?? null;

  return {
    setupComplete: Boolean(msg.setupComplete ?? msg.setup_complete),
    audioChunks,
    interrupted: Boolean(serverContent?.interrupted),
    turnComplete: Boolean(serverContent?.turnComplete ?? serverContent?.turn_complete),
    interactionStatus: serverContent?.interactionStatus ?? serverContent?.interaction_status ?? null,
    inputTranscript: typeof inputTr?.text === "string" && inputTr.text.length > 0 ? inputTr.text : null,
    outputTranscript: typeof outputTr?.text === "string" && outputTr.text.length > 0 ? outputTr.text : null,
    toolCalls,
    cancelledToolIds,
    goAwayTimeLeft: typeof goAway?.timeLeft === "string" ? goAway.timeLeft : typeof goAway?.time_left === "string" ? goAway.time_left : null,
    resumptionHandle:
      resumption?.resumable !== false && typeof (resumption?.newHandle ?? resumption?.new_handle) === "string"
        ? (resumption.newHandle ?? resumption.new_handle)
        : null,
  };
}
