/**
 * Pure-JS ITU-T G.711 mu-law <-> linear PCM16 codec and 24 kHz -> 8 kHz
 * telephony downsampler for bridging Twilio Media Streams and Gemini 4 Live.
 *
 * Twilio Media Streams sends/receives 8 kHz mono G.711 mu-law (1 byte/sample).
 * Gemini 4 Live accepts native 8 kHz mono PCM16 LE (`audio/pcm;rate=8000`)
 * with upgraded telephony VAD, and outputs 24 kHz mono PCM16 LE (2 bytes/sample).
 * Zero native dependencies.
 */

const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32635;

/** Precomputed 256-entry ITU-T G.711 mu-law -> signed 16-bit PCM table. */
const MULAW_DECODE_TABLE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + MULAW_BIAS) << exponent;
  sample -= MULAW_BIAS;
  MULAW_DECODE_TABLE[i] = sign ? -sample : sample;
}

/** Decode one 8-bit mu-law byte into a signed 16-bit linear PCM sample. */
export function muLawToLinearSample(byte) {
  return MULAW_DECODE_TABLE[byte & 0xff];
}

/** Encode one signed 16-bit linear PCM sample into an 8-bit mu-law byte. */
export function linearToMuLawSample(sample) {
  let sign = 0;
  let pcm = sample | 0;
  if (pcm < 0) {
    sign = 0x80;
    pcm = -pcm;
  }
  if (pcm > MULAW_CLIP) pcm = MULAW_CLIP;
  pcm += MULAW_BIAS;
  let exponent = 7;
  for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; exponent--, expMask >>= 1) {
    // find highest set bit
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

/**
 * Decode a Buffer of 8 kHz G.711 mu-law bytes from Twilio into a Buffer of
 * 8 kHz signed 16-bit little-endian PCM bytes for Gemini 4 Live's telephony VAD.
 */
export function muLaw8kToPcm8k(muLawBuf) {
  const out = Buffer.allocUnsafe(muLawBuf.length * 2);
  for (let i = 0; i < muLawBuf.length; i++) {
    out.writeInt16LE(MULAW_DECODE_TABLE[muLawBuf[i]], i * 2);
  }
  return out;
}

/** Decode a base64 Twilio mu-law payload into a base64 8 kHz PCM16 LE payload. */
export function muLaw8kBase64ToPcm8kBase64(muLawBase64) {
  if (!muLawBase64) return "";
  return muLaw8kToPcm8k(Buffer.from(muLawBase64, "base64")).toString("base64");
}

/**
 * Stateful 24 kHz mono PCM16 LE -> 8 kHz G.711 mu-law converter.
 * Keeps up to 2 leftover samples between chunks so arbitrary packet sizes
 * never drift in phase or drop samples. Uses a 3-tap boxcar average before
 * 3:1 decimation to reduce high-frequency aliasing.
 */
export function createPcm24kToMuLaw8kConverter() {
  let carry = [];
  let oddByte = null;

  return {
    push(pcm24kBuf) {
      if (!pcm24kBuf || pcm24kBuf.length === 0) return Buffer.alloc(0);
      let input = pcm24kBuf;
      if (oddByte !== null) {
        input = Buffer.concat([Buffer.from([oddByte]), pcm24kBuf]);
        oddByte = null;
      }
      if (input.length % 2 === 1) {
        oddByte = input[input.length - 1];
        input = input.subarray(0, input.length - 1);
      }

      const sampleCount = input.length >> 1;
      const totalSamples = carry.length + sampleCount;
      const outFrames = Math.floor(totalSamples / 3);
      const out = Buffer.allocUnsafe(outFrames);

      const getSample = (idx) => {
        if (idx < carry.length) return carry[idx];
        return input.readInt16LE((idx - carry.length) * 2);
      };

      for (let f = 0; f < outFrames; f++) {
        const base = f * 3;
        const avg = Math.round((getSample(base) + getSample(base + 1) + getSample(base + 2)) / 3);
        out[f] = linearToMuLawSample(avg);
      }

      const remainderStart = outFrames * 3;
      const nextCarry = [];
      for (let i = remainderStart; i < totalSamples; i++) {
        nextCarry.push(getSample(i));
      }
      carry = nextCarry;
      return out;
    },
    reset() {
      carry = [];
      oddByte = null;
    },
  };
}

/** One-shot stateless helper for converting 24 kHz PCM16 LE buffer to 8 kHz mu-law. */
export function pcm24kToMuLaw8k(pcm24kBuf) {
  return createPcm24kToMuLaw8kConverter().push(pcm24kBuf);
}
