import "server-only";

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import { addAsset, ensureUploadDir, probe } from "@/lib/video/projects";
import { resolveLibraryClip } from "@/lib/video/brollLibrary";
import { detectOrientation, mayBeShotSideways } from "@/lib/video/orientation";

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

  let probed: {
    durationSeconds: number;
    width: number | null;
    height: number | null;
    rotation: number;
  } = { durationSeconds: 0, width: null, height: null, rotation: 0 };
  try {
    probed = await probe(dest);
  } catch (err) {
    console.warn(`[content-studio] probe failed for ${dest}:`, err);
  }

  let suggestedRotation = 0;
  if (kind === "main" && mayBeShotSideways(probed)) {
    suggestedRotation = await detectOrientation(dest, tenantId);
  }

  const stat = fs.statSync(dest);
  const asset = addAsset({
    projectId,
    kind,
    filename,
    originalName: resolved.label,
    mimeType: resolved.mimeType,
    sizeBytes: stat.size,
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
 * Saving clips into a video project: an upload (main or b-roll) or a copy of
 * clips from the studio's Media Library. Shared by the video page and video ads.
 */
export async function saveClips(
  projectId: number,
  tenantId: number,
  files: {
    main?: File | null;
    libraryMain?: string | null;
    broll: File[];
    libraryBroll: string[];
  },
): Promise<void> {
  const project = { id: projectId };
  const dir = ensureUploadDir(projectId);

  async function persist(file: File, kind: "main" | "broll") {
    const ext = path.extname(file.name) || ".mp4";
    const filename = `${kind}-${crypto.randomBytes(4).toString("hex")}${ext}`;
    const dest = path.join(dir, filename);
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(dest, buf);
    let probed: {
      durationSeconds: number;
      width: number | null;
      height: number | null;
      rotation: number;
    } = {
      durationSeconds: 0,
      width: null,
      height: null,
      rotation: 0,
    };
    try {
      probed = await probe(dest);
    } catch (err) {
      console.warn(`[content-studio] probe failed for ${dest}:`, err);
    }
    // Footage shot with the camera turned on its side (e.g. an A6400 rotated to
    // film "portrait") is a genuinely landscape file with NO rotation flag, so
    // probe() reports 0. Ask a vision model which way is up and store the
    // SUGGESTION — the operator confirms/corrects it in the editor before it's
    // used (never applied silently). Best-effort: resolves to 0 on any failure.
    let suggestedRotation = 0;
    if (kind === "main" && mayBeShotSideways(probed)) {
      suggestedRotation = await detectOrientation(dest, tenantId);
    }
    addAsset({
      projectId: project.id,
      kind,
      filename,
      originalName: file.name,
      mimeType: file.type || "video/mp4",
      sizeBytes: buf.length,
      durationSeconds: probed.durationSeconds || null,
      width: probed.width,
      height: probed.height,
      rotation: probed.rotation,
      metaRotation: probed.rotation,
      suggestedRotation,
    });
  }

  if (files.main) {
    await persist(files.main, "main");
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

  for (const file of files.broll) await persist(file, "broll");
  for (const filename of files.libraryBroll) {
    await copyLibraryClipIntoProject(projectId, tenantId, filename, "broll");
  }
}
