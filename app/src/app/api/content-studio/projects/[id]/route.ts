import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import {
  applyManualProjectPatch,
  computeTrimmedOutputDuration,
  getAssets,
  getProject,
  type ManualProjectPatchInput,
} from "@/lib/video/projects";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);
  const project = getProject(id);
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }
  const assets = getAssets(id);
  const outputDurationSec = computeTrimmedOutputDuration(project);

  return NextResponse.json({
    ok: true,
    project,
    assets,
    outputDurationSec,
  });
}

/**
 * Persist user edits to the project: spell-corrected transcript, hand-edited
 * B-roll plan, editable timeline, style config, music, or caption font choice.
 * Delegates validation, status-guard enforcement, and persistence to
 * `applyManualProjectPatch`.
 */
export async function PATCH(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;
  const id = Number(params.id);

  let body: ManualProjectPatchInput;
  try {
    body = (await req.json()) as ManualProjectPatchInput;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const result = applyManualProjectPatch(id, body);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status },
    );
  }

  return NextResponse.json({
    ok: true,
    project: result.project,
    assets: result.assets,
  });
}
