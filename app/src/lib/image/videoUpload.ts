import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { addLibraryAsset, libraryDir } from "@/lib/image/library";
import { probe } from "@/lib/video/ffmpeg";
import { checkVideoUpload, VIDEO_CHUNK_MAX_BYTES, type VideoUploadMeta } from "./videoUploadModel";

/**
 * Big videos into the Content Studio library (a finished ad the operator
 * attaches in the Adonis chat, up to 500 MB), in pieces streamed to disk.
 *
 * Why pieces: the middleware runs on every path and buffers each request
 * body for it up to 20 MB (next.config.mjs middlewareClientMaxBodySize);
 * past that the body is cut short. So the browser sends the file in 8 MB
 * pieces, each streamed onto the end of a part file, and the last call turns
 * the part file into a library video. Nothing holds the whole file in
 * memory, a dropped piece is resent from where the server says it got to,
 * and a part file is tied to the business that started it.
 */

const UPLOAD_ID = /^[0-9a-f]{24}$/;
/** Part files nobody finished are swept after a day. */
const STALE_MS = 24 * 60 * 60 * 1000;

export class VideoUploadError extends Error {
  constructor(message: string, readonly status = 400, readonly received?: number) {
    super(message);
  }
}

function uploadsDir(): string {
  const dir = path.join(libraryDir(), ".uploads");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const partPath = (id: string) => path.join(uploadsDir(), `${id}.part`);
const metaPath = (id: string) => path.join(uploadsDir(), `${id}.json`);

function sweepStale(now: number): void {
  try {
    for (const f of fs.readdirSync(uploadsDir())) {
      const p = path.join(uploadsDir(), f);
      if (now - fs.statSync(p).mtimeMs > STALE_MS) fs.rmSync(p, { force: true });
    }
  } catch {
    // best effort
  }
}

function readMeta(tenantId: number, uploadId: string): VideoUploadMeta {
  if (!UPLOAD_ID.test(uploadId)) throw new VideoUploadError("That upload was not found.", 404);
  let meta: VideoUploadMeta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath(uploadId), "utf8")) as VideoUploadMeta;
  } catch {
    throw new VideoUploadError("That upload was not found. Attach the video again.", 404);
  }
  // Another business's upload reads as not found.
  if (meta.tenantId !== tenantId) throw new VideoUploadError("That upload was not found.", 404);
  return meta;
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** How many unfinished uploads one business may have at once. */
export const MAX_OPEN_UPLOADS = 12;

function openUploadsOf(tenantId: number): number {
  let n = 0;
  try {
    for (const f of fs.readdirSync(uploadsDir())) {
      if (!f.endsWith(".json")) continue;
      try {
        if ((JSON.parse(fs.readFileSync(path.join(uploadsDir(), f), "utf8")) as VideoUploadMeta).tenantId === tenantId) n++;
      } catch {
        // a half-written or swept file
      }
    }
  } catch {
    // no folder yet
  }
  return n;
}

/**
 * One piece or finish at a time per upload, in this process: a piece resent
 * while the first is still being written, or a double finish, waits its turn
 * and then sees the file as the first one left it.
 */
const locks = new Map<string, Promise<unknown>>();
function withLock<T>(uploadId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(uploadId) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  locks.set(uploadId, tail);
  void tail.then(() => {
    if (locks.get(uploadId) === tail) locks.delete(uploadId);
  });
  return run;
}

/** Start an upload: checks the type and size, and returns the id the pieces go to. */
export function startVideoUpload(
  tenantId: number,
  input: { name: unknown; type: unknown; size: unknown },
  now = Date.now(),
): { uploadId: string; chunkBytes: number } {
  const checked = checkVideoUpload(input);
  if (!checked.ok) throw new VideoUploadError(checked.error);
  sweepStale(now);
  if (openUploadsOf(tenantId) >= MAX_OPEN_UPLOADS) {
    throw new VideoUploadError(`${MAX_OPEN_UPLOADS} videos are already uploading. Wait for one to finish, then attach this one.`, 429);
  }
  const uploadId = crypto.randomBytes(12).toString("hex");
  const meta: VideoUploadMeta = { tenantId, name: checked.name, type: checked.type, size: checked.size, createdAt: now };
  fs.writeFileSync(partPath(uploadId), Buffer.alloc(0));
  fs.writeFileSync(metaPath(uploadId), JSON.stringify(meta));
  return { uploadId, chunkBytes: checked.chunkBytes };
}

/**
 * Add one piece at `offset`. The offset must be where the server has got to
 * (a resent piece after a dropped connection is told where to carry on, with
 * status 409 and `received`). A piece larger than the limit, or one that
 * would take the file past its declared size, is refused and cut back off.
 */
export function appendVideoChunk(
  tenantId: number,
  uploadId: string,
  offset: number,
  body: ReadableStream<Uint8Array> | Readable | null,
): Promise<{ received: number; size: number }> {
  if (!UPLOAD_ID.test(uploadId)) return Promise.reject(new VideoUploadError("That upload was not found.", 404));
  return withLock(uploadId, () => appendLocked(tenantId, uploadId, offset, body));
}

