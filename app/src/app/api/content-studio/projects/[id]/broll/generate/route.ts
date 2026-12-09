import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import { AiCapError } from "@/lib/ai/usage";
import {
  getBrollProviderAvailability,
  startBrollGenerationJobs,
  VideoJobError,
} from "@/lib/ai/video/jobs";
import type { MotionPreset } from "@/lib/ai/video/motionPresets";
import { getProject } from "@/lib/video/projects";

export const dynamic = "force-dynamic";

/**
 * Report live B-roll provider availability so the picker quotes accurate costs
 * and disables fal-only capabilities (two-photo transition, native AI audio)
 * when FAL_KEY is unset.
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
    providers: getBrollProviderAvailability(),
  });
}

/**
 * Generate AI b-roll for a project from the client's own photos.
 *
 * Spending money is an admin action (same bar as the other paid AI surfaces).
 * Validation, upfront AI spend cap enforcement, atomic `"generating"` row
 * creation, and detached provider execution live in `@/lib/ai/video/jobs`.
 */
export async function POST(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("admin");
  if (__auth) return __auth;

  const projectId = Number(params.id);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const input = (body ?? {}) as {
    libraryAssetIds?: unknown;
    tailLibraryAssetId?: unknown;
    generateAudio?: unknown;
    prompt?: unknown;
    durationSec?: unknown;
    motion?: unknown;
  };

  const libraryAssetIds = Array.isArray(input.libraryAssetIds)
    ? input.libraryAssetIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  const tailLibraryAssetId =
    input.tailLibraryAssetId !== undefined && input.tailLibraryAssetId !== null
      ? Number(input.tailLibraryAssetId)
      : undefined;
  const preset: MotionPreset =
    input.motion === "camera" || input.motion === "pan" ? input.motion : "action";
  const durationSec: 5 | 10 = Number(input.durationSec) === 10 ? 10 : 5;

  try {
    const started = startBrollGenerationJobs({
      projectId,
      libraryAssetIds,
      tailLibraryAssetId,
      generateAudio: Boolean(input.generateAudio),
      prompt: typeof input.prompt === "string" ? input.prompt : undefined,
      preset,
      durationSec,
    });

    return NextResponse.json({
      ok: true,
      assetIds: started.assetIds,
      estimatedCostCents: started.estimatedCostCents,
      provider: started.provider,
    });
  } catch (err) {
    if (err instanceof AiCapError) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: 402 },
      );
    }
    if (err instanceof VideoJobError) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: err.status },
      );
    }
    throw err;
  }
}
