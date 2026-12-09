// Run: npm test -- src/lib/image/libraryFolders.test.ts
//
// Verifies nested Content Studio library folders: creation, duplicate-sibling
// guard, cycle guard on move, safe folder deletion (assets & subfolders move
// up rather than being deleted), bulk asset moves, and integration with
// brollLibrary.listClips().
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { controlSqlite } from "@/lib/db/control";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import {
  addLibraryAsset,
  buildFolderPathMap,
  createLibraryFolder,
  deleteLibraryFolder,
  ensureLibraryFolder,
  getLibraryAsset,
  libraryDir,
  LibraryFolderError,
  listLibraryFolders,
  moveLibraryAssets,
  updateLibraryAsset,
  updateLibraryFolder,
} from "@/lib/image/library";
import { listClips } from "@/lib/video/brollLibrary";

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

const tenant = makeTenant("lib-folders-test");
const vidFile = `vid-folder-test-${Date.now()}.mp4`;
const vidPath = path.join(libraryDir(), vidFile);

(async () => {
  try {
    fs.writeFileSync(vidPath, Buffer.from("fake-mp4"));

    await runWithTenant(tenant.id, async () => {
      const broll = createLibraryFolder("B-roll");
      const hbot = createLibraryFolder("HBOT", broll.id);
      const chamber = createLibraryFolder("Chamber", hbot.id);

      // ensureLibraryFolder finds existing siblings case-insensitively without duplicating.
      assert.equal(ensureLibraryFolder("b-roll").id, broll.id);
      assert.equal(ensureLibraryFolder("hbot", broll.id).id, hbot.id);

      // Duplicate sibling name (case-insensitive) is blocked.
      assert.throws(
        () => createLibraryFolder("hbot", broll.id),
        (err: unknown) => err instanceof LibraryFolderError && err.status === 409,
      );

      // Moving a folder into its own descendant is blocked.
      assert.throws(
        () => updateLibraryFolder(broll.id, { parentId: chamber.id }),
        (err: unknown) => err instanceof LibraryFolderError && err.status === 400,
      );

      // Path map builds nested labels cleanly.
      const paths = buildFolderPathMap();
      assert.equal(paths.get(broll.id), "B-roll");
      assert.equal(paths.get(hbot.id), "B-roll / HBOT");
      assert.equal(paths.get(chamber.id), "B-roll / HBOT / Chamber");

      // Asset creation + bulk move + rename.
      const img = addLibraryAsset({
        filename: "img-test.jpg",
        originalName: "clinic.jpg",
        mimeType: "image/jpeg",
        kind: "image",
        sizeBytes: 100,
        width: 800,
        height: 600,
        label: null,
        folderId: broll.id,
      });
      const vid = addLibraryAsset({
        filename: vidFile,
        originalName: "clip.mp4",
        mimeType: "video/mp4",
        kind: "video",
        sizeBytes: 8,
        width: 1080,
        height: 1920,
        label: "Chamber Walkthrough",
      });

      assert.equal(img.folderId, broll.id);
      assert.equal(vid.folderId, null);

      const moved = moveLibraryAssets([img.id, vid.id], hbot.id);
      assert.equal(moved, 2);
      assert.equal(getLibraryAsset(vid.id)?.folderId, hbot.id);

      // Video B-roll picker surfaces the real folder path as category.
      const clips = await listClips();
      const found = clips.find((c) => c.filename === vidFile);
      assert.ok(found, "Video clip appears in listClips");
      assert.equal(found!.category, "B-roll / HBOT");

      // Single asset rename + unfile.
      const renamed = updateLibraryAsset(img.id, { label: "Reception Hero", folderId: null });
      assert.equal(renamed?.label, "Reception Hero");
      assert.equal(renamed?.folderId, null);

      // Deleting hbot promotes its asset (vid) AND child folder (chamber) up to broll.
      const delRes = deleteLibraryFolder(hbot.id);
      assert.equal(delRes.promotedToParentId, broll.id);
      assert.equal(getLibraryAsset(vid.id)?.folderId, broll.id);
      const remaining = listLibraryFolders();
      const promotedChamber = remaining.find((f) => f.id === chamber.id);
      assert.ok(promotedChamber);
      assert.equal(promotedChamber!.parentId, broll.id);
    });

    console.log("libraryFolders.test.ts: all checks passed.");
  } finally {
    try {
      fs.unlinkSync(vidPath);
    } catch {}
    tenant.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
