import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { addAsset, ensureUploadDir, getProject } from "@/lib/video/projects";
import { getLibraryAsset } from "@/lib/image/library";
import { isVideoGenConfigured, videoCostCents } from "@/lib/ai/video/falVideoClient";
import { isRunwayConfigured, runwayCostCents } from "@/lib/ai/video/runwayClient";
import { runBrollGeneration } from "@/lib/ai/video/generateBroll";
import { MOTION_PRESETS, type MotionPreset } from "@/lib/ai/video/motionPresets";

export const dynamic = "force-dynamic";

/**
 * Report live B-roll provider availability so the picker quotes accurate costs
 * and disables fal-only capabilities (two-photo transition, native AI audio)
 * when FAL_KEY is unset.
 */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;

  const projectId = Number(params.id);
  const project = getProject(projectId);
  if (!project) {
    return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    providers: {
      falKling26: isVideoGenConfigured(),
      runwayGen4: isRunwayConfigured(),
    },
  });
}

/**
 * Generate AI b-roll for a project from the client's own photos.
 *
 * Spending money is an admin action (same bar as the other paid AI surfaces).
 * Each requested photo (or start -> end photo transition pair) becomes one
 * 'generating' asset row immediately so the editor can show it in the tray and
 * poll; the actual provider call runs detached (1-3 min per clip) and fills
 * the row in -- see runBrollGeneration.
 */
export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const __auth = await guard("admin");
  if (__auth) return __auth;

  const projectId = Number(params.id);
  const project = getProject(projectId);
  if (!project) {
    return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  }
  if (!isRunwayConfigured() && !isVideoGenConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Video generation isn't configured (FAL_KEY or RUNWAY_API_KEY missing)." },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const input = body as {
    libraryAssetIds?: unknown;
    tailLibraryAssetId?: unknown;
    generateAudio?: unknown;
    prompt?: unknown;
    durationSec?: unknown;
    motion?: unknown;
  };

  const ids = Array.isArray(input.libraryAssetIds)
    ? input.libraryAssetIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  if (ids.length === 0) {
    return NextResponse.json(
      { ok: false, error: "Pick at least one photo to animate." },
      { status: 400 },
    );
  }
  // A sane ceiling -- each clip is a real charge, so a fat-fingered request
  // can't queue up dozens of generations at once.
  if (ids.length > 6) {
    return NextResponse.json(
      { ok: false, error: "You can generate up to 6 clips at a time." },
      { status: 400 },
    );
  }

  const rawTail =
    input.tailLibraryAssetId !== undefined && input.tailLibraryAssetId !== null
      ? Number(input.tailLibraryAssetId)
      : null;
  if (rawTail !== null && (!Number.isInteger(rawTail) || rawTail <= 0)) {
    return NextResponse.json(
      { ok: false, error: "End photo ID is invalid." },
      { status: 400 },
    );
  }
  const tailLibraryAssetId = rawTail ?? undefined;
  const generateAudio = Boolean(input.generateAudio);

  if (tailLibraryAssetId !== undefined) {
    if (ids.length !== 1) {
      return NextResponse.json(
        { ok: false, error: "Two-photo transition expects exactly one start photo and one end photo." },
        { status: 400 },
      );
    }
    const tailSource = getLibraryAsset(tailLibraryAssetId);
    if (!tailSource) {
      return NextResponse.json(
        { ok: false, error: "End photo could not be found." },
        { status: 400 },
      );
    }
  }

  const requiresFal = Boolean(tailLibraryAssetId || generateAudio);
  if (requiresFal && !isVideoGenConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        error: "Two-photo transitions and native AI audio require fal.ai (FAL_KEY missing).",
      },
      { status: 400 },
    );
  }

  const durationSec = Number(input.durationSec) === 10 ? 10 : 5;
  // A typed preset unless the operator wrote their own words.
  const preset: MotionPreset =
    input.motion === "camera" || input.motion === "pan" ? input.motion : "action";
  // Only the operator's OWN words are passed through; when they wrote none the
  // prompt is written per-photo at generation time (see describeMotionPrompt),
  // which needs the image and so can't happen here.
  const customPrompt =
    typeof input.prompt === "string" && input.prompt.trim()
      ? input.prompt.trim().slice(0, 400)
      : undefined;

  const useRunway = !requiresFal && isRunwayConfigured();
  const genProvider = useRunway ? "runway_gen4" : "fal_kling_26";
  const unitCostCents = useRunway
    ? runwayCostCents(durationSec)
    : videoCostCents(durationSec, generateAudio);

  const created: number[] = [];
  ensureUploadDir(projectId);

  for (const libraryAssetId of ids) {
    const source = getLibraryAsset(libraryAssetId);
    if (!source) continue; // silently skip unknown photos
    const labelPrefix = tailLibraryAssetId ? "AI transition" : "AI b-roll";
    const asset = addAsset({
      projectId,
      kind: "broll",
      filename: "", // filled in when generation completes
      originalName: `${labelPrefix} · ${source.originalName}`,
      mimeType: "video/mp4",
      sizeBytes: 0,
      durationSeconds: null,
      width: null,
      height: null,
    });
    db.update(schema.videoAssets)
      .set({
        genStatus: "generating",
        genPrompt: customPrompt ?? MOTION_PRESETS[preset],
        genProvider,
      })
      .where(eq(schema.videoAssets.id, asset.id))
      .run();
    created.push(asset.id);
    runBrollGeneration({
      assetId: asset.id,
      projectId,
      libraryAssetId,
      tailLibraryAssetId,
      generateAudio,
      prompt: customPrompt,
      preset,
      durationSec,
    });
  }

  if (created.length === 0) {
    return NextResponse.json(
      { ok: false, error: "None of those photos could be found." },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    assetIds: created,
    estimatedCostCents: created.length * unitCostCents,
    provider: genProvider,
  });
}
