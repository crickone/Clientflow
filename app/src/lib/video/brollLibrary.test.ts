// Run: npm test -- src/lib/video/brollLibrary.test.ts
//
// Verifies that listClips() returns a tenant's Media Library videos even when
// the legacy data/broll-library directory does not exist, and that
// resolveLibraryClip() enforces per-tenant ownership across the shared
// data/image-library directory.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { controlSqlite } from "@/lib/db/control";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { addLibraryAsset, ensureLibraryFolder, libraryDir } from "@/lib/image/library";
import {
  getLibraryClipById,
  listClips,
  listLibraryVideoClips,
  parseClipCategory,
  resolveLibraryClip,
} from "@/lib/video/brollLibrary";

function makeTenant(slug: string) {
  const dir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, slug, `tenants/${slug}/${slug}.db`) as { id: number };
  getTenantDbById(id);
  return {
    id,
    cleanup() {
      controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const tA = makeTenant("broll-lib-test-a");
const tB = makeTenant("broll-lib-test-b");
const testFile = `vid-test-library-${Date.now()}.mp4`;
const testFilePath = path.join(libraryDir(), testFile);

(async () => {
  try {
    fs.writeFileSync(testFilePath, Buffer.from("fake-mp4-bytes"));

    let createdAssetId = 0;

    await runWithTenant(tA.id, async () => {
      const folder = ensureLibraryFolder("B-roll");
      const row = addLibraryAsset({
        filename: testFile,
        originalName: "HBOT Chamber Walk-in.mp4",
        mimeType: "video/mp4",
        kind: "video",
        sizeBytes: 14,
        width: 1080,
        height: 1920,
        label: "HBOT Chamber Walk-in",
        folderId: folder.id,
      });
      createdAssetId = row.id;

      const clips = await listClips();
      const found = clips.find((c) => c.filename === testFile);
      assert.ok(found, "Tenant A sees its Media Library video even without data/broll-library");
      assert.equal(found!.label, "HBOT Chamber Walk-in");
      assert.equal(found!.category, "B-roll");
      assert.equal(found!.source, "media_library");
      assert.equal(typeof found!.rotation, "number", "LibraryClip exposes cached rotation");
      assert.equal(
        found!.previewUrl,
        `/api/content-studio/image-library/file/${encodeURIComponent(testFile)}`,
      );

      // Shared catalog helpers: listLibraryVideoClips & getLibraryClipById
      const videoClips = await listLibraryVideoClips({ sort: "newest", limit: 10 });
      const listedVid = videoClips.find((c) => c.id === createdAssetId);
      assert.ok(listedVid, "listLibraryVideoClips returns Media Library video with id and folder");
      assert.equal(listedVid!.originalName, "HBOT Chamber Walk-in.mp4");
      assert.equal(listedVid!.category, "B-roll");

      const byId = await getLibraryClipById(createdAssetId);
      assert.ok(byId, "getLibraryClipById resolves Tenant A's video");
      assert.equal(byId!.filename, testFile);
      assert.equal(byId!.category, "B-roll");

      const resolved = resolveLibraryClip(testFile);
      assert.ok(resolved, "Tenant A resolves its own library video");
      assert.equal(resolved!.label, "HBOT Chamber Walk-in");
      assert.equal(resolved!.path, testFilePath);
    });

    await runWithTenant(tB.id, async () => {
      const clips = await listClips();
      assert.equal(
        clips.find((c) => c.filename === testFile),
        undefined,
        "Tenant B must NOT list Tenant A's Media Library video",
      );
      assert.equal(
        resolveLibraryClip(testFile),
        null,
        "Tenant B must NOT resolve Tenant A's Media Library video by filename",
      );
      assert.equal(
        await getLibraryClipById(createdAssetId),
        null,
        "Tenant B must NOT resolve Tenant A's Media Library video by id",
      );
    });

    assert.equal(parseClipCategory("HBOT - 01"), "HBOT");
    assert.equal(parseClipCategory("Lymphatic Boots - 09"), "Lymphatic Boots");
    assert.equal(parseClipCategory("BF Final Chance - Promo reel 9x16"), null);

    console.log("brollLibrary.test.ts: all checks passed.");
  } finally {
    try {
      fs.unlinkSync(testFilePath);
    } catch {}
    tA.cleanup();
    tB.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
