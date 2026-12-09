// Run: npm test -- src/lib/sandbox/export.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => { throw new Error("redirect() stub called in a test"); },
      notFound: () => { throw new Error("notFound() stub called in a test"); },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { readDownload } = requireLocal("../assistant/downloadStore") as typeof import("../assistant/downloadStore");
  const { deleteLibraryAsset, getLibraryAsset, libraryFilePath, listLibraryFolders } = requireLocal("../image/library") as typeof import("../image/library");
  const { normalizeSandboxPath } = requireLocal("./paths") as typeof import("./paths");
  const { exportSandboxFile, MAX_EXPORTS_PER_JOB } = requireLocal("./export") as typeof import("./export");
  type SandboxHandle = import("./types").SandboxHandle;

  // 1. Path normalization & escape prevention
  assert.equal(normalizeSandboxPath("out/reel.mp4", ["/workspace"]), "/workspace/out/reel.mp4");
  assert.equal(normalizeSandboxPath("/workspace/out/reel.mp4", ["/workspace"]), "/workspace/out/reel.mp4");
  assert.throws(() => normalizeSandboxPath("/etc/passwd", ["/workspace"]), /outside allowed/);
  assert.throws(() => normalizeSandboxPath("/workspace/../etc/passwd", ["/workspace"]), /outside allowed/);
  assert.throws(() => normalizeSandboxPath("/skills/hyperframes/SKILL.md", ["/workspace"]), /outside allowed/);
  assert.equal(
    normalizeSandboxPath("/skills/hyperframes/SKILL.md", ["/workspace", "/skills"]),
    "/skills/hyperframes/SKILL.md",
  );

  // In-memory fake sandbox
  const files = new Map<string, Uint8Array>([
    ["/workspace/out/promo.mp4", Buffer.from("fake-mp4-video-payload")],
    ["/workspace/out/empty.mp4", Buffer.alloc(0)],
    ["/workspace/out/huge.mp4", Buffer.alloc(1024)],
  ]);

  const fakeSandbox: SandboxHandle = {
    sandboxId: "sbx_export_test",
    async runCommand() { return { exitCode: 0, stdout: "", stderr: "" }; },
    async readFile(p) { return Buffer.from(files.get(p) ?? "").toString("utf8"); },
    async readFileBytes(p) {
      const b = files.get(p);
      if (!b) throw new Error(`ENOENT: ${p}`);
      return b;
    },
    async writeFile() {},
    async writeFileBytes() {},
    async listFiles() { return []; },
    async kill() {},
  };

  await withScratchTenant(`sandbox-export-test-${Date.now()}`, async (tenantId) => {
    // 2. Successful export -> chat download + auto-created Media Library folder & asset
    const exported = await exportSandboxFile(fakeSandbox, {
      tenantId,
      sandboxPath: "/workspace/out/promo.mp4",
      label: "Christmas Voucher Promo Reel",
      libraryFolder: "Sandbox Exports",
      existingExportCount: 0,
    });

    assert.equal(exported.filename, "promo.mp4");
    assert.equal(exported.mimeType, "video/mp4");
    assert.equal(exported.libraryFolderName, "Sandbox Exports");
    assert.ok(exported.libraryAssetId && exported.libraryAssetId > 0);
    assert.ok(exported.artifact.url.startsWith("/api/assistant/download/"));

    const dlId = exported.artifact.url.split("/").pop()!;
    const resolved = readDownload(tenantId, dlId);
    assert.ok(resolved);
    assert.equal(resolved!.bytes.toString("utf8"), "fake-mp4-video-payload");

    // Verify DB record & disk file exist in tenant's library, then clean up disk file
    runWithTenant(tenantId, () => {
      const row = getLibraryAsset(exported.libraryAssetId!);
      assert.ok(row, "library asset row exists");
      assert.equal(row!.kind, "video");
      assert.equal(row!.mimeType, "video/mp4");
      assert.ok(fs.existsSync(libraryFilePath(row!.filename)), "library file written to disk");

      const folders = listLibraryFolders();
      assert.equal(
        folders.filter((f) => f.name === "Sandbox Exports").length,
        1,
        "Sandbox Exports folder created once",
      );

      // Clean up test asset file on disk
      deleteLibraryAsset(exported.libraryAssetId!);
    });

    // 3. Rejects empty file
    await assert.rejects(
      () =>
        exportSandboxFile(fakeSandbox, {
          tenantId,
          sandboxPath: "/workspace/out/empty.mp4",
          existingExportCount: 0,
        }),
      /empty/,
    );

    // 4. Rejects oversized file
    await assert.rejects(
      () =>
        exportSandboxFile(fakeSandbox, {
          tenantId,
          sandboxPath: "/workspace/out/huge.mp4",
          existingExportCount: 0,
          maxExportBytes: 512,
        }),
      /exceeding/,
    );

    // 5. Rejects exceeding max export count
    await assert.rejects(
      () =>
        exportSandboxFile(fakeSandbox, {
          tenantId,
          sandboxPath: "/workspace/out/promo.mp4",
          existingExportCount: MAX_EXPORTS_PER_JOB,
        }),
      /Export limit reached/,
    );

    // 6. Rejects path traversal
    await assert.rejects(
      () =>
        exportSandboxFile(fakeSandbox, {
          tenantId,
          sandboxPath: "/workspace/../etc/passwd",
          existingExportCount: 0,
        }),
      /outside allowed/,
    );
  });

  console.log("sandbox export tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
