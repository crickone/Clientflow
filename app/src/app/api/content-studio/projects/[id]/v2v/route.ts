import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";
import {
  clampV2vSlice,
  estimateV2vCostCents,
  resolveV2vProvider,
  runVideoToVideoEdit,
  v2vProviderConfigured,
  type V2VProvider,
} from "@/lib/ai/video/editClipV2V";
import { isFalVideoConfigured } from "@/lib/ai/video/falVideoClient";
import { isRunwayConfigured } from "@/lib/ai/video/runwayClient";
import { db, schema } from "@/lib/db";
import { getCurrentTenant } from "@/lib/db/tenant";
import { renderTokensConfigured } from "@/lib/social/renderToken";
import {
  addAsset,
  ensureUploadDir,
  getAssets,
  getProject,
} from "@/lib/video/projects";

export const dynamic = "force-dynamic";

/**
 * Live V2V provider availability so the editor dialog displays accurate model
 * choices and configuration state.
 */
export async function GET(
  _req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;

  const projectId = Number(params.id);
  const project = Number.isInteger(projectId) ? getProject(projectId) : null;
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    providers: {
      klingO1: isFalVideoConfigured(),
      runwayAleph: isRunwayConfigured(),
    },
    tokensConfigured: renderTokensConfigured(),
  });
}

/**
 * Start a non-destructive generative Video-to-Video (V2V) edit on a project
 * clip. Admin-gated because every run incurs a real per-second provider cost.
 *
 * Inserts a brand-new `video_assets` row (`kind: "broll"`, `genStatus:
 * "generating"`, `sourceAssetId` pointing at the original clip) so original
 * footage is never overwritten, then runs `runVideoToVideoEdit` detached.
 */
export async function POST(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("admin");
  if (__auth) return __auth;

  const projectId = Number(params.id);
  const project = Number.isInteger(projectId) ? getProject(projectId) : null;
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }

  if (!v2vProviderConfigured("auto")) {
    return NextResponse.json(
      {
        ok: false,
        error: "AI video transform isn't configured (FAL_KEY or RUNWAY_API_KEY missing).",
      },
      { status: 400 },
    );
  }
  if (!renderTokensConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        error: "Signed media URLs aren't configured (SOCIAL_TOKEN_SECRET missing).",
      },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const input = body as {
    sourceAssetId?: unknown;
    prompt?: unknown;
    startSec?: unknown;
    endSec?: unknown;
    keepAudio?: unknown;
    provider?: unknown;
    referenceLibraryAssetIds?: unknown;
    replaceBrollIndex?: unknown;
  };

  const sourceAssetId = Number(input.sourceAssetId);
  if (!Number.isInteger(sourceAssetId) || sourceAssetId <= 0) {
    return NextResponse.json(
      { ok: false, error: "Select a valid source clip to transform." },
      { status: 400 },
    );
  }

  const assets = getAssets(projectId);
  const source = assets.find((a) => a.id === sourceAssetId);
  if (
    !source ||
    !source.filename ||
    source.genStatus === "generating" ||
    source.genStatus === "failed"
  ) {
    return NextResponse.json(
      { ok: false, error: "Source clip not found or not ready yet." },
      { status: 404 },
    );
  }

  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (prompt.length < 3 || prompt.length > 500) {
    return NextResponse.json(
      {
        ok: false,
        error: "Enter a transform prompt between 3 and 500 characters.",
      },
      { status: 400 },
    );
  }

  const provider: V2VProvider =
    input.provider === "kling_o1" || input.provider === "runway_aleph"
      ? input.provider
      : "auto";
  const resolvedProvider = resolveV2vProvider(provider);
  if (!resolvedProvider) {
    return NextResponse.json(
      {
        ok: false,
        error:
          provider === "kling_o1"
            ? "Kling O1 Edit isn't configured (FAL_KEY missing)."
            : provider === "runway_aleph"
              ? "Runway Gen-4 Aleph isn't configured (RUNWAY_API_KEY missing)."
              : "No AI video transform provider is configured.",
      },
      { status: 400 },
    );
  }

  const referenceLibraryAssetIds = Array.isArray(input.referenceLibraryAssetIds)
    ? input.referenceLibraryAssetIds
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 4)
    : undefined;

  const rawStart =
    input.startSec !== undefined && input.startSec !== null
      ? Number(input.startSec)
      : 0;
  const defaultEnd = Math.min(
    source.durationSeconds ?? rawStart + 5,
    (Number.isFinite(rawStart) ? Math.max(0, rawStart) : 0) + 5,
  );
  const rawEnd =
    input.endSec !== undefined && input.endSec !== null
      ? Number(input.endSec)
      : defaultEnd;
  const slice = clampV2vSlice(rawStart, rawEnd, source.durationSeconds);

  const keepAudio = input.keepAudio === undefined ? true : Boolean(input.keepAudio);
  const replaceBrollIndex =
    typeof input.replaceBrollIndex === "number" &&
    Number.isInteger(input.replaceBrollIndex) &&
    input.replaceBrollIndex >= 0
      ? input.replaceBrollIndex
      : null;

  // Enforce AI cap up front so we don't create dead generating rows when over cap.
  try {
    assertAiAllowed(getCurrentTenant().id);
  } catch (err) {
    if (err instanceof AiCapError) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: 402 },
      );
    }
    throw err;
  }

  const publicOrigin = (
    process.env.APP_URL?.trim() || new URL(req.url).origin
  ).replace(/\/+$/, "");

  ensureUploadDir(projectId);
  const outputAsset = addAsset({
    projectId,
    kind: "broll",
    filename: "",
    originalName: `AI edit · ${source.originalName}`,
    mimeType: "video/mp4",
    sizeBytes: 0,
    durationSeconds: null,
    width: null,
    height: null,
  });

  db.update(schema.videoAssets)
    .set({
      genStatus: "generating",
      genPrompt: prompt,
      sourceAssetId: source.id,
      genProvider: resolvedProvider === "kling_o1" ? "fal_kling_o1" : "runway_aleph",
    })
    .where(eq(schema.videoAssets.id, outputAsset.id))
    .run();

  runVideoToVideoEdit({
    outputAssetId: outputAsset.id,
    projectId,
    sourceAssetId: source.id,
    startSec: slice.startSec,
    endSec: slice.endSec,
    prompt,
    keepAudio,
    provider,
    referenceLibraryAssetIds,
    publicOrigin,
    replaceBrollIndex,
  });

  return NextResponse.json({
    ok: true,
    assetId: outputAsset.id,
    estimatedCostCents: estimateV2vCostCents(provider, slice.durationSec),
    provider: resolvedProvider,
  });
}
