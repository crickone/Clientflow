import "server-only";

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import OpenAI from "openai";

import { db, schema } from "@/lib/db";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getBusinessProfile } from "@/lib/businessProfile";
import { assertAiAllowed, meterAndChargeFlat } from "@/lib/ai/usage";
import { extractAudio, probe } from "@/lib/video/ffmpeg";
import {
  buildTenantKeyterms,
  normalizeScribeResponse,
  type ScribeResponse,
} from "@/lib/ai/transcribeModel";

export interface TranscriptWord {
  word: string;
  start: number;
  end: number;
}

export interface TranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface Transcript {
  language: string;
  durationSeconds: number;
  text: string;
  words: TranscriptWord[];
  segments: TranscriptSegment[];
}

const FAL_SCRIBE_URL = "https://fal.run/fal-ai/elevenlabs/speech-to-text/scribe-v2";
/** Keep base64 data URI payload comfortably under proxy limits (~25 min of 64kbps MP3). */
const MAX_SCRIBE_AUDIO_BYTES = 12 * 1024 * 1024;

function loadCurrentTenantKeyterms(): string[] {
  try {
    const profile = getBusinessProfile();
    const therapyRows = db
      .select({ name: schema.therapies.name })
      .from(schema.therapies)
      .all();
    return buildTenantKeyterms({
      businessName: profile.businessName,
      location: profile.location,
      brief: profile.brief,
      therapyNames: therapyRows.map((t) => t.name),
    });
  } catch {
    return [];
  }
}

async function transcribeWithScribeV2(
  audioPath: string,
  durationSeconds: number,
  keyterms: string[],
): Promise<Transcript | null> {
  const falKey = process.env.FAL_KEY?.trim();
  if (!falKey) return null;

  const stat = fs.statSync(audioPath);
  if (stat.size === 0 || stat.size > MAX_SCRIBE_AUDIO_BYTES) return null;

  const b64 = fs.readFileSync(audioPath).toString("base64");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  timer.unref();

  try {
    const res = await fetch(FAL_SCRIBE_URL, {
      method: "POST",
      headers: {
        Authorization: `Key ${falKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        audio_url: `data:audio/mpeg;base64,${b64}`,
        language_code: "en",
        diarize: false,
        tag_audio_events: false,
        ...(keyterms.length > 0 ? { keyterms } : {}),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.warn(
        `[transcribe] ElevenLabs Scribe v2 returned ${res.status}, falling back to Whisper:`,
        errBody.slice(0, 300),
      );
      return null;
    }

    const data = (await res.json()) as ScribeResponse;
    const transcript = normalizeScribeResponse(data, durationSeconds);
    if (transcript.words.length === 0 && !transcript.text) {
      console.warn("[transcribe] ElevenLabs Scribe v2 returned empty transcript, falling back to Whisper");
      return null;
    }
    console.log(
      `[transcribe] ElevenLabs Scribe v2 ok (${transcript.words.length} words, ${transcript.segments.length} segments, ${keyterms.length} keyterms)`,
    );
    return transcript;
  } catch (err) {
    console.warn("[transcribe] ElevenLabs Scribe v2 failed, falling back to Whisper:", err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeWithWhisper(
  audioPath: string,
  keyterms: string[],
): Promise<Transcript> {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error(
      "Neither FAL_KEY nor OPENAI_API_KEY is configured for video transcription.",
    );
  }

  const client = new OpenAI();
  const file = fs.createReadStream(audioPath);
  const prompt = keyterms.length > 0 ? keyterms.slice(0, 40).join(", ") : undefined;
  const result = await client.audio.transcriptions.create({
    file,
    model: "whisper-1",
    response_format: "verbose_json",
    timestamp_granularities: ["word", "segment"],
    language: "en",
    temperature: 0,
    ...(prompt ? { prompt } : {}),
  });

  const r = result as unknown as {
    language: string;
    duration: number;
    text: string;
    words?: Array<{ word: string; start: number; end: number }>;
    segments?: Array<{
      id: number;
      start: number;
      end: number;
      text: string;
    }>;
  };

  return {
    language: r.language,
    durationSeconds: r.duration,
    text: r.text,
    words: (r.words ?? []).map((w) => ({
      word: w.word,
      start: w.start,
      end: w.end,
    })),
    segments: (r.segments ?? []).map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      text: s.text,
    })),
  };
}

/**
 * Extract a compact 16kHz mono 64kbps MP3 track and transcribe with word-level
 * timestamps. Uses ElevenLabs Scribe v2 (via fal.ai) boosted with the current
 * studio's business profile & service keyterms for top accuracy on local place
 * names, accents, and therapy terms, with automatic fallback to prompted Whisper.
 */
/** Estimate transcription cost in whole cents (min 1c): Scribe v2 ~1c/min, Whisper ~0.6c/min. */
function transcriptionCostCents(durationSeconds: number, rateCentsPerMin: number): number {
  const mins = Math.max(0, durationSeconds) / 60;
  return Math.max(1, Math.ceil(mins * rateCentsPerMin));
}

function resolveAmbientTenantId(explicit?: number): number | null {
  if (typeof explicit === "number" && Number.isFinite(explicit)) return explicit;
  try {
    return getCurrentTenant().id;
  } catch {
    return null;
  }
}

export async function transcribeVideo(
  videoPath: string,
  opts: { tenantId?: number; agentKey?: string } = {},
): Promise<Transcript> {
  const tenantId = resolveAmbientTenantId(opts.tenantId);
  const agentKey = opts.agentKey ?? "video";
  if (tenantId !== null) {
    assertAiAllowed(tenantId);
  }

  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "renova-transcribe-"),
  );
  const audioPath = path.join(
    tmpDir,
    `${crypto.randomBytes(6).toString("hex")}.mp3`,
  );

  try {
    await extractAudio(videoPath, audioPath);

    let durationSeconds = 0;
    try {
      const meta = await probe(audioPath);
      durationSeconds = meta.durationSeconds || 0;
    } catch {
      // Scribe fallback uses last word timestamp.
    }

    const keyterms = loadCurrentTenantKeyterms();
    const scribe = await transcribeWithScribeV2(audioPath, durationSeconds, keyterms);
    if (scribe) {
      if (tenantId !== null) {
        meterAndChargeFlat(
          tenantId,
          agentKey,
          "fal:elevenlabs-scribe-v2",
          transcriptionCostCents(scribe.durationSeconds || durationSeconds, 1.0),
        );
      }
      return scribe;
    }

    const whisper = await transcribeWithWhisper(audioPath, keyterms);
    if (tenantId !== null) {
      meterAndChargeFlat(
        tenantId,
        agentKey,
        "openai:whisper-1",
        transcriptionCostCents(whisper.durationSeconds || durationSeconds, 0.6),
      );
    }
    return whisper;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
}
