// Run: npm test -- src/lib/agents/tools.video.test.ts
//
// Verifies Adonis Chat Content Studio Video tools: read/write classification,
// library folder browsing, video project listing/reading, and strict
// per-tenant isolation.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { controlSqlite } from "@/lib/db/control";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import {
  addLibraryAsset,
  createLibraryFolder,
  libraryDir,
} from "@/lib/image/library";
import { createProject } from "@/lib/video/projects";
import { VIDEO_TOOLS } from "@/lib/agents/tools.video";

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

const tA = makeTenant("video-tools-test-a");
const tB = makeTenant("video-tools-test-b");
const vidFile = `vid-adonis-tool-${Date.now()}.mp4`;
const vidPath = path.join(libraryDir(), vidFile);

const byName = new Map(VIDEO_TOOLS.map((t) => [t.name, t]));

(async () => {
  try {
    // 1) Read vs write safety boundary
    for (const readName of [
      "list_video_projects",
      "get_video_project",
      "list_video_library_clips",
    ]) {
      assert.equal(byName.get(readName)?.write, undefined, `${readName} must be READ-only`);
    }
    for (const writeName of [
      "create_library_video",
      "create_video_project",
      "edit_video_project",
      "replan_video_project",
      "render_video_project",
    ]) {
      assert.ok(byName.get(writeName)?.write, `${writeName} must be WRITE-gated`);
    }
    assert.equal(
      byName.get("render_video_project")?.write?.chatOnly,
      true,
      "render_video_project must be chatOnly",
    );

    fs.writeFileSync(vidPath, Buffer.from("fake-mp4"));
    let projectAId = 0;

    runWithTenant(tA.id, () => {
      const broll = createLibraryFolder("B-roll");
      const hbot = createLibraryFolder("HBOT", broll.id);
      addLibraryAsset({
        filename: vidFile,
        originalName: "HBOT - 01.mp4",
        mimeType: "video/mp4",
        kind: "video",
        sizeBytes: 8,
        width: 1080,
        height: 1920,
        label: "HBOT - 01",
        folderId: hbot.id,
      });
      const proj = createProject({
        name: "Christmas Vouchers Reel",
        aspectRatio: "9:16",
        targetSeconds: 45,
        toneNotes: "Warm and calm",
      });
      projectAId = proj.id;
    });

    const ctxA = { tenantId: tA.id, userId: 1 };
    const ctxB = { tenantId: tB.id, userId: 2 };
    const unfence = (res: unknown) => {
      const raw = typeof res === "string" ? res : (res as { text: string }).text;
      if (raw.includes("<untrusted_external_content")) {
        return raw.slice(raw.indexOf("\n") + 1, raw.indexOf("\n</untrusted_external_content>"));
      }
      return raw;
    };

    // 2) Tenant A sees its project & foldered library clip
    const listA = JSON.parse(unfence(await byName.get("list_video_projects")!.run(ctxA, {}))) as {
      count: number;
      projects: Array<{ id: number; name: string; editorUrl: string }>;
    };
    assert.equal(listA.count, 1);
    assert.equal(listA.projects[0].name, "Christmas Vouchers Reel");
    assert.equal(listA.projects[0].editorUrl, `/content-studio/videos/${projectAId}`);

    const getA = JSON.parse(
      unfence(await byName.get("get_video_project")!.run(ctxA, { projectId: projectAId })),
    ) as { id: number; name: string };
    assert.equal(getA.id, projectAId);

    const libA = JSON.parse(
      unfence(await byName.get("list_video_library_clips")!.run(ctxA, { folder: "hbot" })),
    ) as {
      totalClips: number;
      folders: Array<{ folder: string; clipCount: number; sampleClips: Array<{ assetId: number; label: string }> }>;
    };
    assert.equal(libA.totalClips, 1);
    assert.equal(libA.folders[0].folder, "B-roll / HBOT");
    assert.ok(
      typeof libA.folders[0].sampleClips[0]?.assetId === "number" && libA.folders[0].sampleClips[0].assetId > 0,
      "list_video_library_clips must expose numeric assetId for direct staging",
    );

    // 3) Tenant B is strictly isolated
    const listB = JSON.parse(unfence(await byName.get("list_video_projects")!.run(ctxB, {}))) as {
      count: number;
    };
    assert.equal(listB.count, 0);

    const libB = JSON.parse(
      unfence(await byName.get("list_video_library_clips")!.run(ctxB, {})),
    ) as { totalClips: number };
    assert.equal(libB.totalClips, 0);

    console.log("tools.video.test.ts: all checks passed.");
  } finally {
    try {
      fs.unlinkSync(vidPath);
    } catch {}
    tA.cleanup();
    tB.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
