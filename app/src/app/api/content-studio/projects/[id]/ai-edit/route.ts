import { guard } from "@/lib/api/guard";
import { NextResponse } from "next/server";

import type { Transcript } from "@/lib/ai/transcribe";
import { AiCapError } from "@/lib/ai/usage";
import { runAiVideoEdit } from "@/lib/ai/video/aiEditDirector";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getCurrentTenant } from "@/lib/db/tenant";
import { getVenueType } from "@/lib/settings";
import {
  applyAiVideoEditPlan,
  type ProjectEditableFields,
} from "@/lib/video/aiEditModel";
import { CAPTION_FONTS } from "@/lib/video/captions";
import { synthesizeTimeline } from "@/lib/video/firstCut";
import { listTracks } from "@/lib/video/music";
import { getAssets, getProject } from "@/lib/video/projects";
import {
  normalizeVideoEditConfig,
  parseVideoEditConfig,
  parseVisionSummary,
  type VideoEditConfig,
} from "@/lib/video/styleModel";
import {
  outputDuration,
  parseTimeline,
  type TimelineDoc,
} from "@/lib/video/timeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function extractClientTimeline(raw: unknown): TimelineDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const tl = raw as { mainSegments?: unknown; brollInserts?: unknown };
  if (!Array.isArray(tl.mainSegments) || tl.mainSegments.length === 0) return null;
  const mainSegments: TimelineDoc["mainSegments"] = [];
  for (const s of tl.mainSegments) {
    if (
      !s ||
      typeof s !== "object" ||
      typeof (s as { sourceStart?: unknown }).sourceStart !== "number" ||
      typeof (s as { sourceEnd?: unknown }).sourceEnd !== "number"
    ) {
      return null;
    }
    const { sourceStart, sourceEnd } = s as { sourceStart: number; sourceEnd: number };
    if (!Number.isFinite(sourceStart) || !Number.isFinite(sourceEnd) || sourceEnd <= sourceStart) {
      return null;
    }
    mainSegments.push({ sourceStart, sourceEnd });
  }
  const brollInserts: TimelineDoc["brollInserts"] = [];
  if (Array.isArray(tl.brollInserts)) {
    for (const b of tl.brollInserts) {
      if (
        !b ||
        typeof b !== "object" ||
        typeof (b as { startSec?: unknown }).startSec !== "number" ||
        typeof (b as { endSec?: unknown }).endSec !== "number" ||
        typeof (b as { brollAssetId?: unknown }).brollAssetId !== "number"
      ) {
        continue;
      }
      const ins = b as TimelineDoc["brollInserts"][number];
      if (
        !Number.isFinite(ins.startSec) ||
        !Number.isFinite(ins.endSec) ||
        ins.endSec <= ins.startSec
      ) {
        continue;
      }
      brollInserts.push({
        startSec: ins.startSec,
        endSec: ins.endSec,
        brollAssetId: ins.brollAssetId,
        brollStartSec:
          typeof ins.brollStartSec === "number" && Number.isFinite(ins.brollStartSec)
            ? ins.brollStartSec
            : 0,
        ...(typeof ins.reason === "string" ? { reason: ins.reason } : {}),
      });
    }
  }
  return { mainSegments, brollInserts };
}

/**
 * Conversational "Ask AI to Edit" endpoint.
 *
 * Returns a deterministically validated edit patch (`timeline`, `editConfig`,
 * `fieldsPatch`, optional `v2vSuggestion`) WITHOUT overwriting the DB directly
 * so the editor can push the prior snapshot onto its undo stack, apply the new
 * state live, and persist through its normal PATCH flow (giving clean 1-click Undo).
 */
