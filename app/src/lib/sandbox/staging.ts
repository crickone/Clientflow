import "server-only";

import fs from "node:fs";
import path from "node:path";

import { runWithTenant } from "@/lib/db/tenant";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import {
  getBrandFontIds,
  getBrandImageStyle,
  getThemeForTenant,
  getVenueType,
} from "@/lib/settings";
import { resolveLogoPathForTenant } from "@/lib/branding";
import { resolveOwnedLibraryFile } from "@/lib/image/library";
import { getAssets, getProject, uploadDir } from "@/lib/video/projects";
import { filterReadyAssets } from "@/lib/video/readyAssets";

import { sanitizeBasename } from "./paths";
import type { SandboxHandle, StagedFileRecord } from "./types";

export const MAX_STAGED_ASSETS = 12;
export const MAX_STAGED_TOTAL_BYTES = 500 * 1024 * 1024; // 500 MB

export interface StageWorkspaceArgs {
  tenantId: number;
  libraryAssetIds?: number[];
  projectId?: number;
}

export interface StageWorkspaceResult {
  stagedFiles: StagedFileRecord[];
  warnings: string[];
  brandSummary: {
    businessName: string;
    bg: string;
    accent: string;
    headingFont: string;
    bodyFont: string;
    logoSandboxPath: string | null;
  };
}

/**
 * Copy ONLY this tenant's safe brand metadata and explicitly requested assets
 * into `/workspace/brand/` and `/workspace/input/` inside the microVM.
 *
 * Never copies secrets, database files, or assets owned by another tenant.
 */
