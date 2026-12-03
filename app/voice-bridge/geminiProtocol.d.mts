export const DEFAULT_GEMINI_LIVE_MODEL: string;
export const GEMINI_LIVE_WS_BASE: string;
export const GEMINI_VOICE_PRESETS: Array<{ id: string; label: string }>;
export const GEMINI_LANGUAGE_OPTIONS: Array<{ code: string; label: string }>;

export function normalizeModelResource(model?: string): string;
export function buildGeminiWsUrl(apiKey: string): string;
export function buildSetupMessage(opts: {
  model?: string;
  voiceName?: string;
  languageCode?: string;
  systemInstruction: string;
  tools?: Array<Record<string, unknown>>;
  resumeHandle?: string | null;
}): {
  setup: {
    model: string;
    generationConfig: {
      responseModalities: string[];
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: string } };
        languageCode: string;
      };
    };
    systemInstruction: { parts: Array<{ text: string }> };
    inputAudioTranscription: Record<string, never>;
    outputAudioTranscription: Record<string, never>;
    contextWindowCompression: { slidingWindow: Record<string, never> };
    sessionResumption: { handle?: string };
    tools?: Array<{ functionDeclarations: Array<Record<string, unknown>> }>;
  };
};
export function buildAudioInputMessage(base64Pcm8k: string): {
  realtimeInput: { audio: { mimeType: string; data: string } };
};
export function buildOpeningTurnMessage(firstMessage: string): {
  clientContent: { turns: Array<{ role: string; parts: Array<{ text: string }> }>; turnComplete: boolean };
};
export function buildToolResponseMessage(
  functionResponses: Array<{ id: string; name: string; response: Record<string, unknown> }>,
): {
  toolResponse: {
    functionResponses: Array<{ id: string; name: string; response: Record<string, unknown> }>;
  };
};
export function parseServerMessage(raw: unknown): {
  setupComplete: boolean;
  audioChunks: string[];
  interrupted: boolean;
  turnComplete: boolean;
  interactionStatus: string | null;
  inputTranscript: string | null;
  outputTranscript: string | null;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  cancelledToolIds: string[];
  goAwayTimeLeft: string | null;
  resumptionHandle: string | null;
};
