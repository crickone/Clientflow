export function muLawToLinearSample(byte: number): number;
export function linearToMuLawSample(sample: number): number;
export function muLaw8kToPcm8k(muLawBuf: Buffer): Buffer;
export function muLaw8kBase64ToPcm8kBase64(muLawBase64: string): string;
export function createPcm24kToMuLaw8kConverter(): {
  push(pcm24kBuf: Buffer): Buffer;
  reset(): void;
};
export function pcm24kToMuLaw8k(pcm24kBuf: Buffer): Buffer;
