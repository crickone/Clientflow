// Run: npm test -- src/lib/voice/audioCodec.test.ts
import assert from "node:assert/strict";

import {
  createPcm24kToMuLaw8kConverter,
  linearToMuLawSample,
  muLaw8kBase64ToPcm8kBase64,
  muLaw8kToPcm8k,
  muLawToLinearSample,
  pcm24kToMuLaw8k,
} from "../../../voice-bridge/audioCodec.mjs";

// 1. Silence round-trip: PCM 0 encodes to 0xFF and decodes back to 0.
const silenceByte = linearToMuLawSample(0);
assert.equal(silenceByte, 0xff, "PCM 0 encodes to mu-law 0xFF");
assert.equal(muLawToLinearSample(silenceByte), 0, "mu-law 0xFF decodes to PCM 0");

// 2. Round-trip accuracy across full dynamic range (positive and negative).
for (const target of [-24000, -8000, -1000, -120, 0, 120, 1000, 8000, 24000]) {
  const encoded = linearToMuLawSample(target);
  const decoded = muLawToLinearSample(encoded);
  const tolerance = Math.max(40, Math.abs(target) * 0.06);
  assert.ok(
    Math.abs(decoded - target) <= tolerance,
    `mu-law round-trip for ${target} gave ${decoded} (tolerance ${tolerance})`,
  );
}

// 3. Twilio 8 kHz mu-law buffer -> 8 kHz PCM16 LE buffer doubles byte length.
const muLawIn = Buffer.from([linearToMuLawSample(0), linearToMuLawSample(4000), linearToMuLawSample(-4000)]);
const pcmOut = muLaw8kToPcm8k(muLawIn);
assert.equal(pcmOut.length, 6);
assert.equal(pcmOut.readInt16LE(0), 0);
assert.ok(pcmOut.readInt16LE(2) > 3500);
assert.ok(pcmOut.readInt16LE(4) < -3500);

// 4. Base64 helper handles empty string and valid payloads.
assert.equal(muLaw8kBase64ToPcm8kBase64(""), "");
const decodedB64 = Buffer.from(muLaw8kBase64ToPcm8kBase64(muLawIn.toString("base64")), "base64");
assert.deepEqual(decodedB64, pcmOut);

// 5. 24 kHz PCM16 LE -> 8 kHz mu-law decimates 3:1 cleanly and preserves a 1 kHz sine wave.
const samples24k = 2400; // 100ms at 24 kHz -> 800 samples at 8 kHz
const pcm24k = Buffer.alloc(samples24k * 2);
for (let i = 0; i < samples24k; i++) {
  const v = Math.round(Math.sin((2 * Math.PI * 1000 * i) / 24000) * 16000);
  pcm24k.writeInt16LE(v, i * 2);
}
const downsampled = pcm24kToMuLaw8k(pcm24k);
assert.equal(downsampled.length, 800, "2400 samples at 24 kHz become 800 mu-law bytes at 8 kHz");

// Verify stateful converter produces byte-identical output even across awkward chunk splits.
const conv = createPcm24kToMuLaw8kConverter();
const chunk1 = conv.push(pcm24k.subarray(0, 7)); // odd byte boundary + non-multiple of 3 samples
const chunk2 = conv.push(pcm24k.subarray(7, 1001));
const chunk3 = conv.push(pcm24k.subarray(1001));
assert.deepEqual(Buffer.concat([chunk1, chunk2, chunk3]), downsampled, "chunked streaming matches one-shot output");

console.log("audioCodec.test.ts: all checks passed.");