export async function stageTenantWorkspace(
  sandbox: SandboxHandle,
  args: StageWorkspaceArgs,
): Promise<StageWorkspaceResult> {
  const stagedFiles: StagedFileRecord[] = [];
  const warnings: string[] = [];
  let stagedBytes = 0;

  // Read all tenant-scoped metadata synchronously inside runWithTenant, then
  // stream bytes into the microVM over async E2B calls.
  const snapshot = runWithTenant(args.tenantId, () => {
    const profile = getBusinessProfileForTenant(args.tenantId);
    const theme = getThemeForTenant(args.tenantId);
    const fonts = getBrandFontIds();
    const imageStyle = getBrandImageStyle();
    const venueType = getVenueType();
    const logoPath = resolveLogoPathForTenant(args.tenantId);

    const uniqueLibraryIds = Array.from(
      new Set(
        (args.libraryAssetIds ?? [])
          .filter((n) => Number.isInteger(n) && n > 0)
          .slice(0, MAX_STAGED_ASSETS),
      ),
    );
    if ((args.libraryAssetIds?.length ?? 0) > MAX_STAGED_ASSETS) {
      warnings.push(`Only the first ${MAX_STAGED_ASSETS} library assets were staged.`);
    }

    const libraryItems: Array<{
      id: number;
      originalName: string;
      mimeType: string;
      diskPath: string;
      label: string | null;
    }> = [];
    for (const id of uniqueLibraryIds) {
      const owned = resolveOwnedLibraryFile({ id }, { requireDisk: false });
      if (!owned) {
        warnings.push(`Library asset #${id} was not found for this business and was skipped.`);
        continue;
      }
      if (!owned.existsOnDisk) {
        warnings.push(`Library asset #${id} (${owned.asset.originalName}) is missing on disk and was skipped.`);
        continue;
      }
      try {
        if (!fs.statSync(owned.filePath).isFile()) {
          warnings.push(`Library asset #${id} (${owned.asset.originalName}) is not a readable file and was skipped.`);
          continue;
        }
      } catch {
        warnings.push(`Library asset #${id} (${owned.asset.originalName}) is missing on disk and was skipped.`);
        continue;
      }
      libraryItems.push({
        id: owned.asset.id,
        originalName: owned.asset.originalName,
        mimeType: owned.asset.mimeType,
        diskPath: owned.filePath,
        label: owned.asset.label,
      });
    }

    let projectBundle: {
      id: number;
      name: string;
      aspectRatio: string;
      targetSeconds: number;
      status: string;
      transcriptJson: string | null;
      clips: Array<{
        id: number;
        role: string;
        originalName: string;
        diskPath: string;
        durationSec: number | null;
      }>;
    } | null = null;

    if (args.projectId != null && Number.isInteger(args.projectId) && args.projectId > 0) {
      const proj = getProject(args.projectId);
      if (!proj) {
        warnings.push(`Video project #${args.projectId} was not found for this business.`);
      } else {
        const dir = uploadDir(proj.id, args.tenantId);
        const allAssets = getAssets(proj.id);
        const readyAssets = filterReadyAssets(allAssets);
        const skippedInFlight = allAssets.length - readyAssets.length;
        if (skippedInFlight > 0) {
          warnings.push(
            `Skipped ${skippedInFlight} project clip${skippedInFlight === 1 ? "" : "s"} still generating or failed.`,
          );
        }
        projectBundle = {
          id: proj.id,
          name: proj.name,
          aspectRatio: proj.aspectRatio,
          targetSeconds: proj.targetSeconds,
          status: proj.status,
          transcriptJson: proj.transcriptJson,
          clips: readyAssets
            .slice(0, MAX_STAGED_ASSETS)
            .map((a) => ({
              id: a.id,
              role: a.kind,
              originalName: a.originalName,
              diskPath: path.join(dir, path.basename(a.filename)),
              durationSec: a.durationSeconds,
            }))
            .filter((c) => {
              try {
                return fs.statSync(c.diskPath).isFile();
              } catch {
                return false;
              }
            }),
        };
      }
    }

    return {
      profile,
      theme,
      fonts,
      imageStyle,
      venueType,
      logoPath,
      libraryItems,
      projectBundle,
    };
  });

  // 1. Stage logo if present
  let logoSandboxPath: string | null = null;
  if (snapshot.logoPath && fs.existsSync(snapshot.logoPath)) {
    const ext = path.extname(snapshot.logoPath).toLowerCase() || ".png";
    const buf = fs.readFileSync(snapshot.logoPath);
    if (buf.byteLength <= 15 * 1024 * 1024) {
      logoSandboxPath = `/workspace/brand/logo${ext}`;
      await sandbox.writeFileBytes(logoSandboxPath, buf);
      stagedBytes += buf.byteLength;
      stagedFiles.push({
        sandboxPath: logoSandboxPath,
        originalName: path.basename(snapshot.logoPath),
        source: "brand",
        sizeBytes: buf.byteLength,
      });
    }
  }

  // 2. Stage /workspace/brand/brand.json
  const brandJson = {
    businessName: snapshot.profile.businessName,
    tagline: snapshot.profile.tagline,
    location: snapshot.profile.location,
    website: snapshot.profile.website,
    signupUrl: snapshot.profile.signupUrl,
    venueType: snapshot.venueType,
    brief: snapshot.profile.brief,
    voiceNotes: snapshot.profile.voiceNotes,
    theme: {
      backgroundHex: snapshot.theme.bg,
      accentHex: snapshot.theme.accent,
      headingFont: snapshot.theme.headingFont,
    },
    fonts: snapshot.fonts,
    brandImageStyle: snapshot.imageStyle,
    logoPath: logoSandboxPath,
  };
  const brandJsonStr = JSON.stringify(brandJson, null, 2);
  await sandbox.writeFile("/workspace/brand/brand.json", brandJsonStr);
  stagedFiles.push({
    sandboxPath: "/workspace/brand/brand.json",
    originalName: "brand.json",
    source: "brand",
    mimeType: "application/json",
    sizeBytes: Buffer.byteLength(brandJsonStr, "utf8"),
  });

  // 3. Stage requested Media Library assets
  for (const item of snapshot.libraryItems) {
    const stat = fs.statSync(item.diskPath);
    if (stagedBytes + stat.size > MAX_STAGED_TOTAL_BYTES) {
      warnings.push(
        `Skipped library asset #${item.id} (${item.originalName}): exceeds 500 MB total staging cap.`,
      );
      continue;
    }
    const safeName = sanitizeBasename(item.originalName, `asset-${item.id}.bin`);
    const dest = `/workspace/input/${item.id}-${safeName}`;
    const bytes = fs.readFileSync(item.diskPath);
    await sandbox.writeFileBytes(dest, bytes);
    stagedBytes += bytes.byteLength;
    stagedFiles.push({
      sandboxPath: dest,
      originalName: item.originalName,
      source: "library",
      mimeType: item.mimeType,
      sizeBytes: bytes.byteLength,
      libraryAssetId: item.id,
    });
  }

  // 4. Stage optional Content Studio video project
  if (snapshot.projectBundle) {
    const p = snapshot.projectBundle;
    const metaStr = JSON.stringify(
      {
        id: p.id,
        name: p.name,
        aspectRatio: p.aspectRatio,
        targetSeconds: p.targetSeconds,
        status: p.status,
        clipCount: p.clips.length,
      },
      null,
      2,
    );
    await sandbox.writeFile("/workspace/input/project/project.json", metaStr);
    stagedFiles.push({
      sandboxPath: "/workspace/input/project/project.json",
      originalName: "project.json",
      source: "project",
      mimeType: "application/json",
      sizeBytes: Buffer.byteLength(metaStr, "utf8"),
    });

    if (p.transcriptJson) {
      await sandbox.writeFile("/workspace/input/project/transcript.json", p.transcriptJson);
      stagedFiles.push({
        sandboxPath: "/workspace/input/project/transcript.json",
        originalName: "transcript.json",
        source: "project",
        mimeType: "application/json",
        sizeBytes: Buffer.byteLength(p.transcriptJson, "utf8"),
      });
    }

    for (const clip of p.clips) {
      const stat = fs.statSync(clip.diskPath);
      if (stagedBytes + stat.size > MAX_STAGED_TOTAL_BYTES) {
        warnings.push(
          `Skipped project clip "${clip.originalName}": exceeds 500 MB total staging cap.`,
        );
        continue;
      }
      const safeName = sanitizeBasename(clip.originalName, `clip-${clip.id}.mp4`);
      const dest = `/workspace/input/project/${clip.role}-${clip.id}-${safeName}`;
      const bytes = fs.readFileSync(clip.diskPath);
      await sandbox.writeFileBytes(dest, bytes);
      stagedBytes += bytes.byteLength;
      stagedFiles.push({
        sandboxPath: dest,
        originalName: clip.originalName,
        source: "project",
        sizeBytes: bytes.byteLength,
      });
    }
  }

  // 5. Write /workspace/input/MANIFEST.json
  const manifest = JSON.stringify(
    {
      stagedFiles,
      warnings,
      brandFile: "/workspace/brand/brand.json",
      outputDir: "/workspace/out",
    },
    null,
    2,
  );
  await sandbox.writeFile("/workspace/input/MANIFEST.json", manifest);

  return {
    stagedFiles,
    warnings,
    brandSummary: {
      businessName: snapshot.profile.businessName,
      bg: snapshot.theme.bg,
      accent: snapshot.theme.accent,
      headingFont: snapshot.fonts.heading,
      bodyFont: snapshot.fonts.body,
      logoSandboxPath,
    },
  };
}
