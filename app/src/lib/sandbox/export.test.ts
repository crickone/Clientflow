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
  const { deleteLibraryAsset, getLibraryAsset, libraryFilePath, listLibraryAssets, listLibraryFolders, resolveOwnedLibraryFile } = requireLocal("../image/library") as typeof import("../image/library");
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
    ["/workspace/out/loop.gif", Buffer.from("GIF89a-sandbox-gif")],
    ["/workspace/out/bundle.zip", Buffer.from("PK\x03\x04sandbox-zip")],
    ["/workspace/out/preview.html", Buffer.from("<!doctype html><h1>Hello</h1>")],
    ["/workspace/out/logo.svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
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

  const stamp = Date.now();
  await withScratchTenant(`sandbox-export-test-${stamp}`, async (tenantId) => {
    await withScratchTenant(`sandbox-export-other-${stamp}`, async (otherTenantId) => {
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

      // 2b. .gif is saved to BOTH chat download and Media Library (image/gif, inline)
      const gifExported = await exportSandboxFile(fakeSandbox, {
        tenantId,
        sandboxPath: "/workspace/out/loop.gif",
        label: "Promo Loop GIF",
        libraryFolder: "Sandbox Exports",
        existingExportCount: 1,
      });
      assert.equal(gifExported.mimeType, "image/gif");
      assert.ok(gifExported.libraryAssetId && gifExported.libraryAssetId > 0);
      const gifOwned = resolveOwnedLibraryFile({ id: gifExported.libraryAssetId! }, { tenantId });
      assert.ok(gifOwned, ".gif asset owned by tenant and exists on disk");
      assert.equal(gifOwned!.asset.kind, "image");
      assert.equal(gifOwned!.mimeType, "image/gif");
      assert.equal(gifOwned!.contentDisposition, "inline");
      runWithTenant(tenantId, () => deleteLibraryAsset(gifExported.libraryAssetId!));

      // 2c. .zip is saved to BOTH chat download and Media Library (application/zip, forced attachment)
      const zipExported = await exportSandboxFile(fakeSandbox, {
        tenantId,
        sandboxPath: "/workspace/out/bundle.zip",
        label: "Deliverables Bundle",
        libraryFolder: "Sandbox Exports",
        existingExportCount: 2,
      });
      assert.equal(zipExported.mimeType, "application/zip");
      assert.ok(zipExported.libraryAssetId && zipExported.libraryAssetId > 0);
      const zipOwned = resolveOwnedLibraryFile({ id: zipExported.libraryAssetId! }, { tenantId });
      assert.ok(zipOwned, ".zip asset owned by tenant and exists on disk");
      assert.equal(zipOwned!.asset.kind, "file");
      assert.equal(zipOwned!.mimeType, "application/zip");
      assert.ok(zipOwned!.contentDisposition.startsWith("attachment; filename="));
      runWithTenant(tenantId, () => deleteLibraryAsset(zipExported.libraryAssetId!));

      // 2d. .html is chat-download-only (NOT saved into Media Library)
      const htmlExported = await exportSandboxFile(fakeSandbox, {
        tenantId,
        sandboxPath: "/workspace/out/preview.html",
        label: "Interactive Preview",
        libraryFolder: "Sandbox Exports",
        existingExportCount: 3,
      });
      assert.equal(htmlExported.mimeType, "text/html");
      assert.equal(htmlExported.libraryAssetId, null, ".html must NOT be saved to Media Library");
      assert.equal(htmlExported.libraryFolderName, null, ".html has no library folder");
      const htmlDlId = htmlExported.artifact.url.split("/").pop()!;
      const htmlDownload = readDownload(tenantId, htmlDlId);
      assert.ok(htmlDownload, ".html still available as chat download");
      assert.equal(htmlDownload!.bytes.toString("utf8"), "<!doctype html><h1>Hello</h1>");
      runWithTenant(tenantId, () => {
        assert.equal(
          listLibraryAssets().some((a) => a.originalName.endsWith(".html") || a.filename.endsWith(".html")),
          false,
          "no .html row persisted in Media Library",
        );
      });

      // 2e. .svg is chat-download-only (NOT saved into Media Library)
      const svgExported = await exportSandboxFile(fakeSandbox, {
        tenantId,
        sandboxPath: "/workspace/out/logo.svg",
        label: "Vector Mark",
        libraryFolder: "Sandbox Exports",
        existingExportCount: 4,
      });
      assert.equal(svgExported.mimeType, "image/svg+xml");
      assert.equal(svgExported.libraryAssetId, null, ".svg must NOT be saved to Media Library");
      assert.equal(svgExported.libraryFolderName, null, ".svg has no library folder");
      const svgDlId = svgExported.artifact.url.split("/").pop()!;
      const svgDownload = readDownload(tenantId, svgDlId);
      assert.ok(svgDownload, ".svg still available as chat download");
      assert.ok(svgDownload!.bytes.toString("utf8").includes("<svg"));
      runWithTenant(tenantId, () => {
        assert.equal(
          listLibraryAssets().some((a) => a.originalName.endsWith(".svg") || a.filename.endsWith(".svg")),
          false,
          "no .svg row persisted in Media Library",
        );
      });

      // 2f. Cross-tenant isolation: exporting for tenantId while bound to otherTenantId
      // still writes ONLY into tenantId's library and never leaks to otherTenantId.
      const isolatedExport = await runWithTenant(otherTenantId, () =>
        exportSandboxFile(fakeSandbox, {
          tenantId,
          sandboxPath: "/workspace/out/loop.gif",
          label: "Tenant A Only GIF",
          libraryFolder: "Tenant A Exports",
          existingExportCount: 5,
        }),
      );
      assert.ok(isolatedExport.libraryAssetId && isolatedExport.libraryAssetId > 0);
      const ownedByA = resolveOwnedLibraryFile({ id: isolatedExport.libraryAssetId! }, { tenantId });
      assert.ok(ownedByA, "exported asset lands in target tenantId's library");
      assert.equal(
        resolveOwnedLibraryFile({ filename: ownedByA!.asset.filename }, { tenantId: otherTenantId }),
        null,
        "otherTenantId cannot resolve target tenantId's exported asset",
      );
      runWithTenant(otherTenantId, () => {
        assert.equal(listLibraryAssets().length, 0, "otherTenantId has zero library assets");
        assert.equal(listLibraryFolders().length, 0, "otherTenantId has zero library folders");
      });
      runWithTenant(tenantId, () => deleteLibraryAsset(isolatedExport.libraryAssetId!));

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
  });

  console.log("sandbox export tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
