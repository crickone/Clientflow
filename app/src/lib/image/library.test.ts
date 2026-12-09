// Run: npm test -- src/lib/image/library.test.ts
//
// Verifies the deepened Media Library boundary:
// - Canonical libraryPolicy allow-list (.gif inline, .zip forced attachment,
//   .html and .svg explicitly blocked on write and downgraded on legacy reads).
// - ensureLibraryFolder idempotency and error guards.
// - ingestLibraryFile (buffer, staged move/copy, policy enforcement, cleanup on DB failure).
// - resolveOwnedLibraryFile cross-tenant isolation, kind guard, path traversal guard,
//   and requireDisk behavior.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import os from "node:os";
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
  const policy = requireLocal("./libraryPolicy") as typeof import("./libraryPolicy");
  const library = requireLocal("./library") as typeof import("./library");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");

  // 1. Canonical allow-list & serving policy (pure)
  for (const ext of [".jpg", ".jpeg", ".png", ".webp", ".gif"]) {
    assert.equal(policy.classifyLibraryExtension(ext), "image", `${ext} classified as image`);
    assert.equal(policy.isImageExt(ext), true, `${ext} isImageExt`);
    assert.equal(policy.isAllowedLibraryExtension(ext), true, `${ext} allowed`);
    assert.equal(policy.contentDispositionForLibraryFile(`file${ext}`), "inline", `${ext} served inline`);
  }
  assert.equal(policy.mimeTypeForLibraryFile("anim.GIF"), "image/gif");
  assert.equal(policy.contentDispositionForLibraryFile("anim.gif"), "inline");

  for (const ext of [".mp4", ".mov", ".webm", ".m4v", ".mkv"]) {
    assert.equal(policy.classifyLibraryExtension(ext), "video", `${ext} classified as video`);
    assert.equal(policy.isVideoExt(ext), true, `${ext} isVideoExt`);
    assert.equal(policy.isAllowedLibraryExtension(ext), true, `${ext} allowed`);
    assert.equal(policy.contentDispositionForLibraryFile(`clip${ext}`), "inline", `${ext} served inline`);
  }

  for (const ext of [".pdf", ".txt", ".csv", ".md", ".json", ".docx", ".xlsx", ".pptx"]) {
    assert.equal(policy.classifyLibraryExtension(ext), "document", `${ext} classified as document`);
    assert.equal(policy.isDocumentExt(ext), true, `${ext} isDocumentExt`);
    assert.equal(policy.isAllowedLibraryExtension(ext), true, `${ext} allowed`);
    assert.ok(
      policy.contentDispositionForLibraryFile(`doc${ext}`).startsWith("attachment; filename="),
      `${ext} forced attachment`,
    );
  }

  // .zip archive: allowed with application/zip + strictly forced attachment
  assert.equal(policy.classifyLibraryExtension(".zip"), "archive");
  assert.equal(policy.isArchiveExt(".zip"), true);
  assert.equal(policy.isAllowedLibraryExtension(".zip"), true);
  assert.equal(policy.mimeTypeForLibraryFile("export.zip"), "application/zip");
  assert.equal(
    policy.contentDispositionForLibraryFile("export.zip"),
    'attachment; filename="export.zip"',
  );

  // .html and .svg explicitly blocked on write AND downgraded on legacy reads
  for (const blocked of [".html", ".htm", ".svg", ".svgz", ".js", ".exe", ".xls", ".doc", ""]) {
    assert.equal(policy.classifyLibraryExtension(blocked), null, `${blocked || "(empty)"} classified null`);
    assert.equal(policy.isAllowedLibraryExtension(blocked), false, `${blocked || "(empty)"} blocked`);
    assert.equal(
      policy.mimeTypeForLibraryFile(`legacy${blocked}`),
      "application/octet-stream",
      `${blocked || "(empty)"} downgraded to octet-stream`,
    );
    assert.ok(
      policy.contentDispositionForLibraryFile(`legacy${blocked}`).startsWith("attachment; filename="),
      `${blocked || "(empty)"} forced attachment on legacy serve`,
    );
  }

  // Spoofed MIME paired with .html or .svg filename is still rejected
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "evil.html", mimeType: "text/plain" }), null);
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "evil.html", mimeType: "text/html" }), null);
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "evil.html", mimeType: "" }), null);
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "logo.svg", mimeType: "image/svg+xml" }), null);
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "logo.svg", mimeType: "image/png" }), null);
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "logo.svg", mimeType: "" }), null);

  // Valid upload policy resolution (both concrete MIME and empty/generic MIME fallback)
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "anim.gif", mimeType: "image/gif" })?.ext, ".gif");
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "bundle.zip", mimeType: "application/zip" })?.ext, ".zip");
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "bundle.zip", mimeType: "application/octet-stream" })?.ext, ".zip");
  assert.equal(policy.resolveLibraryUploadPolicy({ filename: "bundle.zip", mimeType: "" })?.ext, ".zip");

  // Header injection characters stripped from Content-Disposition filename
  const injectedDisp = policy.contentDispositionForLibraryFile('bad"\r\nX-Evil: 1.zip');
  assert.ok(!injectedDisp.includes("\r") && !injectedDisp.includes("\n"));
  assert.equal(injectedDisp, 'attachment; filename="badX-Evil: 1.zip"');

  // 2. DB-backed ingestion, folder ensure, ownership resolution & tenant isolation
  const stamp = Date.now();
  const createdFiles: string[] = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lib-test-staged-"));

  try {
    await withScratchTenant(`lib-test-a-${stamp}`, async (tenantA) => {
      await withScratchTenant(`lib-test-b-${stamp}`, async (tenantB) => {
        // 2a. ensureLibraryFolder is idempotent (case-insensitive)
        runWithTenant(tenantA, () => {
          const f1 = library.ensureLibraryFolder("Brand Assets");
          const f2 = library.ensureLibraryFolder("  brand   assets  ");
          assert.equal(f1.id, f2.id, "ensureLibraryFolder returns existing folder case-insensitively");
          const child1 = library.ensureLibraryFolder("GIFs", f1.id);
          const child2 = library.ensureLibraryFolder("gifs", f1.id);
          assert.equal(child1.id, child2.id, "ensureLibraryFolder works for nested folders");
          assert.throws(
            () => library.ensureLibraryFolder("   "),
            (err: unknown) => err instanceof library.LibraryFolderError && err.status === 400,
          );
          assert.throws(
            () => library.ensureLibraryFolder("Orphan", 999999),
            (err: unknown) => err instanceof library.LibraryFolderError && err.status === 404,
          );
        });

        // 2b. ingestLibraryFile accepts .gif and .zip and enforces policy on .html / .svg
        const gifPayload = Buffer.from("GIF89a-fake-gif-bytes");
        const gifAsset = await library.ingestLibraryFile({
          buffer: gifPayload,
          originalName: "promo-loop.gif",
          mimeType: "image/gif",
          label: "Promo GIF",
          folderName: "Campaign Media",
          tenantId: tenantA,
        });
        createdFiles.push(library.libraryFilePath(gifAsset.filename));
        assert.equal(gifAsset.kind, "image");
        assert.equal(gifAsset.mimeType, "image/gif");
        assert.ok(gifAsset.filename.endsWith(".gif"));
        assert.ok(fs.readFileSync(library.libraryFilePath(gifAsset.filename)).equals(gifPayload));

        const zipPayload = Buffer.from("PK\x03\x04fake-zip-bytes");
        const zipAsset = await library.ingestLibraryFile({
          buffer: zipPayload,
          originalName: "assets-pack.zip",
          mimeType: "application/zip",
          label: "Assets Pack",
          folderName: "campaign media",
          tenantId: tenantA,
        });
        createdFiles.push(library.libraryFilePath(zipAsset.filename));
        assert.equal(zipAsset.kind, "file");
        assert.equal(zipAsset.mimeType, "application/zip");
        assert.ok(zipAsset.filename.endsWith(".zip"));
        assert.equal(zipAsset.folderId, gifAsset.folderId, "folderName reuses existing folder");

        // Staged file move ingestion
        const stagedSrc = path.join(tmpDir, "staged-clip.mp4");
        fs.writeFileSync(stagedSrc, Buffer.from("fake-mp4-data"));
        const vidAsset = await library.ingestLibraryFile({
          stagedPath: stagedSrc,
          moveStaged: true,
          originalName: "reel.mp4",
          mimeType: "video/mp4",
          prefix: "vid",
          tenantId: tenantA,
        });
        createdFiles.push(library.libraryFilePath(vidAsset.filename));
        assert.equal(vidAsset.kind, "video");
        assert.equal(fs.existsSync(stagedSrc), false, "staged source removed after move");
        assert.equal(fs.existsSync(library.libraryFilePath(vidAsset.filename)), true);

        // .html and .svg rejected on ingest with LibraryPolicyError (nothing written to DB)
        const countBefore = runWithTenant(tenantA, () => library.listLibraryAssets().length);
        await assert.rejects(
          () =>
            library.ingestLibraryFile({
              buffer: Buffer.from("<html><script>alert(1)</script></html>"),
              originalName: "page.html",
              mimeType: "text/html",
              tenantId: tenantA,
            }),
          (err: unknown) => err instanceof library.LibraryPolicyError && err.status === 400,
        );
        await assert.rejects(
          () =>
            library.ingestLibraryFile({
              buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
              originalName: "icon.svg",
              mimeType: "image/svg+xml",
              tenantId: tenantA,
            }),
          (err: unknown) => err instanceof library.LibraryPolicyError && err.status === 400,
        );
        assert.equal(
          runWithTenant(tenantA, () => library.listLibraryAssets().length),
          countBefore,
          "blocked files add zero DB rows",
        );

        // Disk cleanup when DB insert fails (unknown tenant id)
        const filesBeforeFail = new Set(fs.readdirSync(library.libraryDir()));
        await assert.rejects(
          () =>
            library.ingestLibraryFile({
              buffer: Buffer.from("orphan-check"),
              originalName: "notes.txt",
              mimeType: "text/plain",
              tenantId: 999999999,
            }),
          /unknown tenant id/,
        );
        const filesAfterFail = fs.readdirSync(library.libraryDir());
        assert.deepEqual(
          filesAfterFail.filter((f) => !filesBeforeFail.has(f)),
          [],
          "disk file cleaned up when DB insert fails",
        );

        // 2c. resolveOwnedLibraryFile: ownership, policy headers, cross-tenant isolation, guards
        const ownedGif = library.resolveOwnedLibraryFile(
          { filename: gifAsset.filename },
          { tenantId: tenantA },
        );
        assert.ok(ownedGif);
        assert.equal(ownedGif!.asset.id, gifAsset.id);
        assert.equal(ownedGif!.mimeType, "image/gif");
        assert.equal(ownedGif!.contentDisposition, "inline");
        assert.equal(ownedGif!.category, "image");

        const ownedZip = library.resolveOwnedLibraryFile(
          { id: zipAsset.id },
          { tenantId: tenantA },
        );
        assert.ok(ownedZip);
        assert.equal(ownedZip!.mimeType, "application/zip");
        assert.equal(
          ownedZip!.contentDisposition,
          `attachment; filename="${zipAsset.filename}"`,
        );
        assert.equal(ownedZip!.category, "archive");

        // Cross-tenant isolation (by filename AND by id, active tenant AND explicit tenantId)
        assert.equal(
          library.resolveOwnedLibraryFile({ filename: gifAsset.filename }, { tenantId: tenantB }),
          null,
          "Tenant B cannot resolve Tenant A file by filename via explicit tenantId",
        );
        assert.equal(
          library.resolveOwnedLibraryFile({ id: gifAsset.id }, { tenantId: tenantB }),
          null,
          "Tenant B cannot resolve Tenant A file by id via explicit tenantId",
        );
        runWithTenant(tenantB, () => {
          assert.equal(
            library.resolveOwnedLibraryFile({ filename: gifAsset.filename }),
            null,
            "Tenant B active context cannot resolve Tenant A file by filename",
          );
          assert.equal(
            library.resolveOwnedLibraryFile({ id: gifAsset.id }),
            null,
            "Tenant B active context cannot resolve Tenant A file by id",
          );
        });

        // Kind filter and path traversal rejection
        assert.equal(
          library.resolveOwnedLibraryFile({ filename: gifAsset.filename }, { tenantId: tenantA, kind: "video" }),
          null,
          "kind=video rejects image asset",
        );
        assert.equal(
          library.resolveOwnedLibraryFile({ filename: "../control.db" }, { tenantId: tenantA }),
          null,
          "path traversal rejected",
        );
        assert.equal(
          library.resolveOwnedLibraryFile({ filename: "sub/file.mp4" }, { tenantId: tenantA }),
          null,
          "nested path rejected",
        );
        assert.equal(
          library.resolveOwnedLibraryFile({ filename: gifAsset.filename }, { tenantId: 999999999 }),
          null,
          "unknown explicit tenantId returns null rather than throwing",
        );

        // Legacy disallowed file already on disk is forced to application/octet-stream + attachment
        const legacyHtmlName = `legacy-${stamp}.html`;
        const legacyHtmlPath = library.libraryFilePath(legacyHtmlName);
        fs.writeFileSync(legacyHtmlPath, Buffer.from("<h1>legacy</h1>"));
        createdFiles.push(legacyHtmlPath);
        const legacyRow = runWithTenant(tenantA, () =>
          library.addLibraryAsset({
            filename: legacyHtmlName,
            originalName: "legacy.html",
            mimeType: "text/html",
            kind: "file",
            sizeBytes: 15,
            width: null,
            height: null,
            label: null,
          }),
        );
        const resolvedLegacy = library.resolveOwnedLibraryFile(
          { id: legacyRow.id },
          { tenantId: tenantA },
        );
        assert.ok(resolvedLegacy);
        assert.equal(resolvedLegacy!.mimeType, "application/octet-stream");
        assert.equal(
          resolvedLegacy!.contentDisposition,
          `attachment; filename="${legacyHtmlName}"`,
        );
        assert.equal(resolvedLegacy!.category, null);

        // requireDisk behavior when file is missing on disk
        const missingRow = runWithTenant(tenantA, () =>
          library.addLibraryAsset({
            filename: `missing-${stamp}.jpg`,
            originalName: "missing.jpg",
            mimeType: "image/jpeg",
            kind: "image",
            sizeBytes: 10,
            width: null,
            height: null,
            label: null,
          }),
        );
        assert.equal(
          library.resolveOwnedLibraryFile({ id: missingRow.id }, { tenantId: tenantA }),
          null,
          "requireDisk defaults to true and returns null when missing on disk",
        );
        const withoutDisk = library.resolveOwnedLibraryFile(
          { id: missingRow.id },
          { tenantId: tenantA, requireDisk: false },
        );
        assert.ok(withoutDisk);
        assert.equal(withoutDisk!.existsOnDisk, false);
      });
    });
  } finally {
    for (const f of createdFiles) {
      try {
        fs.rmSync(f, { force: true });
      } catch {
        // best effort
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("library.test.ts: all checks passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
