import "server-only";

import path from "node:path";

import { runWithTenant } from "@/lib/db/tenant";
import { saveDownload } from "@/lib/assistant/downloadStore";
import { ensureLibraryFolder, ingestLibraryFile } from "@/lib/image/library";
import {
  isAllowedLibraryExtension,
  mimeTypeForLibraryFile,
  normalizeLibraryExtension,
} from "@/lib/image/libraryPolicy";

import { normalizeSandboxPath, sanitizeBasename } from "./paths";
import type { SandboxExportedFile, SandboxHandle } from "./types";

export const MAX_EXPORT_BYTES = 150 * 1024 * 1024; // 150 MB per exported file
export const MAX_EXPORTS_PER_JOB = 10;

/**
 * MIME types for active/scriptable formats that remain chat-download-only
 * (never saved into the tenant's Media Library).
 */
const CHAT_ONLY_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".htm": "text/html",
  ".svg": "image/svg+xml",
};

function inferExportMime(filename: string): string {
  if (isAllowedLibraryExtension(filename)) {
    return mimeTypeForLibraryFile(filename);
  }
  const ext = normalizeLibraryExtension(filename);
  return CHAT_ONLY_MIME_BY_EXT[ext] ?? "application/octet-stream";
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
 * 2) Optionally the tenant's Media Library under `libraryFolder` (default
 *    "Sandbox Exports") when the extension is permitted by canonical
 *    `libraryPolicy` (allows .gif and .zip; keeps .html and .svg chat-only).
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
  const mime = inferExportMime(safeName);
  const label = args.label?.trim().slice(0, 120) || safeName;

  // 1. Always create a tenant-scoped chat download card (including .html and .svg).
  const stored = saveDownload(args.tenantId, safeName, bytes);

  // 2. Optionally persist into the tenant's Media Library when allowed by canonical policy.
  let libraryAssetId: number | null = null;
  let libraryFolderName: string | null = null;

  if (args.saveToLibrary !== false && isAllowedLibraryExtension(safeName)) {
    const folderWanted = args.libraryFolder?.trim().slice(0, 80) || "Sandbox Exports";
    const saved = await runWithTenant(args.tenantId, async () => {
      const folder = ensureLibraryFolder(folderWanted);
      const row = await ingestLibraryFile({
        buffer: bytes,
        originalName: safeName,
        mimeType: mime,
        label,
        folderId: folder.id,
        prefix: "sandbox",
        optimizeImage: false,
        tenantId: args.tenantId,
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
