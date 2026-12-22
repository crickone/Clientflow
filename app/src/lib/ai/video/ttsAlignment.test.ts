// Run: npm test -- src/lib/ai/video/ttsAlignment.test.ts
import assert from "node:assert/strict";

import {
  alignmentToTranscriptWords,
  beatsToTranscript,
  buildTranscriptFromWords,
  defaultVoicePresetForVenue,
  estimateWordsAcrossDuration,
  findVoicePreset,
} from "./ttsAlignment";

// 1. Character alignment -> word timestamps
{
  const chars = "Hello world!".split("");
  const starts = [0.0, 0.05, 0.1, 0.15, 0.2, 0.28, 0.32, 0.38, 0.44, 0.5, 0.56, 0.62];
  const ends =   [0.05, 0.1, 0.15, 0.2, 0.27, 0.32, 0.38, 0.44, 0.5, 0.56, 0.62, 0.72];
  const words = alignmentToTranscriptWords(chars, starts, ends);
  assert.equal(words.length, 2);
  assert.deepEqual(words[0], { word: "Hello", start: 0, end: 0.27 });
  assert.deepEqual(words[1], { word: "world!", start: 0.32, end: 0.72 });

  const transcript = buildTranscriptFromWords(words, 1.5);
  assert.equal(transcript.text, "Hello world!");
  assert.equal(transcript.segments.length, 1);
  assert.equal(transcript.durationSeconds, 1.5);
}

// 2. Fallback duration estimator keeps words strictly ordered
{
  const words = estimateWordsAcrossDuration(
    "Pressurised oxygen dissolves deeper into plasma. Recovery feels calmer.",
    6.0,
  );
  assert.equal(words.length, 9);
  for (let i = 1; i < words.length; i++) {
    assert.ok(words[i].start >= words[i - 1].end - 0.001, "monotonic words");
  }
  assert.ok(words[words.length - 1].end <= 6.0);
}

// 3. Music + text beat transcript builder aligns every beat inside its scene window
{
  const t = beatsToTranscript([
    { text: "Cold plunge timing matters.", startSec: 0, endSec: 3.0 },
    { text: "Wait after strength sessions.", startSec: 3.0, endSec: 6.5 },
  ]);
  assert.equal(t.segments.length, 2);
  assert.equal(t.durationSeconds, 6.5);
  assert.ok(t.segments[0].start >= 0 && t.segments[0].end <= 3.0);
  assert.ok(t.segments[1].start >= 3.0 && t.segments[1].end <= 6.5);
}

// 4. Venue defaults & preset lookup
{
  assert.equal(defaultVoicePresetForVenue("gym"), "confident_male");
  assert.equal(defaultVoicePresetForVenue("clinic"), "calm_female");
  assert.equal(findVoicePreset("unknown").id, "calm_female");
  assert.equal(findVoicePreset("friendly_male").id, "friendly_male");
}

console.log("ai/video/ttsAlignment.test.ts: all assertions passed");
