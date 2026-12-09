import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";
import {
  createProject,
  listProjects,
  runTranscription,
  updateProjectFields,
} from "@/lib/video/projects";
import { saveClips } from "@/lib/video/saveClips";
import { resolveLibraryClip } from "@/lib/video/brollLibrary";
import { DEFAULT_VIDEO_EDIT_CONFIG } from "@/lib/video/styleModel";
import { hasCompletedStagedVideoUpload } from "@/lib/image/videoUpload";
import { getCurrentTenant } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  const __auth = await guard("user");
  if (__auth) return __auth;
  const rows = listProjects();
  return NextResponse.json({ ok: true, projects: rows });
}

export async function POST(req: Request) {
  const __auth = await guard("user");
  if (__auth) return __auth;

  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  let name = "";
  let aspectRatio = "9:16";
  let targetSeconds = 45;
  let toneNotes: string | null = null;
  let mainFile: File | null = null;
  let stagedMain: string | null = null;
  let libraryMain: string | null = null;
  let broll: File[] = [];
  let stagedBroll: string[] = [];
  let libraryBroll: string[] = [];
  let autoPickLibraryBroll = true;

  if (contentType.includes("application/json")) {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
    }
    name = String(body.name || "").trim();
    aspectRatio = String(body.aspectRatio || "9:16");
    targetSeconds = Number(body.targetSeconds || 45);
    toneNotes = String(body.toneNotes || "").trim() || null;
    stagedMain = String(body.stagedMain || "").trim() || null;
    libraryMain = String(body.libraryMain || "").trim() || null;
    stagedBroll = Array.isArray(body.stagedBroll)
      ? body.stagedBroll.map((v) => String(v).trim()).filter(Boolean)
      : [];
    libraryBroll = Array.isArray(body.libraryBroll)
      ? body.libraryBroll.map((v) => String(v).trim()).filter(Boolean)
      : [];
    if (typeof body.autoPickLibraryBroll === "boolean") {
      autoPickLibraryBroll = body.autoPickLibraryBroll;
    }
  } else {
    let form: FormData;
    try {
      form = await req.formData();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid form data.";
      return NextResponse.json({ ok: false, error: message }, { status: 400 });
    }
    name = String(form.get("name") || "").trim();
    aspectRatio = String(form.get("aspectRatio") || "9:16");
    targetSeconds = Number(form.get("targetSeconds") || 45);
    toneNotes = String(form.get("toneNotes") || "").trim() || null;
    const main = form.get("main");
    mainFile = main instanceof File && main.size > 0 ? main : null;
    stagedMain = String(form.get("stagedMain") || "").trim() || null;
    libraryMain = String(form.get("libraryMain") || "").trim() || null;
    broll = form
      .getAll("broll")
      .filter((v): v is File => v instanceof File && v.size > 0);
    stagedBroll = form
      .getAll("stagedBroll")
      .map((v) => String(v).trim())
      .filter(Boolean);
    libraryBroll = form
      .getAll("libraryBroll")
      .map((v) => String(v).trim())
      .filter(Boolean);
    const rawAuto = form.get("autoPickLibraryBroll");
    if (rawAuto === "false" || rawAuto === "0") {
      autoPickLibraryBroll = false;
    }
  }

  if (!name) {
    return NextResponse.json(
      { ok: false, error: "Project name is required." },
      { status: 400 },
    );
  }
  if (aspectRatio !== "9:16" && aspectRatio !== "1:1") {
    return NextResponse.json(
      { ok: false, error: "Aspect ratio must be 9:16 or 1:1." },
      { status: 400 },
    );
  }
  if (!mainFile && !stagedMain && !libraryMain) {
    return NextResponse.json(
      { ok: false, error: "Main video is required (upload a file or pick one from the library)." },
      { status: 400 },
    );
  }

  const tenantId = getCurrentTenant().id;

  if (!mainFile && stagedMain && !hasCompletedStagedVideoUpload(tenantId, stagedMain)) {
    return NextResponse.json(
      { ok: false, error: "Uploaded main video did not finish transferring. Please try again." },
      { status: 400 },
    );
  }
  if (!mainFile && !stagedMain && libraryMain && !resolveLibraryClip(libraryMain)) {
    return NextResponse.json(
      { ok: false, error: "Selected library main video could not be found." },
      { status: 400 },
    );
  }

  const project = createProject({
    name,
    aspectRatio,
    targetSeconds: Number.isFinite(targetSeconds) ? targetSeconds : 45,
    toneNotes,
  });

  try {
    await saveClips(project.id, tenantId, {
      main: mainFile,
      stagedMain: mainFile ? null : stagedMain,
      libraryMain: mainFile || stagedMain ? null : libraryMain,
      broll,
      stagedBroll,
      libraryBroll,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to save uploads.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }

  if (!autoPickLibraryBroll) {
    updateProjectFields(project.id, {
      editConfigJson: JSON.stringify({
        ...DEFAULT_VIDEO_EDIT_CONFIG,
        autoPickLibraryBroll: false,
      }),
    });
  }

  runTranscription(project.id);

  return NextResponse.json({ ok: true, projectId: project.id });
}
