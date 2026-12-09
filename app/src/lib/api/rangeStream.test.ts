// Run: npm test -- src/lib/api/rangeStream.test.ts
//
// Verifies shared HTTP Byte-Range streaming:
// - parseByteRange for valid ranges, open-ended, suffix, clamped end, empty
//   file, unsatisfiable ranges, and ignored/malformed ranges.
// - streamMediaRangeResponse 200, 206, and 416 responses, exact byte slices,
//   Content-Disposition handling, and unconditional mediaSecurityHeaders() on
//   ALL statuses (including 416).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseByteRange, streamMediaRangeResponse } from "@/lib/api/rangeStream";

function assertSecurityHeaders(res: Response, context: string) {
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.ok(
    /default-src\s+'none'/.test(csp) && /(^|;)\s*sandbox(\s|;|$)/.test(csp),
    `${context}: CSP sandbox header present`,
  );
  assert.equal(
    res.headers.get("x-content-type-options"),
    "nosniff",
    `${context}: X-Content-Type-Options nosniff present`,
  );
}

(async () => {
  // 1. Pure parseByteRange checks
  assert.deepEqual(parseByteRange("bytes=0-9", 100), { kind: "range", start: 0, end: 9 });
  assert.deepEqual(parseByteRange("bytes=90-", 100), { kind: "range", start: 90, end: 99 });
  assert.deepEqual(parseByteRange("bytes=-10", 100), { kind: "range", start: 90, end: 99 });
  assert.deepEqual(parseByteRange("bytes=-500", 100), { kind: "range", start: 0, end: 99 });
  assert.deepEqual(parseByteRange("bytes=50-9999", 100), { kind: "range", start: 50, end: 99 });
  assert.deepEqual(parseByteRange("bytes=100-110", 100), { kind: "unsatisfiable" });
  assert.deepEqual(parseByteRange("bytes=50-10", 100), { kind: "unsatisfiable" });
  assert.deepEqual(parseByteRange("bytes=-0", 100), { kind: "unsatisfiable" });
  assert.deepEqual(parseByteRange("bytes=0-0", 0), { kind: "unsatisfiable" });
  assert.deepEqual(parseByteRange("items=0-9", 100), { kind: "ignored" });
  assert.deepEqual(parseByteRange("bytes=-", 100), { kind: "ignored" });
  assert.deepEqual(parseByteRange("bytes=abc-def", 100), { kind: "ignored" });
  assert.deepEqual(parseByteRange("bytes=0-5, 10-15", 100), { kind: "ignored" });

  // 2. streamMediaRangeResponse against real files on disk
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "range-stream-test-"));
  const mediaFile = path.join(tmpDir, "clip.mp4");
  const emptyFile = path.join(tmpDir, "empty.bin");
  const payload = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"); // 36 bytes
  fs.writeFileSync(mediaFile, payload);
  fs.writeFileSync(emptyFile, Buffer.alloc(0));

  try {
    // 2a. Full 200 OK (no Range header)
    const res200 = streamMediaRangeResponse(
      new Request("https://app.test/media/clip.mp4"),
      mediaFile,
      {
        contentType: "video/mp4",
        contentDisposition: "inline",
        cacheControl: "private, max-age=300",
      },
    );
    assert.equal(res200.status, 200);
    assert.equal(res200.headers.get("content-type"), "video/mp4");
    assert.equal(res200.headers.get("content-length"), String(payload.length));
    assert.equal(res200.headers.get("accept-ranges"), "bytes");
    assert.equal(res200.headers.get("content-disposition"), "inline");
    assert.equal(res200.headers.get("cache-control"), "private, max-age=300");
    assertSecurityHeaders(res200, "200 full stream");
    const body200 = Buffer.from(await res200.arrayBuffer());
    assert.ok(body200.equals(payload), "200 body matches entire file");

    // 2b. 206 Partial Content (explicit start-end)
    const res206 = streamMediaRangeResponse(
      new Request("https://app.test/media/clip.mp4", {
        headers: { Range: "bytes=10-19" },
      }),
      mediaFile,
      {
        contentType: "video/mp4",
        contentDisposition: "inline",
      },
    );
    assert.equal(res206.status, 206);
    assert.equal(res206.headers.get("content-range"), "bytes 10-19/36");
    assert.equal(res206.headers.get("content-length"), "10");
    assert.equal(res206.headers.get("accept-ranges"), "bytes");
    assertSecurityHeaders(res206, "206 partial stream");
    const body206 = Buffer.from(await res206.arrayBuffer());
    assert.equal(body206.toString("utf8"), "ABCDEFGHIJ");

    // 2c. 206 Partial Content (suffix range)
    const resSuffix = streamMediaRangeResponse(
      new Request("https://app.test/media/clip.mp4", {
        headers: { Range: "bytes=-6" },
      }),
      mediaFile,
      { contentType: "video/mp4" },
    );
    assert.equal(resSuffix.status, 206);
    assert.equal(resSuffix.headers.get("content-range"), "bytes 30-35/36");
    assert.equal(resSuffix.headers.get("content-length"), "6");
    assertSecurityHeaders(resSuffix, "206 suffix stream");
    assert.equal(Buffer.from(await resSuffix.arrayBuffer()).toString("utf8"), "UVWXYZ");

    // 2d. 416 Range Not Satisfiable MUST still carry mediaSecurityHeaders()
    const res416 = streamMediaRangeResponse(
      new Request("https://app.test/media/clip.mp4", {
        headers: { Range: "bytes=999-1024" },
      }),
      mediaFile,
      { contentType: "video/mp4" },
    );
    assert.equal(res416.status, 416);
    assert.equal(res416.headers.get("content-range"), "bytes */36");
    assert.equal(res416.headers.get("accept-ranges"), "bytes");
    assertSecurityHeaders(res416, "416 out-of-range");
    assert.equal((await res416.arrayBuffer()).byteLength, 0);

    // 2e. 416 on reversed range (start > end) also carries mediaSecurityHeaders()
    const res416Rev = streamMediaRangeResponse(
      new Request("https://app.test/media/clip.mp4", {
        headers: { Range: "bytes=20-10" },
      }),
      mediaFile,
      { contentType: "video/mp4" },
    );
    assert.equal(res416Rev.status, 416);
    assert.equal(res416Rev.headers.get("content-range"), "bytes */36");
    assertSecurityHeaders(res416Rev, "416 reversed range");

    // 2f. 0-byte file: 200 without Range, 416 with Range, both with security headers
    const resEmpty200 = streamMediaRangeResponse(
      new Request("https://app.test/media/empty.bin"),
      emptyFile,
      { contentType: "application/octet-stream", contentDisposition: 'attachment; filename="empty.bin"' },
    );
    assert.equal(resEmpty200.status, 200);
    assert.equal(resEmpty200.headers.get("content-length"), "0");
    assert.equal(resEmpty200.headers.get("content-disposition"), 'attachment; filename="empty.bin"');
    assertSecurityHeaders(resEmpty200, "200 empty file");
    assert.equal((await resEmpty200.arrayBuffer()).byteLength, 0);

    const resEmpty416 = streamMediaRangeResponse(
      new Request("https://app.test/media/empty.bin", {
        headers: { Range: "bytes=0-0" },
      }),
      emptyFile,
      { contentType: "application/octet-stream" },
    );
    assert.equal(resEmpty416.status, 416);
    assert.equal(resEmpty416.headers.get("content-range"), "bytes */0");
    assertSecurityHeaders(resEmpty416, "416 empty file");

    // 2g. Security headers cannot be overridden by extraHeaders
    const resOverrideAttempt = streamMediaRangeResponse(
      new Request("https://app.test/media/clip.mp4"),
      mediaFile,
      {
        contentType: "application/zip",
        contentDisposition: 'attachment; filename="pack.zip"',
        extraHeaders: {
          "Content-Security-Policy": "default-src *",
          "X-Content-Type-Options": "sniff",
        },
      },
    );
    assertSecurityHeaders(resOverrideAttempt, "security headers win over extraHeaders");
    assert.equal(resOverrideAttempt.headers.get("content-type"), "application/zip");
    assert.equal(resOverrideAttempt.headers.get("content-disposition"), 'attachment; filename="pack.zip"');
    await resOverrideAttempt.body?.cancel();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("rangeStream.test.ts: all checks passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
