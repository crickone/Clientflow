/**
 * Pure voiceover presets, ElevenLabs character-to-word alignment converter,
 * and beat-timed transcript builder for music + on-screen text reels.
 * Zero runtime/server imports so both the browser composer and Node tests can
 * import this directly.
 */

import type { Transcript, TranscriptSegment, TranscriptWord } from "@/lib/ai/transcribe";

export type VoicePresetId =
  | "calm_female"
  | "natural_female"
  | "confident_male"
  | "friendly_male";

export interface VoicePreset {
  id: VoicePresetId;
  label: string;
  description: string;
  /** Standard ElevenLabs premade voice ID available on every account. */
  elevenLabsVoiceId: string;
  /** OpenAI TTS fallback voice name if ElevenLabs is unavailable. */
  openaiVoice: "nova" | "shimmer" | "onyx" | "echo";
}

export const VOICEOVER_PRESETS: readonly VoicePreset[] = [
  {
    id: "calm_female",
    label: "Warm & Calm (Female)",
    description: "Measured, editorial voice suited to clinics, wellness, and explainers.",
    elevenLabsVoiceId: "21m00Tcm4TlvDq8ikWAM", // Rachel
    openaiVoice: "nova",
  },
  {
    id: "natural_female",
    label: "Natural & Clear (Female)",
    description: "Conversational, upbeat delivery for everyday tips and studio tours.",
    elevenLabsVoiceId: "XB0fDUnXU5powFXDhCwa", // Charlotte
    openaiVoice: "shimmer",
  },
  {
    id: "confident_male",
    label: "Confident & Direct (Male)",
    description: "Strong, crisp delivery suited to gyms, coaching, and bold hooks.",
    elevenLabsVoiceId: "pNInz6obpgDQGcFmaJgB", // Adam
    openaiVoice: "onyx",
  },
  {
    id: "friendly_male",
    label: "Conversational (Male)",
    description: "Approachable, relaxed storytelling voice.",
    elevenLabsVoiceId: "IKne3meq5aSn9XLyUdCD", // Charlie
    openaiVoice: "echo",
  },
] as const;

export function findVoicePreset(id: string | null | undefined): VoicePreset {
  if (!id) return VOICEOVER_PRESETS[0];
  return VOICEOVER_PRESETS.find((v) => v.id === id) ?? VOICEOVER_PRESETS[0];
}

export function defaultVoicePresetForVenue(venueType?: string | null): VoicePresetId {
  if (venueType === "gym" || venueType === "gaa_club") return "confident_male";
  return "calm_female";
}

/**
 * Convert ElevenLabs `/with-timestamps` character-level alignment arrays into
 * clean word-level timestamps compatible with our ASS karaoke caption renderer
 * and VideoEditor transcript.
 */
export function alignmentToTranscriptWords(
  characters: readonly string[],
  starts: readonly number[],
  ends: readonly number[],
): TranscriptWord[] {
  const len = Math.min(characters.length, starts.length, ends.length);
  const words: TranscriptWord[] = [];
  let buf = "";
  let wordStart = -1;
  let wordEnd = -1;

  const flush = () => {
    const clean = buf.trim();
    if (clean && wordStart >= 0) {
      const end = Math.max(wordEnd, wordStart + 0.08);
      words.push({
        word: clean,
        start: Number(wordStart.toFixed(3)),
        end: Number(end.toFixed(3)),
      });
    }
    buf = "";
    wordStart = -1;
    wordEnd = -1;
  };

  for (let i = 0; i < len; i++) {
    const ch = characters[i];
    const st = Number(starts[i]);
    const en = Number(ends[i]);
    if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    if (wordStart < 0) wordStart = st;
    wordEnd = en;
    buf += ch;
  }
  flush();

  // Guarantee non-decreasing timestamps so ASS captions never flicker backwards.
  for (let i = 1; i < words.length; i++) {
    if (words[i].start < words[i - 1].end) {
      words[i].start = words[i - 1].end;
    }
    if (words[i].end <= words[i].start) {
      words[i].end = Number((words[i].start + 0.08).toFixed(3));
    }
  }
  return words;
}

