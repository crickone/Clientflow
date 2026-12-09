import type { Transcript, TranscriptSegment, TranscriptWord } from "@/lib/ai/transcribe";

export interface ScribeWordToken {
  text?: string;
  start?: number;
  end?: number;
  type?: string;
}

export interface ScribeResponse {
  text?: string;
  language_code?: string;
  words?: ScribeWordToken[];
}

const MAX_KEYTERMS = 95;
const MAX_TERM_LEN = 48;
const SENTENCE_END_RE = /[.!?]["'\u201d\u2019)\]]*$/;
const PAUSE_SPLIT_SEC = 0.75;

function cleanTerm(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, " ") // strip "(30 min)" duration suffixes
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract up to ~95 context-aware keyterms (<=48 chars each) from the current
 * studio's business profile and service list so ElevenLabs Scribe v2 (and
 * Whisper fallback prompt) nail local place names, business names, and
 * treatment acronyms (e.g. "Ard Gaoithe Business Park", "Clonmel", "HIFEM").
 */
export function buildTenantKeyterms(input: {
  businessName?: string | null;
  location?: string | null;
  brief?: string | null;
  therapyNames?: string[];
}): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];

  function push(raw: string | null | undefined) {
    if (!raw || terms.length >= MAX_KEYTERMS) return;
    const t = cleanTerm(raw);
    if (t.length < 2 || t.length > MAX_TERM_LEN) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(t);
  }

  // 1) Business name (+ "&" / "and" variant)
  if (input.businessName) {
    push(input.businessName);
    if (input.businessName.includes("&")) {
      push(input.businessName.replace(/&/g, "and"));
    }
  }

  // 2) Address / town parts (comma-separated: e.g. "Ard Gaoithe Business Park", "Clonmel", "Co. Tipperary")
  if (input.location) {
    for (const part of input.location.split(/[,|\n]+/)) {
      const p = part.trim();
      if (!p || /^unit\s+\d+/i.test(p) || /^[A-Z]\d{2}\s?[A-Z0-9]{4}$/i.test(p)) continue;
      push(p);
      // Also strip "Co. " prefix so county name stands on its own.
      if (/^co\.?\s+/i.test(p)) {
        push(p.replace(/^co\.?\s+/i, ""));
      }
    }
  }

  // 3) Every service / therapy offered by the studio + short acronym prefix
  for (const name of input.therapyNames ?? []) {
    const cleaned = cleanTerm(name);
    push(cleaned);
    // Extract standalone acronyms or distinctive first words (e.g. "HIFEM", "HBOT", "PEMF")
    const acronym = cleaned.match(/\b[A-Z]{3,6}\b/g);
    if (acronym) {
      for (const a of acronym) push(a);
    }
    if (/therapy$/i.test(cleaned)) {
      push(cleaned.replace(/\s+therapy$/i, ""));
    }
  }

  // 4) High-signal acronyms & capitalized multi-word phrases from brief (e.g. "Optimal Health & Recovery", "Hyperbaric Oxygen")
  if (input.brief) {
    const briefAcronyms = input.brief.match(/\b[A-Z]{3,6}\b/g) ?? [];
    for (const a of briefAcronyms) {
      if (a === "THE" || a === "AND" || a === "FOR" || a === "NOT" || a === "YOU") continue;
      push(a);
    }
    const namedPhrases =
      input.brief.match(/\b[A-Z][a-z]+(?:\s+(?:&|and)\s+[A-Z][a-z]+|\s+[A-Z][a-z]+){1,3}\b/g) ?? [];
    for (const phrase of namedPhrases) {
      push(phrase);
    }
    // Common wellness/clinic/gym terms if referenced in brief
    for (const known of [
      "Hyperbaric Oxygen",
      "Advanced Infrared",
      "Advanced HIFEM",
      "PEMF",
      "HBOT",
      "HIFEM",
      "Red Light Therapy",
      "Lymphatic Drainage",
      "Deep Tissue Massage",
      "Swedish Massage",
      "Reflexology",
      "Hyrox",
      "Reformer Pilates",
    ]) {
      if (input.brief.toLowerCase().includes(known.toLowerCase().split(" ")[0])) {
        push(known);
      }
    }
  }

  return terms;
}

/**
 * Convert ElevenLabs Scribe v2's flat token stream (`type: "word" | "spacing" | "audio_event"`)
 * into our canonical `Transcript` with clean word timings and natural sentence segments.
 */
export function normalizeScribeResponse(
  raw: ScribeResponse,
  fallbackDurationSec = 0,
): Transcript {
  const words: TranscriptWord[] = [];

  for (const tok of raw.words ?? []) {
    if (tok.type && tok.type !== "word") continue;
    const w = (tok.text ?? "").trim();
    if (!w) continue;
    const start = typeof tok.start === "number" && Number.isFinite(tok.start) ? tok.start : 0;
    const end =
      typeof tok.end === "number" && Number.isFinite(tok.end)
        ? Math.max(start, tok.end)
        : start + 0.1;
    words.push({
      word: w,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
    });
  }

  // Group words into sentence-level segments breaking on terminal punctuation
  // (. ? !) or noticeable speech pauses (>= 0.75s).
  const segments: TranscriptSegment[] = [];
  let buf: TranscriptWord[] = [];

  function flush() {
    if (buf.length === 0) return;
    segments.push({
      id: segments.length,
      start: buf[0].start,
      end: buf[buf.length - 1].end,
      text: buf.map((w) => w.word).join(" "),
    });
    buf = [];
  }

  for (const w of words) {
    const prev = buf[buf.length - 1];
    if (prev && w.start - prev.end >= PAUSE_SPLIT_SEC) {
      flush();
    }
    buf.push(w);
    if (SENTENCE_END_RE.test(w.word)) {
      flush();
    }
  }
  flush();

  const lastWordEnd = words.length > 0 ? words[words.length - 1].end : 0;
  const durationSeconds = Math.max(fallbackDurationSec, lastWordEnd);
  const text =
    (raw.text ?? "").trim() || segments.map((s) => s.text).join(" ");

  return {
    language: (raw.language_code || "en").slice(0, 12),
    durationSeconds: Number(durationSeconds.toFixed(3)),
    text,
    words,
    segments,
  };
}
