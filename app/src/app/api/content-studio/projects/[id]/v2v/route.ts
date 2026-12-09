import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";

import { AiCapError } from "@/lib/ai/usage";
import {
  getV2VProviderAvailability,
  startV2VJob,
  VideoJobError,
  type V2VProvider,
} from "@/lib/ai/video/jobs";
import { getProject } from "@/lib/video/projects";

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

  const availability = getV2VProviderAvailability();
  return NextResponse.json({
    ok: true,
    providers: {
      klingO1: availability.klingO1,
      runwayAleph: availability.runwayAleph,
    },
    tokensConfigured: availability.tokensConfigured,
  });
}

/**
 * Start a non-destructive generative Video-to-Video (V2V) edit on a project
 * clip. Admin-gated because every run incurs a real per-second provider cost.
 *
 * Validation, ready-source check, upfront AI spend cap enforcement, atomic
 * `"generating"` row creation, and detached execution live in
 * `@/lib/ai/video/jobs`.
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
    sourceAssetId?: unknown;
    prompt?: unknown;
    startSec?: unknown;
    endSec?: unknown;
    keepAudio?: unknown;
    provider?: unknown;
    referenceLibraryAssetIds?: unknown;
    replaceBrollIndex?: unknown;
  };

  const provider: V2VProvider =
    input.provider === "kling_o1" || input.provider === "runway_aleph"
      ? input.provider
      : "auto";
  const publicOrigin = (
    process.env.APP_URL?.trim() || new URL(req.url).origin
  ).replace(/\/+$/, "");

  try {
    const started = startV2VJob({
      projectId,
      sourceAssetId: Number(input.sourceAssetId),
      prompt: typeof input.prompt === "string" ? input.prompt : "",
      startSec:
        input.startSec !== undefined && input.startSec !== null
          ? Number(input.startSec)
          : undefined,
      endSec:
        input.endSec !== undefined && input.endSec !== null
          ? Number(input.endSec)
          : undefined,
      keepAudio:
        input.keepAudio === undefined ? true : Boolean(input.keepAudio),
      provider,
      referenceLibraryAssetIds: Array.isArray(input.referenceLibraryAssetIds)
        ? input.referenceLibraryAssetIds.map(Number)
        : undefined,
      publicOrigin,
      replaceBrollIndex:
        typeof input.replaceBrollIndex === "number"
          ? input.replaceBrollIndex
          : null,
    });

    return NextResponse.json({
      ok: true,
      assetId: started.assetId,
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
