import "server-only";

import fs from "node:fs";
import { Readable } from "node:stream";

import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";

/**
 * Shared HTTP Byte-Range streaming response helper for media and file-serve
 * routes. Streams via fs.createReadStream (never buffering large videos in
 * memory), supports 200 / 206 / 416 per RFC 9110, and ALWAYS attaches
 * mediaSecurityHeaders() on every response status (200, 206, and 416).
 */

export type ParsedByteRange =
  | { kind: "range"; start: number; end: number }
  | { kind: "unsatisfiable" }
  | { kind: "ignored" };

/**
 * Parse a single HTTP `Range` header value against a file of `totalSize` bytes.
 *
 * - Non-bytes units or syntactically malformed headers return `{ kind: "ignored" }`
 *   (caller serves the full 200 response).
 * - Syntactically valid byte ranges that cannot be satisfied (`totalSize === 0`,
 *   `start >= totalSize`, `end < start`, or suffix length 0) return
 *   `{ kind: "unsatisfiable" }` (caller responds with 416).
 * - Satisfiable ranges clamp `end` to `totalSize - 1` per RFC 9110 Section 14.1.2.
 */
export function parseByteRange(rangeHeader: string, totalSize: number): ParsedByteRange {
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bytes=")) {
    return { kind: "ignored" };
  }
  const spec = trimmed.slice(6).trim();
  // Multiple ranges (e.g. "0-10, 20-30") are not served as multipart; fall back to 200.
  if (!spec || spec.includes(",")) {
    return { kind: "ignored" };
  }

  const m = /^(\d*)-(\d*)$/.exec(spec);
  if (!m) {
    return { kind: "ignored" };
  }

  const rawStart = m[1];
  const rawEnd = m[2];
  if (!rawStart && !rawEnd) {
    return { kind: "ignored" };
  }

  if (totalSize <= 0) {
    return { kind: "unsatisfiable" };
  }

  // Suffix range: bytes=-<suffixLength>
  if (!rawStart) {
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, totalSize - suffixLength);
    return { kind: "range", start, end: totalSize - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return { kind: "unsatisfiable" };
  }

  if (!rawEnd) {
    return { kind: "range", start, end: totalSize - 1 };
  }

  const parsedEnd = Number(rawEnd);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) {
    return { kind: "unsatisfiable" };
  }

  const end = Math.min(parsedEnd, totalSize - 1);
  return { kind: "range", start, end };
}

export interface MediaRangeResponseOpts {
  contentType: string;
  /** Optional Content-Disposition header value (e.g. 'inline' or 'attachment; filename="a.zip"'). */
  contentDisposition?: string | null;
  /** Cache-Control header value. Defaults to "private, max-age=300". */
  cacheControl?: string;
  /** Whether to accept and advertise HTTP Byte-Range requests. Defaults to true. */
  allowRange?: boolean;
  /** Optional extra headers merged before mediaSecurityHeaders(). */
  extraHeaders?: Record<string, string>;
}

function streamFileSlice(
  filePath: string,
  start: number,
  end: number,
): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(filePath, { start, end });
  return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
}

/**
 * Stream a verified file on disk as a 200, 206 Partial Content, or 416 Range Not
 * Satisfiable Response with mediaSecurityHeaders() unconditionally applied.
 */
export function streamMediaRangeResponse(
  req: Request,
  filePath: string,
  opts: MediaRangeResponseOpts,
): Response {
  const size = fs.statSync(filePath).size;
  const allowRange = opts.allowRange !== false;
  const cacheControl = opts.cacheControl ?? "private, max-age=300";

  const commonHeaders: Record<string, string> = {
    ...(opts.extraHeaders ?? {}),
    "Content-Type": opts.contentType,
    "Cache-Control": cacheControl,
    ...(allowRange ? { "Accept-Ranges": "bytes" } : {}),
    ...(opts.contentDisposition ? { "Content-Disposition": opts.contentDisposition } : {}),
    ...mediaSecurityHeaders(),
  };

  const rangeHeader = allowRange ? req.headers.get("range") : null;
  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, size);
    if (parsed.kind === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${size}`,
          "Accept-Ranges": "bytes",
          ...mediaSecurityHeaders(),
        },
      });
    }
    if (parsed.kind === "range") {
      const chunkLength = parsed.end - parsed.start + 1;
      return new Response(streamFileSlice(filePath, parsed.start, parsed.end), {
        status: 206,
        headers: {
          ...commonHeaders,
          "Content-Range": `bytes ${parsed.start}-${parsed.end}/${size}`,
          "Content-Length": String(chunkLength),
          ...mediaSecurityHeaders(),
        },
      });
    }
  }

  if (size === 0) {
    return new Response(new Uint8Array(0), {
      status: 200,
      headers: {
        ...commonHeaders,
        "Content-Length": "0",
        ...mediaSecurityHeaders(),
      },
    });
  }

  return new Response(streamFileSlice(filePath, 0, size - 1), {
    status: 200,
    headers: {
      ...commonHeaders,
      "Content-Length": String(size),
      ...mediaSecurityHeaders(),
    },
  });
}
