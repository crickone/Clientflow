import { VIDEO_CHUNK_BYTES, videoTypeOf } from "./videoUploadModel";

export interface UploadedLibraryAsset {
  id: number;
  filename: string;
  originalName: string;
  kind: string;
}

type Json = { ok?: boolean; error?: string; uploadId?: string; chunkBytes?: number; received?: number; assets?: UploadedLibraryAsset[] };

/**
 * Send a video to the Content Studio library in pieces (browser side of
 * lib/image/videoUpload.ts), so a finished ad of a few hundred MB gets
 * through. A piece that fails is sent again from where the server got to,
 * up to three times. Resolves to the new library row; throws a readable
 * message.
 */
export async function uploadVideoToLibrary(file: File, onProgress?: (fraction: number) => void): Promise<UploadedLibraryAsset> {
  const type = videoTypeOf(file);
  if (!type) throw new Error("Videos must be MP4, MOV or WebM.");
  const start = await fetch("/api/content-studio/video-uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: file.name, type, size: file.size }),
  });
  const s = (await start.json().catch(() => ({}))) as Json;
  if (!start.ok || !s.ok || !s.uploadId) throw new Error(s.error || "Could not start the upload.");
  const base = `/api/content-studio/video-uploads/${encodeURIComponent(s.uploadId)}`;
  const piece = s.chunkBytes && s.chunkBytes > 0 ? s.chunkBytes : VIDEO_CHUNK_BYTES;

  let offset = 0;
  let failures = 0;
  while (offset < file.size) {
    const end = Math.min(file.size, offset + piece);
    let res: Response | null = null;
    let j: Json = {};
    try {
      res = await fetch(`${base}?offset=${offset}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(offset, end),
      });
      j = (await res.json().catch(() => ({}))) as Json;
    } catch {
      res = null;
    }
    if (res?.ok && j.ok && typeof j.received === "number") {
      offset = j.received;
      failures = 0;
      onProgress?.(offset / file.size);
      continue;
    }
    // The server says where it got to: carry on from there.
    if (res?.status === 409 && typeof j.received === "number") offset = j.received;
    else if (res && res.status !== 409 && res.status < 500) throw new Error(j.error || "The upload was refused.");
    if (++failures > 3) throw new Error(j.error || "The upload kept failing. Check the connection and try again.");
  }

  const done = await fetch(base, { method: "POST" });
  const d = (await done.json().catch(() => ({}))) as Json;
  if (!done.ok || !d.ok || !d.assets?.[0]) throw new Error(d.error || "Could not finish the upload.");
  return d.assets[0];
}
