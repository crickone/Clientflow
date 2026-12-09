import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { runWithTenant } from "@/lib/db/tenant";
import { saveDownload } from "@/lib/assistant/downloadStore";
import {
  addLibraryAsset,
  createLibraryFolder,
  libraryDir,
  listLibraryFolders,
} from "@/lib/image/library";

import { normalizeSandboxPath, sanitizeBasename } from "./paths";
import type { SandboxExportedFile, SandboxHandle } from "./types";

export const MAX_EXPORT_BYTES = 150 * 1024 * 1024; // 150 MB per exported file
export const MAX_EXPORTS_PER_JOB = 10;

const MIME_BY_EXT: Record<string, { mime: string; kind: "image" | "video" | "file" }> = {
  ".mp4": { mime: "video/mp4", kind: "video" },
  ".mov": { mime: "video/quicktime", kind: "video" },
  ".webm": { mime: "video/webm", kind: "video" },
  ".png": { mime: "image/png", kind: "image" },
  ".jpg": { mime: "image/jpeg", kind: "image" },
  ".jpeg": { mime: "image/jpeg", kind: "image" },
  ".webp": { mime: "image/webp", kind: "image" },
  ".gif": { mime: "image/gif", kind: "image" },
  ".pdf": { mime: "application/pdf", kind: "file" },
  ".csv": { mime: "text/csv", kind: "file" },
  ".xlsx": {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    kind: "file",
  },
  ".html": { mime: "text/html", kind: "file" },
  ".json": { mime: "application/json", kind: "file" },
  ".txt": { mime: "text/plain", kind: "file" },
  ".md": { mime: "text/markdown", kind: "file" },
  ".zip": { mime: "application/zip", kind: "file" },
};

const LIBRARY_SAVE_EXTS = new Set([
  ".mp4",
  ".mov",
  ".webm",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".pdf",
  ".csv",
  ".xlsx",
  ".html",
  ".zip",
]);

function inferFileMeta(filename: string): { mime: string; kind: "image" | "video" | "file"; ext: string } {
  const ext = path.extname(filename).toLowerCase();
  const entry = MIME_BY_EXT[ext];
  return {
    mime: entry?.mime ?? "application/octet-stream",
    kind: entry?.kind ?? "file",
    ext,
  };
}

function findOrCreateTopLevelFolder(folderName: string): { id: number; name: string } {
  const target = folderName.trim().slice(0, 80) || "Sandbox Exports";
  const lower = target.toLowerCase();
  const existing = listLibraryFolders().find(
    (f) => f.parentId === null && f.name.toLowerCase() === lower,
  );
  if (existing) return { id: existing.id, name: existing.name };
  const created = createLibraryFolder(target, null);
  return { id: created.id, name: created.name };
}

export interface ExportSandboxFileArgs {
  tenantId: number;
  sandboxPath: string;
  filename?: string;
  label?: string;
  saveToLibrary?: boolean;
  libraryFolder?: string;
  existingExportCount: number;
  maxExportBytes?: number;
}

/**
 * Export a file produced inside `/workspace/` out of the E2B microVM into:
 * 1) A tenant-scoped chat download card (`saveDownload` -> `ToolArtifact`).
 * 2) Optionally the tenant's Media Library under `libraryFolder` (default "Sandbox Exports").
 */
export async function exportSandboxFile(
  sandbox: SandboxHandle,
  args: ExportSandboxFileArgs,
): Promise<SandboxExportedFile> {
  if (args.existingExportCount >= MAX_EXPORTS_PER_JOB) {
    throw new Error(`Export limit reached (maximum ${MAX_EXPORTS_PER_JOB} files per sandbox job).`);
  }

  const normalized = normalizeSandboxPath(args.sandboxPath, ["/workspace"]);
  const rawBytes = await sandbox.readFileBytes(normalized);
  const bytes = Buffer.from(rawBytes);

  if (bytes.byteLength === 0) {
    throw new Error(`File "${normalized}" is empty and cannot be exported.`);
  }
  const byteLimit = args.maxExportBytes ?? MAX_EXPORT_BYTES;
  if (bytes.byteLength > byteLimit) {
    throw new Error(
      `File "${normalized}" is ${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB, exceeding the ${(byteLimit / (1024 * 1024)).toFixed(0)} MB export limit.`,
    );
  }

  const safeName = sanitizeBasename(args.filename?.trim() || path.posix.basename(normalized), "export.bin");
  const { mime, kind, ext } = inferFileMeta(safeName);
  const label = args.label?.trim().slice(0, 120) || safeName;

  // 1. Always create a tenant-scoped chat download card
  const stored = saveDownload(args.tenantId, safeName, bytes);

  // 2. Optionally persist into the tenant's Media Library
  let libraryAssetId: number | null = null;
  let libraryFolderName: string | null = null;

  if (args.saveToLibrary !== false && LIBRARY_SAVE_EXTS.has(ext)) {
    const folderWanted = args.libraryFolder?.trim() || "Sandbox Exports";
    const uniqueFilename = `sandbox-${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeName}`;
    const destDiskPath = path.join(libraryDir(), uniqueFilename);
    fs.writeFileSync(destDiskPath, bytes);

    const saved = runWithTenant(args.tenantId, () => {
      const folder = findOrCreateTopLevelFolder(folderWanted);
      const row = addLibraryAsset({
        filename: uniqueFilename,
        originalName: safeName,
        mimeType: mime,
        kind,
        sizeBytes: bytes.byteLength,
        width: null,
        height: null,
        label,
        folderId: folder.id,
      });
      return { assetId: row.id, folderName: folder.name };
    });

    libraryAssetId = saved.assetId;
    libraryFolderName = saved.folderName;
  }

  return {
    sandboxPath: normalized,
    filename: safeName,
    label,
    mimeType: mime,
    sizeBytes: bytes.byteLength,
    artifact: {
      url: stored.url,
      filename: stored.filename,
      label,
    },
    libraryAssetId,
    libraryFolderName,
  };
}
