import "server-only";

import fs from "node:fs";
import { assertAiAllowed, meterAndChargeFlat } from "@/lib/ai/usage";
import type { Transcript } from "@/lib/ai/transcribe";
import { probe } from "@/lib/video/ffmpeg";
import {
  alignmentToTranscriptWords,
  buildTranscriptFromWords,
  estimateWordsAcrossDuration,
  findVoicePreset,
  type VoicePresetId,
} from "./ttsAlignment";

export interface SynthesizeVoiceoverResult {
  audioPath: string;
  durationSeconds: number;
  transcript: Transcript;
  provider: "elevenlabs" | "openai";
  voiceLabel: string;
}

/**
 * Rough cost in whole cents for TTS metering:
 * ElevenLabs multilingual v2 is ~$0.22–$0.30 / 1k chars (~3c per 1k chars, min 2c);
 * OpenAI tts-1 is $0.015 / 1k chars (~2c per 1k chars, min 1c).
 */
function ttsCostCents(charCount: number, centsPerThousand: number, minCents: number): number {
  return Math.max(minCents, Math.ceil((Math.max(1, charCount) / 1000) * centsPerThousand));
}

interface ElevenLabsTimestampsResponse {
  audio_base64?: string;
  alignment?: {
    characters?: string[];
    character_start_times_seconds?: number[];
    character_end_times_seconds?: number[];
  };
  normalized_alignment?: {
    characters?: string[];
    character_start_times_seconds?: number[];
    character_end_times_seconds?: number[];
  };
}

async function synthesizeWithElevenLabs(
  script: string,
  voiceId: string,
  outputPath: string,
): Promise<{ durationSeconds: number; transcript: Transcript } | null> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) return null;

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      text: script,
      model_id: "eleven_multilingual_v2",
      voice_settings: {
        stability: 0.52,
        similarity_boost: 0.78,
        style: 0.2,
        use_speaker_boost: true,
      },
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.warn(`[tts] ElevenLabs returned HTTP ${res.status}: ${body.slice(0, 240)}`);
    return null;
  }

  const data = (await res.json()) as ElevenLabsTimestampsResponse;
  if (!data.audio_base64) {
    console.warn("[tts] ElevenLabs returned empty audio_base64");
    return null;
  }

  const audioBuf = Buffer.from(data.audio_base64, "base64");
  fs.writeFileSync(outputPath, audioBuf);

  let durationSeconds = 0;
  try {
    const meta = await probe(outputPath);
    durationSeconds = meta.durationSeconds || 0;
  } catch {
    // Fallback to last timestamp below
  }

  const align = data.normalized_alignment ?? data.alignment;
  let words =
    align?.characters &&
    align.character_start_times_seconds &&
    align.character_end_times_seconds
      ? alignmentToTranscriptWords(
          align.characters,
          align.character_start_times_seconds,
          align.character_end_times_seconds,
        )
      : [];

  const lastEnd = words.length > 0 ? words[words.length - 1].end : 0;
  durationSeconds = Math.max(durationSeconds, lastEnd + 0.25, 2);

  if (words.length === 0) {
    words = estimateWordsAcrossDuration(script, durationSeconds);
  }

  return {
    durationSeconds,
    transcript: buildTranscriptFromWords(words, durationSeconds),
  };
}

async function synthesizeWithOpenAi(
  script: string,
  voice: "nova" | "shimmer" | "onyx" | "echo",
  outputPath: string,
): Promise<{ durationSeconds: number; transcript: Transcript } | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;

  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "tts-1",
      voice,
      input: script,
      response_format: "mp3",
      speed: 1.02,
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.warn(`[tts] OpenAI TTS returned HTTP ${res.status}: ${body.slice(0, 240)}`);
    return null;
  }

  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(outputPath, buf);

  let durationSeconds = Math.max(3, script.split(/\s+/).length / 2.5);
  try {
    const meta = await probe(outputPath);
    if (meta.durationSeconds && meta.durationSeconds > 0.5) {
      durationSeconds = meta.durationSeconds;
    }
  } catch {
    // Keep estimate
  }

  const words = estimateWordsAcrossDuration(script, durationSeconds);
  return {
    durationSeconds,
    transcript: buildTranscriptFromWords(words, durationSeconds),
  };
}

/**
 * Generate studio-quality AI voiceover MP3 + word-level Transcript for a
 * library-built reel. Uses ElevenLabs `/with-timestamps` first for exact word
 * timing, falling back cleanly to OpenAI TTS if needed.
 */
export async function synthesizeReelVoiceover(opts: {
  tenantId: number;
  script: string;
  voicePresetId?: VoicePresetId | string | null;
  outputPath: string;
}): Promise<SynthesizeVoiceoverResult> {
  assertAiAllowed(opts.tenantId);
  const script = opts.script.trim();
  if (!script) {
    throw new Error("Voiceover script is empty.");
  }

  const preset = findVoicePreset(opts.voicePresetId);

  const eleven = await synthesizeWithElevenLabs(
    script,
    preset.elevenLabsVoiceId,
    opts.outputPath,
  );
  if (eleven) {
    meterAndChargeFlat(
      opts.tenantId,
      "video",
      "elevenlabs:tts-multilingual-v2",
      ttsCostCents(script.length, 4, 2),
    );
    return {
      audioPath: opts.outputPath,
      durationSeconds: eleven.durationSeconds,
      transcript: eleven.transcript,
      provider: "elevenlabs",
      voiceLabel: preset.label,
    };
  }

  const openai = await synthesizeWithOpenAi(
    script,
    preset.openaiVoice,
    opts.outputPath,
  );
  if (openai) {
    meterAndChargeFlat(
      opts.tenantId,
      "video",
      "openai:tts-1",
      ttsCostCents(script.length, 2, 1),
    );
    return {
      audioPath: opts.outputPath,
      durationSeconds: openai.durationSeconds,
      transcript: openai.transcript,
      provider: "openai",
      voiceLabel: preset.label,
    };
  }

  throw new Error(
    "AI voiceover is not available right now (neither ElevenLabs nor OpenAI TTS succeeded). Try 'Music + On-screen text' instead.",
  );
}
