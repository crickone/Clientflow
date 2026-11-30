/**
 * The line a chat message carries for each file the operator attached, which
 * is how Adonis learns the library id it can act on:
 *
 *   [Attached to the library: "black-friday.mp4" — video #12]
 *
 * The kind is the library's (image, video or file). Adonis's instructions
 * (specialists/orchestrator.ts) say what to do with each: a video id goes
 * straight into a video ad (creative.source "library_video", videoAssetId).
 */
export function attachmentLine(a: { name: string; kind: string; id: number }): string {
  const name = String(a.name ?? "").replace(/["\r\n\]]/g, " ").trim() || "attachment";
  return `[Attached to the library: "${name}" — ${a.kind} #${a.id}]`;
}
