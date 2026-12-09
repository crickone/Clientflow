import "server-only";

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import { addAsset, ensureUploadDir } from "@/lib/video/projects";
import { probe } from "@/lib/video/ffmpeg";
import { resolveLibraryClip } from "@/lib/video/brollLibrary";
import { detectOrientation, mayBeShotSideways } from "@/lib/video/orientation";
import { consumeStagedVideoUpload } from "@/lib/image/videoUpload";

/**
 * Single canonical probed-clip ingestion helper: probes a clip already stored
 * on disk inside a project's upload directory, runs sideways-orientation
 * detection for main clips with no rotation metadata, and inserts the
 * `video_assets` row. Returns the created asset ID.
 */
export async function ingestClipIntoProject(params: {
  projectId: number;
  tenantId: number;
  kind: "main" | "broll";
  filename: string;
  dest: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<number> {
  let probed: {
    durationSeconds: number;
    width: number | null;
    height: number | null;
    rotation: number;
  } = { durationSeconds: 0, width: null, height: null, rotation: 0 };
  try {
    probed = await probe(params.dest);
  } catch (err) {
    console.warn(`[content-studio] probe failed for ${params.dest}:`, err);
  }

  // Footage shot with the camera turned on its side (e.g. an A6400 rotated to
  // film "portrait") is a genuinely landscape file with NO rotation flag, so
  // probe() reports 0. Ask a vision model which way is up and store the
  // SUGGESTION — the operator confirms/corrects it in the editor before it's
  // used (never applied silently). Best-effort: resolves to 0 on any failure.
  let suggestedRotation = 0;
  if (params.kind === "main" && mayBeShotSideways(probed)) {
    suggestedRotation = await detectOrientation(params.dest, params.tenantId);
  }

  const asset = addAsset({
    projectId: params.projectId,
    kind: params.kind,
    filename: params.filename,
    originalName: params.originalName,
    mimeType: params.mimeType,
    sizeBytes: params.sizeBytes,
    durationSeconds: probed.durationSeconds || null,
    width: probed.width,
    height: probed.height,
    rotation: probed.rotation,
    metaRotation: probed.rotation,
    suggestedRotation,
  });
  return asset.id;
}

/**
 * Copy a single video from the current tenant's Media Library (or built-in
 * b-roll library) into a project's upload directory and register its video_assets row.
 */
export async function copyLibraryClipIntoProject(
  projectId: number,
  tenantId: number,
  libraryFilename: string,
  kind: "main" | "broll" = "broll",
): Promise<number | null> {
  const resolved = resolveLibraryClip(libraryFilename);
  if (!resolved) return null;

  const dir = ensureUploadDir(projectId);
  const ext = path.extname(resolved.path) || ".mp4";
  const prefix = kind === "main" ? "main-lib" : "lib";
  const filename = `${prefix}-${crypto.randomBytes(4).toString("hex")}${ext}`;
  const dest = path.join(dir, filename);
  fs.copyFileSync(resolved.path, dest);

  const stat = fs.statSync(dest);
  return ingestClipIntoProject({
    projectId,
    tenantId,
    kind,
    filename,
    dest,
    originalName: resolved.label,
    mimeType: resolved.mimeType,
    sizeBytes: stat.size,
  });
}

/**
 * Write a directly uploaded `File` into a project's upload directory, probe
 * its duration/dimensions/rotation, run sideways-orientation detection on main
 * clips, and insert its `video_assets` row. Returns the created asset ID.
 */
export async function addUploadedAssetToProject(
  projectId: number,
  tenantId: number,
  file: File,
  kind: "main" | "broll" = "broll",
): Promise<number> {
  const dir = ensureUploadDir(projectId);
  const ext = path.extname(file.name) || ".mp4";
  const filename = `${kind}-${crypto.randomBytes(4).toString("hex")}${ext}`;
  const dest = path.join(dir, filename);
  const buf = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(dest, buf);
  return ingestClipIntoProject({
    projectId,
    tenantId,
    kind,
    filename,
    dest,
    originalName: file.name,
    mimeType: file.type || "video/mp4",
    sizeBytes: buf.length,
  });
}

/**
 * Move a completed chunked upload (from /api/content-studio/video-uploads)
 * straight into a project's upload directory and register its video_assets row.
 */
export async function importStagedClipIntoProject(
  projectId: number,
  tenantId: number,
  uploadId: string,
  kind: "main" | "broll" = "broll",
): Promise<number> {
  const dir = ensureUploadDir(projectId);
  const moved = await consumeStagedVideoUpload(tenantId, uploadId, dir, kind);
  return ingestClipIntoProject({
    projectId,
    tenantId,
    kind,
    filename: moved.filename,
    dest: moved.fullPath,
    originalName: moved.originalName,
    mimeType: moved.mimeType,
    sizeBytes: moved.sizeBytes,
  });
}

/**
 * Saving clips into a video project: direct upload, chunked staged upload, or
 * copy of clips from the studio's Media Library. Shared by the video page,
 * Adonis chat, and video ads.
 */
export async function saveClips(
  projectId: number,
  tenantId: number,
  files: {
    main?: File | null;
    stagedMain?: string | null;
    libraryMain?: string | null;
    broll: File[];
    stagedBroll?: string[];
    libraryBroll: string[];
  },
): Promise<void> {
  ensureUploadDir(projectId);

  if (files.main) {
    await addUploadedAssetToProject(projectId, tenantId, files.main, "main");
  } else if (files.stagedMain) {
    await importStagedClipIntoProject(projectId, tenantId, files.stagedMain, "main");
  } else if (files.libraryMain) {
    const id = await copyLibraryClipIntoProject(
      projectId,
      tenantId,
      files.libraryMain,
      "main",
    );
    if (!id) {
      throw new Error("Selected library main video could not be found.");
    }
  } else {
    throw new Error("Main video is required.");
  }

  for (const file of files.broll) {
    await addUploadedAssetToProject(projectId, tenantId, file, "broll");
  }
  for (const uploadId of files.stagedBroll ?? []) {
    await importStagedClipIntoProject(projectId, tenantId, uploadId, "broll");
  }
  for (const filename of files.libraryBroll) {
    await copyLibraryClipIntoProject(projectId, tenantId, filename, "broll");
  }
}