export async function POST(
  req: Request,
  props: { params: Promise<{ id: string }> },
) {
  const params = await props.params;
  const __auth = await guard("user");
  if (__auth) return __auth;

  const id = Number(params.id);
  const project = Number.isInteger(id) ? getProject(id) : null;
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }

  if (
    project.status === "transcribing" ||
    project.status === "planning" ||
    project.status === "rendering"
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: `Cannot edit while project status is "${project.status}". Wait for the current run to finish.`,
      },
      { status: 409 },
    );
  }

  if (!project.transcriptJson) {
    return NextResponse.json(
      {
        ok: false,
        error: "Project has no transcript yet. Transcribe the video first.",
      },
      { status: 400 },
    );
  }

  let body: {
    instruction?: unknown;
    timeline?: unknown;
    editConfig?: unknown;
  };
  try {
    body = (await req.json()) as {
      instruction?: unknown;
      timeline?: unknown;
      editConfig?: unknown;
    };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const instruction =
    typeof body?.instruction === "string" ? body.instruction.trim() : "";
  if (instruction.length < 2 || instruction.length > 600) {
    return NextResponse.json(
      {
        ok: false,
        error: "Enter an editing instruction between 2 and 600 characters.",
      },
      { status: 400 },
    );
  }

  let transcript: Transcript;
  try {
    transcript = JSON.parse(project.transcriptJson) as Transcript;
    if (!Array.isArray(transcript.words) || !Array.isArray(transcript.segments)) {
      throw new Error("Invalid transcript shape");
    }
  } catch {
    return NextResponse.json(
      { ok: false, error: "Project transcript could not be read." },
      { status: 400 },
    );
  }

  const assets = getAssets(id);
  const mainAsset = assets.find((a) => a.kind === "main") ?? null;
  const readyBrollAssets = assets.filter(
    (a) =>
      a.kind === "broll" &&
      a.genStatus !== "generating" &&
      a.genStatus !== "failed",
  );

  const currentTimeline: TimelineDoc =
    extractClientTimeline(body.timeline) ??
    parseTimeline(project.timelineJson) ??
    synthesizeTimeline(project, transcript);

  const currentEditConfig: VideoEditConfig =
    body.editConfig && typeof body.editConfig === "object"
      ? normalizeVideoEditConfig(body.editConfig)
      : parseVideoEditConfig(project.editConfigJson);

  const currentFields: ProjectEditableFields = {
    captionFont: project.captionFont,
    musicFilename: project.musicFilename,
    musicVolume: project.musicVolume,
    showIntroOutro: project.showIntroOutro,
    introDurationSec: project.introDurationSec,
  };

  const mainDurationSec =
    mainAsset?.durationSeconds ??
    transcript.durationSeconds ??
    outputDuration(currentTimeline.mainSegments);

  const profile = getBusinessProfile();
  const venueType = getVenueType();
  const businessContact = [profile.website, profile.phone]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" / ");
  const musicTracks = listTracks().map((t) => ({
    filename: t.filename,
    label: t.label,
  }));
  const tenantId = getCurrentTenant().id;

  const brollForDirector = readyBrollAssets.map((a) => ({
    assetId: a.id,
    originalName: a.originalName,
    durationSeconds: a.durationSeconds ?? 4,
    visionSummary: parseVisionSummary(a.visionSummary),
  }));

  let directed;
  try {
    directed = await runAiVideoEdit({
      tenantId,
      instruction,
      transcript,
      timeline: currentTimeline,
      editConfig: currentEditConfig,
      fields: currentFields,
      mainAsset: mainAsset
        ? {
            assetId: mainAsset.id,
            originalName: mainAsset.originalName,
            durationSeconds: mainDurationSec,
          }
        : null,
      brollAssets: brollForDirector,
      businessName: profile.businessName,
      businessContact,
      venueType,
      musicTracks,
    });
  } catch (err) {
    if (err instanceof AiCapError) {
      return NextResponse.json(
        { ok: false, error: err.message },
        { status: 402 },
      );
    }
    const message =
      err instanceof Error
        ? err.message
        : "Could not generate an AI edit right now.";
    console.error(`[content-studio] ai-edit failed for project ${id}:`, err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }

  if (!directed.ok) {
    return NextResponse.json(
      { ok: false, error: directed.error },
      { status: 422 },
    );
  }

  const applied = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig,
    currentFields,
    transcript,
    mainDurationSec,
    mainAssetId: mainAsset?.id ?? null,
    validBrollAssets: brollForDirector.map((b) => ({
      id: b.assetId,
      durationSeconds: b.durationSeconds,
      bestStartSec: b.visionSummary?.bestStartSec,
    })),
    validCaptionFonts: CAPTION_FONTS.map((f) => f.name),
    validMusicFilenames: musicTracks.map((t) => t.filename),
    plan: directed.plan,
  });

  return NextResponse.json({
    ok: true,
    summary: directed.plan.summary,
    changes: applied.appliedChanges,
    timeline: applied.timeline,
    editConfig: applied.editConfig,
    fieldsPatch: applied.fieldsPatch,
    v2vSuggestion: applied.v2vSuggestion,
  });
}
