// Run: npm test -- src/lib/video/stagedUpload.test.ts
//
// Verifies chunked staged video uploads for video projects: multi-chunk
// streaming, completion check, cross-tenant isolation, and moving the finished
// file directly into a project directory without creating a duplicate library row.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import {
  appendVideoChunk,
  consumeStagedVideoUpload,
  hasCompletedStagedVideoUpload,
  startVideoUpload,
  VideoUploadError,
} from "@/lib/image/videoUpload";

const tenantA = 999901;
const tenantB = 999902;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "staged-upload-test-"));

(async () => {
  try {
    const payload = Buffer.from("0123456789abcdef".repeat(64)); // 1024 bytes
    const half = payload.length / 2;

    const { uploadId } = startVideoUpload(tenantA, {
      name: "C0688.MP4",
      type: "video/mp4",
      size: payload.length,
    });

    assert.equal(hasCompletedStagedVideoUpload(tenantA, uploadId), false);
    await appendVideoChunk(tenantA, uploadId, 0, Readable.from([payload.subarray(0, half)]));
    assert.equal(hasCompletedStagedVideoUpload(tenantA, uploadId), false);
    await appendVideoChunk(tenantA, uploadId, half, Readable.from([payload.subarray(half)]));
    assert.equal(hasCompletedStagedVideoUpload(tenantA, uploadId), true);

    // Another tenant must NOT see or consume Tenant A's upload.
    assert.equal(hasCompletedStagedVideoUpload(tenantB, uploadId), false);
    await assert.rejects(
      () => consumeStagedVideoUpload(tenantB, uploadId, tmpDir, "main"),
      (err: unknown) => err instanceof VideoUploadError && err.status === 404,
    );

    const moved = await consumeStagedVideoUpload(tenantA, uploadId, tmpDir, "main");
    assert.equal(moved.originalName, "C0688.MP4");
    assert.equal(moved.sizeBytes, payload.length);
    assert.ok(fs.readFileSync(moved.fullPath).equals(payload));
    assert.equal(hasCompletedStagedVideoUpload(tenantA, uploadId), false);

    console.log("stagedUpload.test.ts: all checks passed.");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
