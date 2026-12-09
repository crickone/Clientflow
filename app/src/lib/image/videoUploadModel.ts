/**
 * The rules for a video sent to the library in pieces (lib/image/videoUpload.ts):
 * which types, how big, how big a piece. Pure, shared by the browser (which
 * splits the file) and the server (which checks it).
 */

/** The largest video the library takes: a finished ad, not raw footage. */
export const VIDEO_MAX_BYTES = 500 * 1024 * 1024;
/** What the browser sends per piece: well under the middleware's 20 MB body buffer. */
export const VIDEO_CHUNK_BYTES = 8 * 1024 * 1024;
/** What the server takes per piece. */
export const VIDEO_CHUNK_MAX_BYTES = 10 * 1024 * 1024;

export const VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "MP4",
  "video/quicktime": "MOV",
  "video/webm": "WebM",
};

/** The type to use for a file whose browser gave none, from its name. */
export function videoTypeOf(file: { type?: string | null; name?: string | null }): string | null {
  const t = (file.type || "").toLowerCase();
  if (t in VIDEO_TYPES) return t;
  if (t === "video/x-m4v") return "video/mp4";
  if (t) return null;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name || "")?.[1]?.toLowerCase();
  return ext === "mp4" || ext === "m4v" ? "video/mp4" : ext === "mov" ? "video/quicktime" : ext === "webm" ? "video/webm" : null;
}

export interface VideoUploadMeta {
  tenantId: number;
  name: string;
  type: string;
  size: number;
  createdAt: number;
}

export type CheckedVideoUpload =
  | { ok: true; name: string; type: string; size: number; chunkBytes: number }
  | { ok: false; error: string };

export function checkVideoUpload(input: { name: unknown; type: unknown; size: unknown }): CheckedVideoUpload {
  const name = String(input.name ?? "").replace(/[\r\n\t]/g, " ").trim().slice(0, 200) || "Video";
  const type = String(input.type ?? "").toLowerCase();
  if (!(type in VIDEO_TYPES)) return { ok: false, error: "Videos must be MP4, MOV or WebM." };
  const size = Number(input.size);
  if (!Number.isInteger(size) || size <= 0) return { ok: false, error: "That video is empty." };
  if (size > VIDEO_MAX_BYTES) return { ok: false, error: `That video is ${Math.round(size / 1024 / 1024)} MB. The limit is ${VIDEO_MAX_BYTES / 1024 / 1024} MB.` };
  return { ok: true, name, type, size, chunkBytes: VIDEO_CHUNK_BYTES };
}
