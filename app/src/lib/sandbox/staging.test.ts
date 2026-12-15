// Run: npm test -- src/lib/sandbox/staging.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("redirect() stub called in a test");
      },
      notFound: () => {
        throw new Error("notFound() stub called in a test");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = requireLocal(
    "../adonisMap/testSupport",
  ) as typeof import("../adonisMap/testSupport");
  const { runWithTenant } = requireLocal(
    "../db/tenant",
  ) as typeof import("../db/tenant");
  const {
    addLibraryAsset,
    deleteLibraryAsset,
    libraryDir,
  } = requireLocal("../image/library") as typeof import("../image/library");
  const {
    addAsset,
    createProject,
    ensureUploadDir,
  } = requireLocal("../video/projects") as typeof import("../video/projects");
  const { createGeneratingAsset, markAssetFailed, markAssetReady } = requireLocal(
    "../ai/video/jobs",
  ) as typeof import("../ai/video/jobs");
  const { projectDirFor } = requireLocal(
    "../video/uploadPaths",
  ) as typeof import("../video/uploadPaths");
  const { stageTenantWorkspace } = requireLocal(
    "./staging",
  ) as typeof import("./staging");
  type SandboxHandle = import("./types").SandboxHandle;

  function makeFakeSandbox() {
    const fsMap = new Map<string, Uint8Array>();
    const handle: SandboxHandle = {
      sandboxId: "sbx_staging_test",
      async runCommand() {
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      async readFile(p) {
        const b = fsMap.get(p);
        if (!b) throw new Error(`ENOENT: ${p}`);
        return Buffer.from(b).toString("utf8");
      },
      async readFileBytes(p) {
        const b = fsMap.get(p);
        if (!b) throw new Error(`ENOENT: ${p}`);
        return b;
      },
      async writeFile(p, content) {
        fsMap.set(p, Buffer.from(content, "utf8"));
      },
      async writeFileBytes(p, data) {
        fsMap.set(p, new Uint8Array(data));
      },
      async listFiles() {
        return [];
      },
      async kill() {},
    };
    return { handle, fsMap };
  }

  const slug = `sandbox-staging-test-${Date.now()}`;
  let createdLibId: number | null = null;

  await withScratchTenant(slug, async (tenantId) => {
    try {
      const { projectId, libraryAssetId } = runWithTenant(tenantId, () => {
        const proj = createProject({
          name: "Staging EISDIR Regression Project",
          aspectRatio: "9:16",
          targetSeconds: 30,
          toneNotes: null,
        });
        const dir = ensureUploadDir(proj.id);

        // 1. Ready main clip on disk
        const mainFile = "main-ok.mp4";
        fs.writeFileSync(path.join(dir, mainFile), Buffer.from("main-video-bytes"));
        addAsset({
          projectId: proj.id,
          kind: "main",
          filename: mainFile,
          originalName: "main.mp4",
          mimeType: "video/mp4",
          sizeBytes: 16,
          durationSeconds: 10,
          width: 1080,
          height: 1920,
        });

        // 2. Completed AI b-roll clip (genStatus: "ready") on disk
        const readyBrollFile = "aibroll-ready.mp4";
        fs.writeFileSync(
          path.join(dir, readyBrollFile),
          Buffer.from("ready-broll-bytes"),
        );
        const readyBroll = createGeneratingAsset({
          projectId: proj.id,
          originalName: "AI b-roll · ready.jpg",
          genPrompt: "push in",
          genProvider: "fal_kling_26",
        });
        markAssetReady(readyBroll.id, {
          filename: readyBrollFile,
          sizeBytes: 17,
          durationSeconds: 5,
          width: 720,
          height: 1280,
          genProvider: "fal_kling_26",
        });

        // 3. In-flight generating placeholder row with filename === ""
        // Previously caused path.join(dir, "") -> fs.readFileSync(dir) -> EISDIR crash!
        createGeneratingAsset({
          projectId: proj.id,
          originalName: "AI b-roll · still-rendering.jpg",
          genPrompt: "rendering",
          genProvider: "runway_gen4",
        });

        // 4. Failed generation row with filename === ""
        const failed = createGeneratingAsset({
          projectId: proj.id,
          originalName: "AI b-roll · failed.jpg",
          genPrompt: "failed",
          genProvider: "fal_kling_26",
        });
        markAssetFailed(failed.id, "provider timeout");

        // 5. Real owned Media Library photo
        const libFilename = `test-stage-lib-${Date.now()}.jpg`;
        fs.writeFileSync(
          path.join(libraryDir(), libFilename),
          Buffer.from("fake-jpeg-bytes"),
        );
        const lib = addLibraryAsset({
          filename: libFilename,
          originalName: "studio-hero.jpg",
          mimeType: "image/jpeg",
          kind: "image",
          sizeBytes: 15,
          width: 1000,
          height: 1000,
          label: "Hero",
        });
        createdLibId = lib.id;

        return { projectId: proj.id, libraryAssetId: lib.id };
      });

      const sbx = makeFakeSandbox();
      const result = await stageTenantWorkspace(sbx.handle, {
        tenantId,
        projectId,
        libraryAssetIds: [libraryAssetId, 999_999],
      });

      // Must succeed without EISDIR and stage ONLY the 2 ready clips
      const projectClipFiles = result.stagedFiles.filter(
        (f) =>
          f.source === "project" &&
          f.sandboxPath !== "/workspace/input/project/project.json" &&
          f.sandboxPath !== "/workspace/input/project/transcript.json",
      );
      assert.equal(
        projectClipFiles.length,
        2,
        "only the 2 ready clips staged; generating and failed rows skipped safely",
      );
      assert.ok(
        projectClipFiles.some((f) => f.originalName === "main.mp4"),
        "main clip staged",
      );
      assert.ok(
        projectClipFiles.some((f) => f.originalName === "AI b-roll · ready.jpg"),
        "completed AI b-roll clip staged",
      );
      assert.ok(
        result.warnings.some((w) => w.includes("Skipped 2 project clips still generating or failed")),
        "emits warning for skipped generating/failed clips",
      );

      // project.json clipCount reflects only ready clips
      const projectMeta = JSON.parse(
        Buffer.from(sbx.fsMap.get("/workspace/input/project/project.json")!).toString("utf8"),
      ) as { clipCount: number };
      assert.equal(projectMeta.clipCount, 2);

      // Owned library asset staged; missing library ID warned cleanly
      const stagedLib = result.stagedFiles.filter((f) => f.source === "library");
      assert.equal(stagedLib.length, 1);
      assert.equal(stagedLib[0].libraryAssetId, libraryAssetId);
      assert.ok(
        result.warnings.some((w) => w.includes("Library asset #999999 was not found")),
        "missing library asset produces warning",
      );

      // Staging by sourceFolder automatically pulls matching library clips without numeric IDs
      const folderSbx = makeFakeSandbox();
      const folderRes = await stageTenantWorkspace(folderSbx.handle, {
        tenantId,
        sourceFolder: "hero",
      });
      const folderLib = folderRes.stagedFiles.filter((f) => f.source === "library");
      assert.equal(folderLib.length, 1, "sourceFolder stages matching library asset automatically");
      assert.equal(folderLib[0].libraryAssetId, libraryAssetId);
    } finally {
      if (createdLibId !== null) {
        runWithTenant(tenantId, () => deleteLibraryAsset(createdLibId!));
      }
      const tenantUploads = path.dirname(projectDirFor(tenantId, 1));
      fs.rmSync(tenantUploads, { recursive: true, force: true });
    }
  });

  console.log("sandbox/staging.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