/**
 * Fallback deterministic word timing when only total audio duration is known
 * (e.g. OpenAI TTS fallback). Distributes time proportionally by character
 * length plus tiny pauses after sentence punctuation.
 */
export function estimateWordsAcrossDuration(
  text: string,
  durationSeconds: number,
  startOffsetSec = 0,
): TranscriptWord[] {
  const rawWords = text
    .trim()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (rawWords.length === 0 || durationSeconds <= 0) return [];

  const weights = rawWords.map((w) => {
    const base = Math.max(2, w.replace(/[^a-z0-9]/gi, "").length);
    const pause = /[.!?]$/.test(w) ? 3.5 : /[,;:]$/.test(w) ? 1.5 : 0;
    return base + pause;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const usableDur = Math.max(0.4, durationSeconds - 0.16);
  let cursor = startOffsetSec + 0.06;

  return rawWords.map((word, idx) => {
    const slice = (weights[idx] / totalWeight) * usableDur;
    const start = Number(cursor.toFixed(3));
    const end = Number(Math.max(start + 0.08, cursor + slice * 0.92).toFixed(3));
    cursor += slice;
    return { word, start, end };
  });
}

/**
 * Group word timestamps into sentence-level TranscriptSegments for the NLE
 * timeline and AI director.
 */
export function buildTranscriptFromWords(
  words: TranscriptWord[],
  durationSeconds: number,
  language = "en",
): Transcript {
  const segments: TranscriptSegment[] = [];
  let buf: TranscriptWord[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    segments.push({
      id: segments.length,
      start: buf[0].start,
      end: buf[buf.length - 1].end,
      text: buf.map((w) => w.word).join(" "),
    });
    buf = [];
  };

  for (const w of words) {
    const prev = buf[buf.length - 1];
    if (prev && w.start - prev.end > 0.6) flush();
    buf.push(w);
    if (/[.!?]$/.test(w.word) || buf.length >= 14) flush();
  }
  flush();

  const lastWordEnd = words.length > 0 ? words[words.length - 1].end : 0;
  return {
    text: words.map((w) => w.word).join(" "),
    language,
    durationSeconds: Number(Math.max(durationSeconds, lastWordEnd, 1).toFixed(3)),
    words,
    segments,
  };
}

/**
 * Build a timed Transcript for a Music + On-Screen Text reel (no voiceover).
 * Each scene's on-screen text beat is spread cleanly inside its scene window
 * with small breathing gaps at scene cuts so the caption renderer pops each
 * beat right on cue.
 */
export function beatsToTranscript(
  beats: ReadonlyArray<{ text: string; startSec: number; endSec: number }>,
): Transcript {
  const words: TranscriptWord[] = [];
  const segments: TranscriptSegment[] = [];
  let maxEnd = 0;

  for (const beat of beats) {
    const clean = beat.text.trim();
    const dur = Math.max(0.5, beat.endSec - beat.startSec);
    maxEnd = Math.max(maxEnd, beat.endSec);
    if (!clean) continue;

    // Slight lead-in & tail padding so beats breathe cleanly across visual cuts.
    const padIn = Math.min(0.18, dur * 0.08);
    const padOut = Math.min(0.22, dur * 0.1);
    const innerStart = beat.startSec + padIn;
    const innerDur = Math.max(0.35, dur - padIn - padOut);

    const beatWords = estimateWordsAcrossDuration(clean, innerDur, innerStart);
    if (beatWords.length > 0) {
      words.push(...beatWords);
      segments.push({
        id: segments.length,
        start: Number(beatWords[0].start.toFixed(3)),
        end: Number(beatWords[beatWords.length - 1].end.toFixed(3)),
        text: clean,
      });
    }
  }

  return {
    text: segments.map((s) => s.text).join(" "),
    language: "en",
    durationSeconds: Number(Math.max(maxEnd, 1).toFixed(3)),
    words,
    segments,
  };
}
