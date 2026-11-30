/**
 * Pure rules for sending a video ad to Meta (lib/ads/service.ts): when to use
 * the resumable upload, how to read Meta's video status, and which of an
 * existing ad's tracking specs a new ad may copy. No I/O, so tests pin them.
 */

/** Above this, the video goes up in Meta's resumable pieces instead of by a link Meta fetches. */
export const RESUMABLE_MIN_BYTES = 50 * 1024 * 1024;
/** The largest window Meta may ask for in one transfer that is read into memory. */
export const MAX_TRANSFER_BYTES = 64 * 1024 * 1024;

type Phase = { status?: string; errors?: Array<{ code?: number; message?: string }> } | undefined;

export interface MetaVideoStatus {
  video_status?: string;
  uploading_phase?: Phase;
  processing_phase?: Phase;
}

export type VideoVerdict = { state: "ready" } | { state: "wait" } | { state: "failed"; reason: string };

const FAILED = new Set(["error", "expired", "upload_failed"]);

/**
 * Meta's status for an uploaded video: ready, still working, or refused with
 * Meta's own words. A phase that reports an error is a refusal even while the
 * overall status still says processing.
 */
export function videoStatusVerdict(s: MetaVideoStatus | null | undefined): VideoVerdict {
  const phases: Array<[string, Phase]> = [
    ["upload", s?.uploading_phase],
    ["processing", s?.processing_phase],
  ];
  for (const [name, p] of phases) {
    const msg = (p?.errors ?? []).map((e) => e?.message).filter(Boolean).join(" ");
    if (msg || p?.status === "error") return { state: "failed", reason: msg || `Meta reported an error in the ${name} step.` };
  }
  const v = s?.video_status ?? "";
  if (v === "ready") return { state: "ready" };
  if (FAILED.has(v)) return { state: "failed", reason: v === "expired" ? "The upload expired before Meta finished it." : v === "upload_failed" ? "The upload did not reach Meta in full." : "Meta could not process it." };
  return { state: "wait" };
}

type TrackingSpec = Record<string, unknown>;

/**
 * The tracking specs a new ad copies from an existing one: only the Pixel or
 * dataset (conversion) entries. Ads Manager also adds post and Page
 * engagement entries that name the old ad's own post; those belong to that
 * ad. Null when nothing is left, so the ad is sent without tracking_specs.
 */
export function pixelTrackingSpecs(specs: unknown): TrackingSpec[] | null {
  if (!Array.isArray(specs)) return null;
  const kept = specs.filter((s): s is TrackingSpec => {
    if (!s || typeof s !== "object") return false;
    const o = s as TrackingSpec;
    const types = Array.isArray(o["action.type"]) ? (o["action.type"] as unknown[]).map(String) : [];
    return types.includes("offsite_conversion") || "fb_pixel" in o || "dataset" in o;
  });
  return kept.length ? kept : null;
}

/** Meta's next window in a resumable upload, or done when start meets end. */
export function transferWindow(r: { start_offset?: string | number; end_offset?: string | number }, size: number): { done: true } | { done: false; start: number; end: number } | { error: string } {
  const start = Number(r.start_offset);
  const end = Number(r.end_offset);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > size) return { error: "Meta answered the upload with offsets that do not fit the file." };
  if (start === end) return { done: true };
  if (end - start > MAX_TRANSFER_BYTES) return { error: "Meta asked for a larger piece of the video than can be sent at once." };
  return { done: false, start, end };
}