async function appendLocked(
  tenantId: number,
  uploadId: string,
  offset: number,
  body: ReadableStream<Uint8Array> | Readable | null,
): Promise<{ received: number; size: number }> {
  const meta = readMeta(tenantId, uploadId);
  const file = partPath(uploadId);
  const have = sizeOf(file);
  if (!Number.isInteger(offset) || offset !== have) {
    throw new VideoUploadError(`The upload is at ${have} bytes; send from there.`, 409, have);
  }
  if (!body) throw new VideoUploadError("No video data in that piece.");
  const room = Math.min(VIDEO_CHUNK_MAX_BYTES, meta.size - have);
  let n = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      n += chunk.length;
      if (n > room) return done(new VideoUploadError(n > VIDEO_CHUNK_MAX_BYTES ? "That piece is too large." : "That is more than the video's size."));
      done(null, chunk);
    },
  });
  const source = body instanceof Readable ? body : Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>);
  try {
    await pipeline(source, limit, fs.createWriteStream(file, { flags: "a" }));
  } catch (e) {
    // Leave the part file as it was before this piece.
    try {
      fs.truncateSync(file, have);
    } catch {
      // best effort
    }
    if (e instanceof VideoUploadError) throw e;
    throw new VideoUploadError("The piece did not arrive in full. Send it again.", 409, have);
  }
  fs.utimesSync(metaPath(uploadId), new Date(), new Date());
  return { received: sizeOf(file), size: meta.size };
}

/**
 * Finish: the whole file has arrived, so it becomes a library video (kind
 * "video") under a name made here, never the uploaded one, with its width and
 * height when ffprobe can read them. Returns the library row.
 */
export function finishVideoUpload(
  tenantId: number,
  uploadId: string,
  folderId: number | null = null,
) {
  if (!UPLOAD_ID.test(uploadId)) return Promise.reject(new VideoUploadError("That upload was not found.", 404));
  return withLock(uploadId, () => finishLocked(tenantId, uploadId, folderId));
}

async function finishLocked(
  tenantId: number,
  uploadId: string,
  folderId: number | null,
) {
  // A second finish finds the upload gone: "not found", never a raw file error.
  const meta = readMeta(tenantId, uploadId);
  const part = partPath(uploadId);
  if (!fs.existsSync(part)) throw new VideoUploadError("That upload was not found. Attach the video again.", 404);
  const have = sizeOf(part);
  if (have !== meta.size) throw new VideoUploadError(`The video is not all here yet (${have} of ${meta.size} bytes).`, 409, have);
  const ext = meta.type === "video/quicktime" ? ".mov" : meta.type === "video/webm" ? ".webm" : ".mp4";
  const filename = `vid-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`;
  const dest = path.join(libraryDir(), filename);
  try {
    fs.renameSync(part, dest);
  } catch {
    throw new VideoUploadError("That upload was not found. Attach the video again.", 404);
  }
  fs.rmSync(metaPath(uploadId), { force: true });
  let width: number | null = null;
  let height: number | null = null;
  try {
    const p = await Promise.race([
      probe(dest),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("ffprobe timed out")), 30_000).unref()),
    ]);
    // A phone clip recorded on its side: report it the way it plays.
    const turned = p.rotation === 90 || p.rotation === 270;
    width = turned ? p.height : p.width;
    height = turned ? p.width : p.height;
  } catch {
    // Not readable here; Meta checks it again when an ad uses it.
  }
  return addLibraryAsset({
    filename,
    originalName: meta.name,
    mimeType: meta.type,
    kind: "video",
    sizeBytes: have,
    width,
    height,
    label: null,
    folderId,
  });
}

/** Check whether a chunked upload belongs to this tenant and has all bytes on disk. */
export function hasCompletedStagedVideoUpload(tenantId: number, uploadId: string): boolean {
  try {
    const meta = readMeta(tenantId, uploadId);
    const part = partPath(uploadId);
    return fs.existsSync(part) && sizeOf(part) === meta.size;
  } catch {
    return false;
  }
}

/**
 * Move a completed chunked upload directly into a video project's upload
 * directory (avoiding both the 20 MB middleware body limit and any duplicate
 * copy in the studio's Media Library).
 */
export function consumeStagedVideoUpload(
  tenantId: number,
  uploadId: string,
  destDir: string,
  prefix: "main" | "broll",
): Promise<{
  filename: string;
  fullPath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}> {
  if (!UPLOAD_ID.test(uploadId)) {
    return Promise.reject(new VideoUploadError("That upload was not found.", 404));
  }
  return withLock(uploadId, async () => {
    const meta = readMeta(tenantId, uploadId);
    const part = partPath(uploadId);
    if (!fs.existsSync(part)) {
      throw new VideoUploadError("That upload was not found. Upload the video again.", 404);
    }
    const have = sizeOf(part);
    if (have !== meta.size) {
      throw new VideoUploadError(
        `The video is not all here yet (${have} of ${meta.size} bytes).`,
        409,
        have,
      );
    }
    const ext =
      meta.type === "video/quicktime"
        ? ".mov"
        : meta.type === "video/webm"
          ? ".webm"
          : ".mp4";
    const filename = `${prefix}-${crypto.randomBytes(4).toString("hex")}${ext}`;
    const dest = path.join(destDir, filename);
    try {
      fs.renameSync(part, dest);
    } catch {
      fs.copyFileSync(part, dest);
      fs.rmSync(part, { force: true });
    }
    fs.rmSync(metaPath(uploadId), { force: true });
    return {
      filename,
      fullPath: dest,
      originalName: meta.name,
      mimeType: meta.type,
      sizeBytes: have,
    };
  });
}
