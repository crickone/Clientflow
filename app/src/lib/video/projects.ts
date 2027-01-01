import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { VideoAsset, VideoProject } from "@/lib/db/schema";
import {
  getCurrentTenant,
  getTenantDbById,
  runWithTenant,
  type TenantDb,
} from "@/lib/db/tenant";
import {
  adoptLegacyFiles,
  legacyProjectDir,
  projectDirFor,
} from "@/lib/video/uploadPaths";
import { referencedProjectFiles } from "@/lib/video/uploadSweep";
import { probe } from "@/lib/video/ffmpeg";
import { filterReadyAssets } from "@/lib/video/readyAssets";
import { saveClips } from "@/lib/video/saveClips";
import { transcribeVideo, type Transcript } from "@/lib/ai/transcribe";
import { planCut, type CutPlan } from "@/lib/ai/planCut";
import { autoPopulateLibraryBroll } from "@/lib/ai/matchLibraryBroll";
import { ensureAssetVisionSummaries } from "@/lib/ai/video/analyzeClip";
import {
  runAiVideoEdit,
  type AiEditDirectorInput,
  type RunAiVideoEditResult,
} from "@/lib/ai/video/aiEditDirector";
import { renderProject, type RenderInput } from "@/lib/video/render";
import { adSegmentsFromIds } from "@/lib/video/adCut";
import { CAPTION_FONTS } from "@/lib/video/captions";
import { listTracks, resolveTrackPath } from "@/lib/video/music";
import { computeKeepRanges, DEFAULT_TRIM_CONFIG } from "@/lib/video/trim";
import {
  outputDuration,
  parseTimeline,
  remapBrollSourceToOutput,
  resolveProjectTimeline,
  synthesizeTimeline,
  type MainSegment,
  type TimelineDoc,
} from "@/lib/video/timeline";
import {
  applyAiVideoEditPlan,
  type AiVideoV2vSuggestion,
  type ProjectEditableFields,
} from "@/lib/video/aiEditModel";
import {
  DEFAULT_VIDEO_EDIT_CONFIG,
  normalizeVideoEditConfig,
  parseVideoEditConfig,
  parseVisionSummary,
  type ClipVisionSummary,
  type VideoEditConfig,
} from "@/lib/video/styleModel";
import { resolveRasterLogoPath } from "@/lib/branding";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getDesignSystem } from "@/lib/design/system";
import { resolveVideoBrandStyle } from "@/lib/video/brandStyle";
import { getTheme, getVenueType } from "@/lib/settings";
import { AiCapError } from "@/lib/ai/usage";

/**
 * Distinguishes an expected "tenant is over its monthly AI cap" skip from a
 * genuine planning failure in the logs -- both already land the project on
 * "failed" with a message the operator can read (see setStatus calls below),
 * but conflating the two in server logs would make a capped tenant look like
 * a recurring bug every time planning/rendering runs.
 */
function logPlanOutcome(projectId: number, err: unknown): void {
  if (err instanceof AiCapError) {
    console.error(
      `[content-studio] plan skipped for ${projectId} — tenant is over its monthly AI cap`,
    );
  } else {
    console.error(`[content-studio] plan failed for ${projectId}:`, err);
  }
}

const adopted = new Set<string>();

/**
 * A project's folder, inside its tenant's: data/uploads/t<tenant>/<project>
 * (see ./uploadPaths for why). The tenant is the current one unless given
 * (the signed public video route has no session). The first time a project
 * is touched in this process, any of its files still in the old shared
 * location are moved across, so nothing goes missing in the moments after a
 * deploy, before the background sweep has reached it.
 */
export function uploadDir(projectId: number, tenantId?: number): string {
  const tid = tenantId ?? getCurrentTenant().id;
  const key = `${tid}:${projectId}`;
  if (!adopted.has(key)) {
    adopted.add(key);
    if (fs.existsSync(legacyProjectDir(projectId))) {
      try {
        const tdb =
          tenantId != null
            ? getTenantDbById(tenantId)
            : (db as unknown as TenantDb);
        adoptLegacyFiles(tid, projectId, referencedProjectFiles(tdb, projectId));
      } catch (err) {
        console.error(
          `[uploads] could not move project ${projectId} for tenant ${tid}:`,
          err,
        );
      }
    }
  }
  return projectDirFor(tid, projectId);
}

export function ensureUploadDir(projectId: number): string {
  const dir = uploadDir(projectId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export interface CreateProjectInput {
  name: string;
  aspectRatio: "9:16" | "1:1";
  targetSeconds: number;
  toneNotes: string | null;
  /** Default true: allow AI director to auto-pick library B-roll when none uploaded. */
  autoPickLibraryBroll?: boolean;
}

function resolveBrandCaptionFont(bodyFont: string | null | undefined): string {
  const wanted = (bodyFont ?? "").trim().toLowerCase();
  if (wanted) {
    const exact = CAPTION_FONTS.find((f) => f.name.toLowerCase() === wanted);
    if (exact) return exact.name;
  }
  return "Inter";
}

export function createProject(input: CreateProjectInput): VideoProject {
  let brandStyle = null;
  try {
    brandStyle = resolveVideoBrandStyle({
      designSystem: getDesignSystem(),
      theme: getTheme(),
      venueType: getVenueType(),
    });
  } catch {
    brandStyle = null;
  }

  const editConfig: VideoEditConfig = {
    ...DEFAULT_VIDEO_EDIT_CONFIG,
    captionStyle: "brand",
    captionAccentHex: null,
    ...(brandStyle?.fromDesignSystem
      ? {
          colorGrade: brandStyle.defaultColorGrade,
          punchInZoom: !brandStyle.isLightEditorial,
        }
      : {}),
    ...(input.autoPickLibraryBroll === false
      ? { autoPickLibraryBroll: false }
      : {}),
  };
  const captionFont = resolveBrandCaptionFont(brandStyle?.bodyFont);

  const [row] = db
    .insert(schema.videoProjects)
    .values({
      name: input.name,
      aspectRatio: input.aspectRatio,
      targetSeconds: input.targetSeconds,
      toneNotes: input.toneNotes,
      captionFont,
      // "Auto-cut a reel": trim silence on the first cut by default. Users can
      // turn it off via the pre-transcribe "First cut" toggle before
      // transcribing. Existing projects keep whatever value they already have.
      autoTrimSilence: true,
      editConfigJson: JSON.stringify(editConfig),
      status: "queued",
    })
    .returning()
    .all();
  return row;
}

/**
 * Remove a video project row, any attached `video_assets` rows, and its upload
 * directory on disk. Used for atomic rollback when initial clip ingestion fails.
 */
export function deleteProjectRecord(
  projectId: number,
  tenantId?: number,
): void {
  const tid = tenantId ?? getCurrentTenant().id;
  db.delete(schema.videoAssets)
    .where(eq(schema.videoAssets.projectId, projectId))
    .run();
  db.delete(schema.videoProjects)
    .where(eq(schema.videoProjects.id, projectId))
    .run();
  adopted.delete(`${tid}:${projectId}`);
  const dir = projectDirFor(tid, projectId);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`[content-studio] failed to remove upload dir ${dir}:`, err);
  }
}

export interface ProjectClipsInput {
  main?: File | null;
  stagedMain?: string | null;
  libraryMain?: string | null;
  broll?: File[];
  stagedBroll?: string[];
  libraryBroll?: string[];
}

export interface CreateProjectWithClipsOptions {
  /** Override clip ingestion in tests to simulate failures or avoid disk I/O. */
  ingestClips?: (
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
  ) => Promise<void>;
}

/**
 * Atomically create a `video_projects` row and ingest its initial clips.
 * If clip ingestion throws for any reason (missing library clip, bad staged
 * upload, disk error), the newly created project row, any partial assets, and
 * its upload directory on disk are removed so no orphaned project leaks.
 */
export async function createProjectWithClips(
  input: CreateProjectInput,
  clips: ProjectClipsInput,
  opts: CreateProjectWithClipsOptions = {},
): Promise<VideoProject> {
  const tenantId = getCurrentTenant().id;
  const project = createProject(input);
  const ingest = opts.ingestClips ?? saveClips;
  try {
    await ingest(project.id, tenantId, {
      main: clips.main ?? null,
      stagedMain: clips.stagedMain ?? null,
      libraryMain: clips.libraryMain ?? null,
      broll: clips.broll ?? [],
      stagedBroll: clips.stagedBroll ?? [],
      libraryBroll: clips.libraryBroll ?? [],
    });
    return project;
  } catch (err) {
    deleteProjectRecord(project.id, tenantId);
    throw err;
  }
}

export function getProject(id: number): VideoProject | null {
  const row = db
    .select()
    .from(schema.videoProjects)
    .where(eq(schema.videoProjects.id, id))
    .get();
  return row ?? null;
}

export function listProjects(): VideoProject[] {
  return db
    .select()
    .from(schema.videoProjects)
    .orderBy(desc(schema.videoProjects.createdAt))
    .all();
}

export function getAssets(projectId: number): VideoAsset[] {
  return db
    .select()
    .from(schema.videoAssets)
    .where(eq(schema.videoAssets.projectId, projectId))
    .all();
}

export function addAsset(input: {
  projectId: number;
  kind: "main" | "broll";
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  rotation?: number;
  /**
   * The rotation read from the file's own metadata -- what the browser applies
   * by itself. Equal to `rotation` at upload; they diverge once the operator
   * overrides. 0 when the file carries no rotation flag.
   */
  metaRotation?: number;
  /** AI-suggested clockwise rotation (sideways-shot footage); 0 = none. */
  suggestedRotation?: number;
}): VideoAsset {
  const [row] = db
    .insert(schema.videoAssets)
    .values({
      ...input,
      rotation: input.rotation ?? 0,
      metaRotation: input.metaRotation ?? 0,
      suggestedRotation: input.suggestedRotation ?? 0,
    })
    .returning()
    .all();
  return row;
}

/**
 * Insert or atomically replace a project's `main` video asset (used by Library
 * Reel assembly and post-QA scene re-stitching so callers never write raw SQL
 * against `video_assets`). Unlinks any superseded `main` MP4 on disk when the
 * filename changes so re-renders never leak orphaned files.
 */
export function replaceMainAsset(
  projectId: number,
  input: {
    filename: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds: number | null;
    width: number | null;
    height: number | null;
    rotation?: number;
    metaRotation?: number;
  },
): VideoAsset {
  const existing = getAssets(projectId).find((a) => a.kind === "main");
  if (!existing) {
    return addAsset({
      projectId,
      kind: "main",
      ...input,
    });
  }

  const prevFilename = existing.filename;
  const [updated] = db
    .update(schema.videoAssets)
    .set({
      filename: input.filename,
      originalName: input.originalName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      durationSeconds: input.durationSeconds,
      width: input.width,
      height: input.height,
      rotation: input.rotation ?? 0,
      metaRotation: input.metaRotation ?? 0,
    })
    .where(and(eq(schema.videoAssets.id, existing.id), eq(schema.videoAssets.projectId, projectId)))
    .returning()
    .all();

  if (prevFilename && prevFilename !== input.filename) {
    try {
      const prevPath = path.join(uploadDir(projectId), prevFilename);
      if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
    } catch {
      // best effort cleanup of superseded main MP4
    }
  }

  return updated;
}

/**
 * Atomically publish a finished rendered MP4 on a project: stamps `"rendered"`,
 * sets `outputFilename`, clears `generationStage`, and unlinks any superseded
 * pre-QA draft output MP4 so Export unlocks strictly once on the verified file.
 */
export function publishRenderedOutput(
  projectId: number,
  outputFilename: string,
  opts: { previousOutputFilename?: string | null } = {},
): void {
  setStatus(projectId, "rendered", {
    outputFilename,
    error: null,
    generationStage: null,
  });

  const prev = opts.previousOutputFilename?.trim();
  if (prev && prev !== outputFilename) {
    try {
      const prevPath = path.join(uploadDir(projectId), prev);
      if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
    } catch {
      // best effort cleanup of superseded draft output MP4
    }
  }
}

// ── Unified Project Status & Transition Guards ──────────────────────────────

export type ProjectStatus = VideoProject["status"];
export type ProjectAction = "transcribe" | "plan" | "render" | "edit" | "ai-edit";

export const ACTIVE_PROJECT_STATUSES: ReadonlySet<ProjectStatus> = new Set([
  "transcribing",
  "planning",
  "rendering",
]);

export function isProjectBusy(status: ProjectStatus): boolean {
  return ACTIVE_PROJECT_STATUSES.has(status);
}

/**
 * True when the project has a saved plan that `renderProjectPipeline` can
 * render directly without re-running Claude planning: EITHER an editable
 * non-empty `timelineJson` OR a legacy `planJson`.
 */
export function hasRenderablePlan(
  project: Pick<VideoProject, "timelineJson" | "planJson">,
): boolean {
  const timeline = parseTimeline(project.timelineJson);
  if (timeline && timeline.mainSegments.length > 0) return true;
  if (project.planJson) {
    try {
      const parsed = JSON.parse(project.planJson) as { brollInserts?: unknown };
      if (parsed && Array.isArray(parsed.brollInserts)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export type ProjectTransitionCheck =
  | { ok: true }
  | { ok: false; status: 400 | 409; error: string };

export class ProjectTransitionError extends Error {
  readonly httpStatus: 400 | 409;

  constructor(message: string, httpStatus: 400 | 409) {
    super(message);
    this.name = "ProjectTransitionError";
    this.httpStatus = httpStatus;
  }
}

export function canTranscribeProject(
  project: Pick<VideoProject, "status">,
): ProjectTransitionCheck {
  if (project.status === "transcribing") {
    return { ok: false, status: 409, error: "Already transcribing." };
  }
  if (isProjectBusy(project.status)) {
    return {
      ok: false,
      status: 409,
      error: `Cannot transcribe while project status is "${project.status}". Wait for the current run to finish.`,
    };
  }
  return { ok: true };
}

export function canEditProject(
  project: Pick<VideoProject, "status">,
): ProjectTransitionCheck {
  if (isProjectBusy(project.status)) {
    return {
      ok: false,
      status: 409,
      error: `Cannot edit project while status is "${project.status}". Wait for the current run to finish.`,
    };
  }
  return { ok: true };
}

export function canPlanProject(
  project: Pick<VideoProject, "status" | "transcriptJson">,
): ProjectTransitionCheck {
  if (
    project.status !== "transcribed" &&
    project.status !== "rendered" &&
    project.status !== "failed"
  ) {
    return {
      ok: false,
      status: 409,
      error: `Cannot plan from status "${project.status}".`,
    };
  }
  if (!project.transcriptJson) {
    return {
      ok: false,
      status: 400,
      error: "Project has no transcript yet.",
    };
  }
  return { ok: true };
}

export function canRenderProject(
  project: Pick<
    VideoProject,
    "status" | "transcriptJson" | "timelineJson" | "planJson"
  >,
  opts: { useSavedPlan?: boolean } = {},
): ProjectTransitionCheck {
  if (
    project.status !== "transcribed" &&
    project.status !== "rendered" &&
    project.status !== "failed"
  ) {
    return {
      ok: false,
      status: 409,
      error: `Cannot start render from status "${project.status}".`,
    };
  }
  if (!project.transcriptJson) {
    return {
      ok: false,
      status: 400,
      error: "Project has no transcript yet.",
    };
  }
  if (opts.useSavedPlan && !hasRenderablePlan(project)) {
    return {
      ok: false,
      status: 400,
      error: "No saved plan to render — generate the reel first.",
    };
  }
  return { ok: true };
}

export function assertProjectCanTransition(
  project: Pick<
    VideoProject,
    "status" | "transcriptJson" | "timelineJson" | "planJson"
  >,
  action: ProjectAction,
  opts: { useSavedPlan?: boolean } = {},
): void {
  let check: ProjectTransitionCheck;
  switch (action) {
    case "transcribe":
      check = canTranscribeProject(project);
      break;
    case "plan":
      check = canPlanProject(project);
      break;
    case "render":
      check = canRenderProject(project, opts);
      break;
    case "edit":
      check = canEditProject(project);
      break;
    case "ai-edit": {
      const editCheck = canEditProject(project);
      if (!editCheck.ok) {
        check = editCheck;
      } else if (!project.transcriptJson) {
        check = {
          ok: false,
          status: 400,
          error: "Project has no transcript yet. Transcribe the video first.",
        };
      } else {
        check = { ok: true };
      }
      break;
    }
  }
  if (!check.ok) {
    throw new ProjectTransitionError(check.error, check.status);
  }
}

export function setStatus(
  id: number,
  status: ProjectStatus,
  patch: {
    error?: string | null;
    generationStage?: string | null;
    transcriptJson?: string | null;
    planJson?: string | null;
    timelineJson?: string | null;
    editConfigJson?: string | null;
    outputFilename?: string | null;
  } = {},
): void {
  const clearStage =
    (status === "rendered" || status === "failed" || status === "transcribed") &&
    !("generationStage" in patch);
  db.update(schema.videoProjects)
    .set({
      status,
      ...("error" in patch ? { error: patch.error ?? null } : {}),
      ...("generationStage" in patch
        ? { generationStage: patch.generationStage ?? null }
        : clearStage
          ? { generationStage: null }
          : {}),
      ...("transcriptJson" in patch
        ? { transcriptJson: patch.transcriptJson ?? null }
        : {}),
      ...("planJson" in patch ? { planJson: patch.planJson ?? null } : {}),
      ...("timelineJson" in patch
        ? { timelineJson: patch.timelineJson ?? null }
        : {}),
      ...("editConfigJson" in patch
        ? { editConfigJson: patch.editConfigJson ?? null }
        : {}),
      ...("outputFilename" in patch
        ? { outputFilename: patch.outputFilename ?? null }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.videoProjects.id, id))
    .run();
}

export function setProjectStage(id: number, stage: string | null): void {
  db.update(schema.videoProjects)
    .set({ generationStage: stage, updatedAt: new Date() })
    .where(eq(schema.videoProjects.id, id))
    .run();
}

/**
 * Persist user edits made on the project page: transcript fixes, plan edits,
 * post-production style config, or caption font choice. Each field is optional;
 * pass only what changed.
 */
export function updateProjectFields(
  id: number,
  patch: {
    name?: string;
    transcriptJson?: string;
    planJson?: string;
    timelineJson?: string;
    editConfigJson?: string | null;
    captionFont?: string;
    musicFilename?: string | null;
    musicVolume?: number;
    autoTrimSilence?: boolean;
    showIntroOutro?: boolean;
    introDurationSec?: number;
    targetSeconds?: number;
    toneNotes?: string | null;
  },
): void {
  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.transcriptJson !== undefined)
    update.transcriptJson = patch.transcriptJson;
  if (patch.planJson !== undefined) update.planJson = patch.planJson;
  if (patch.timelineJson !== undefined)
    update.timelineJson = patch.timelineJson;
  if (patch.editConfigJson !== undefined)
    update.editConfigJson = patch.editConfigJson;
  if (patch.captionFont !== undefined) update.captionFont = patch.captionFont;
  if (patch.musicFilename !== undefined)
    update.musicFilename = patch.musicFilename;
  if (patch.targetSeconds !== undefined)
    update.targetSeconds = patch.targetSeconds;
  if (patch.toneNotes !== undefined)
    update.toneNotes = patch.toneNotes;
  if (patch.musicVolume !== undefined) update.musicVolume = patch.musicVolume;
  if (patch.autoTrimSilence !== undefined)
    update.autoTrimSilence = patch.autoTrimSilence;
  if (patch.showIntroOutro !== undefined)
    update.showIntroOutro = patch.showIntroOutro;
  if (patch.introDurationSec !== undefined)
    update.introDurationSec = patch.introDurationSec;
  db.update(schema.videoProjects)
    .set(update)
    .where(eq(schema.videoProjects.id, id))
    .run();
}

/**
 * Compute the silence-trimmed output duration for a project when auto-trim is
 * enabled and a word-level transcript is present.
 */
export function computeTrimmedOutputDuration(
  project: Pick<VideoProject, "autoTrimSilence" | "transcriptJson">,
): number | null {
  if (!project.autoTrimSilence || !project.transcriptJson) return null;
  try {
    const transcript = JSON.parse(project.transcriptJson) as {
      durationSeconds?: number;
      words?: Array<{ word: string; start: number; end: number }>;
    };
    if (
      Array.isArray(transcript.words) &&
      typeof transcript.durationSeconds === "number"
    ) {
      const ranges = computeKeepRanges(
        transcript.words,
        transcript.durationSeconds,
        DEFAULT_TRIM_CONFIG,
      );
      return ranges.reduce((sum, r) => sum + (r.end - r.start), 0);
    }
  } catch {
    return null;
  }
  return null;
}

// ── Shared Manual Project Patch ─────────────────────────────────────────────

export interface ManualTranscriptShape {
  language?: string;
  durationSeconds?: number;
  text?: string;
  words?: Array<{ word: string; start: number; end: number }>;
  segments?: Array<{ id: number; start: number; end: number; text: string }>;
}

export interface ManualPlanShape {
  brollInserts?: Array<{
    startSec: number;
    endSec: number;
    brollAssetId: number;
    reason?: string;
    brollStartSec?: number;
  }>;
}

export interface ManualProjectPatchInput {
  transcript?: ManualTranscriptShape;
  plan?: ManualPlanShape;
  timeline?: {
    mainSegments?: Array<{ sourceStart: number; sourceEnd: number }>;
    brollInserts?: ManualPlanShape["brollInserts"];
  };
  captionFont?: string;
  musicFilename?: string | null;
  musicVolume?: number;
  autoTrimSilence?: boolean;
  showIntroOutro?: boolean;
  introDurationSec?: number;
  editConfig?: unknown;
}

export type ManualProjectPatchResult =
  | { ok: true; project: VideoProject; assets: VideoAsset[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * Validate and persist manual editor edits to a video project (transcript,
 * B-roll plan, editable timeline, caption font, music track/volume, intro
 * settings, and post-production style config). Rejects edits while a pipeline
 * step is actively running.
 */
export function applyManualProjectPatch(
  projectId: number,
  body: ManualProjectPatchInput,
): ManualProjectPatchResult {
  const project = getProject(projectId);
  if (!project) {
    return { ok: false, status: 404, error: "Project not found." };
  }
  const editCheck = canEditProject(project);
  if (!editCheck.ok) {
    return editCheck;
  }

  const patch: {
    transcriptJson?: string;
    planJson?: string;
    timelineJson?: string;
    editConfigJson?: string;
    captionFont?: string;
    musicFilename?: string | null;
    musicVolume?: number;
    autoTrimSilence?: boolean;
    showIntroOutro?: boolean;
    introDurationSec?: number;
  } = {};

  if (body.transcript !== undefined) {
    const t = body.transcript;
    if (
      !t ||
      typeof t.language !== "string" ||
      typeof t.durationSeconds !== "number" ||
      !Array.isArray(t.words) ||
      !Array.isArray(t.segments)
    ) {
      return { ok: false, status: 400, error: "Transcript shape is invalid." };
    }
    for (const w of t.words) {
      if (
        !w ||
        typeof w.word !== "string" ||
        typeof w.start !== "number" ||
        typeof w.end !== "number" ||
        w.end < w.start
      ) {
        return { ok: false, status: 400, error: "Transcript words are invalid." };
      }
    }
    patch.transcriptJson = JSON.stringify(t);
  }

  if (body.plan !== undefined) {
    const p = body.plan;
    if (!p || !Array.isArray(p.brollInserts)) {
      return { ok: false, status: 400, error: "Plan shape is invalid." };
    }
    const assets = getAssets(projectId);
    const brollIds = new Set(
      assets.filter((a) => a.kind === "broll").map((a) => a.id),
    );
    const inserts: Array<{
      startSec: number;
      endSec: number;
      brollAssetId: number;
      reason: string;
      brollStartSec: number;
    }> = [];
    const seenAssets = new Set<number>();
    for (const ins of p.brollInserts) {
      if (
        !ins ||
        typeof ins.startSec !== "number" ||
        typeof ins.endSec !== "number" ||
        typeof ins.brollAssetId !== "number"
      ) {
        return { ok: false, status: 400, error: "Plan insert fields are invalid." };
      }
      if (ins.endSec <= ins.startSec + 0.4) {
        return {
          ok: false,
          status: 400,
          error: `B-roll at ${ins.startSec.toFixed(2)}s is too short — needs at least 0.5s.`,
        };
      }
      if (!brollIds.has(ins.brollAssetId)) {
        return {
          ok: false,
          status: 400,
          error: `Unknown B-roll asset ${ins.brollAssetId}.`,
        };
      }
      if (seenAssets.has(ins.brollAssetId)) {
        return {
          ok: false,
          status: 400,
          error: "Each B-roll clip can only be used once per video.",
        };
      }
      seenAssets.add(ins.brollAssetId);
      const brollStart =
        typeof ins.brollStartSec === "number" && ins.brollStartSec > 0
          ? Number(ins.brollStartSec.toFixed(2))
          : 0;
      inserts.push({
        startSec: Number(ins.startSec.toFixed(2)),
        endSec: Number(ins.endSec.toFixed(2)),
        brollAssetId: ins.brollAssetId,
        reason: String(ins.reason ?? "manual edit"),
        brollStartSec: brollStart,
      });
    }
    inserts.sort((a, b) => a.startSec - b.startSec);
    for (let i = 1; i < inserts.length; i++) {
      if (inserts[i].startSec < inserts[i - 1].endSec + 1) {
        return {
          ok: false,
          status: 400,
          error: "B-roll inserts overlap — leave at least 1s between them.",
        };
      }
    }
    patch.planJson = JSON.stringify({ brollInserts: inserts });
  }

  if (body.timeline !== undefined) {
    const tl = body.timeline;
    if (!tl || !Array.isArray(tl.mainSegments) || tl.mainSegments.length === 0) {
      return {
        ok: false,
        status: 400,
        error: "Timeline needs at least one main segment.",
      };
    }
    for (const s of tl.mainSegments) {
      if (
        !s ||
        typeof s.sourceStart !== "number" ||
        typeof s.sourceEnd !== "number" ||
        s.sourceEnd <= s.sourceStart
      ) {
        return {
          ok: false,
          status: 400,
          error: "A main segment has invalid bounds.",
        };
      }
    }
    const inserts = Array.isArray(tl.brollInserts) ? tl.brollInserts : [];
    const assets = getAssets(projectId);
    const brollIds = new Set(
      assets.filter((a) => a.kind === "broll").map((a) => a.id),
    );
    const cleanInserts: NonNullable<ManualPlanShape["brollInserts"]> = [];
    for (const ins of inserts) {
      if (
        !ins ||
        typeof ins.startSec !== "number" ||
        typeof ins.endSec !== "number" ||
        typeof ins.brollAssetId !== "number" ||
        ins.endSec <= ins.startSec
      ) {
        return {
          ok: false,
          status: 400,
          error: "A b-roll insert is invalid.",
        };
      }
      // Self-heal references to since-deleted assets so stale inserts never wedge autosave.
      if (!brollIds.has(ins.brollAssetId)) continue;
      cleanInserts.push({
        startSec: Number(ins.startSec.toFixed(3)),
        endSec: Number(ins.endSec.toFixed(3)),
        brollAssetId: ins.brollAssetId,
        reason: String(ins.reason ?? "manual edit"),
        brollStartSec:
          typeof ins.brollStartSec === "number" && ins.brollStartSec > 0
            ? Number(ins.brollStartSec.toFixed(3))
            : 0,
      });
    }
    patch.timelineJson = JSON.stringify({
      mainSegments: tl.mainSegments.map((s) => ({
        sourceStart: Number(s.sourceStart.toFixed(3)),
        sourceEnd: Number(s.sourceEnd.toFixed(3)),
      })),
      brollInserts: cleanInserts,
    });
  }

  if (body.captionFont !== undefined) {
    if (!CAPTION_FONTS.some((f) => f.name === body.captionFont)) {
      return { ok: false, status: 400, error: "Unknown caption font." };
    }
    patch.captionFont = body.captionFont;
  }

  if (body.musicFilename !== undefined) {
    if (body.musicFilename === null || body.musicFilename === "") {
      patch.musicFilename = null;
    } else {
      const tracks = listTracks();
      if (!tracks.some((t) => t.filename === body.musicFilename)) {
        return { ok: false, status: 400, error: "Unknown music track." };
      }
      patch.musicFilename = body.musicFilename;
    }
  }

  if (body.musicVolume !== undefined) {
    const v = Number(body.musicVolume);
    if (!Number.isFinite(v) || v < 0 || v > 1) {
      return {
        ok: false,
        status: 400,
        error: "Music volume must be between 0 and 1.",
      };
    }
    patch.musicVolume = v;
  }

  if (body.autoTrimSilence !== undefined) {
    patch.autoTrimSilence = !!body.autoTrimSilence;
  }

  if (body.showIntroOutro !== undefined) {
    patch.showIntroOutro = !!body.showIntroOutro;
  }

  if (body.introDurationSec !== undefined) {
    const v = Number(body.introDurationSec);
    if (!Number.isFinite(v) || v < 0.5 || v > 10) {
      return {
        ok: false,
        status: 400,
        error: "Intro length must be between 0.5 and 10 seconds.",
      };
    }
    patch.introDurationSec = v;
  }

  if (body.editConfig !== undefined) {
    if (body.editConfig !== null && typeof body.editConfig !== "object") {
      return { ok: false, status: 400, error: "editConfig must be an object." };
    }
    patch.editConfigJson = JSON.stringify(
      normalizeVideoEditConfig(body.editConfig),
    );
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, status: 400, error: "Nothing to update." };
  }

  updateProjectFields(projectId, patch);
  const refreshed = getProject(projectId);
  if (!refreshed) {
    return { ok: false, status: 404, error: "Project not found." };
  }
  return { ok: true, project: refreshed, assets: getAssets(projectId) };
}

// ── Shared Conversational AI Edit ───────────────────────────────────────────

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
    const { sourceStart, sourceEnd } = s as {
      sourceStart: number;
      sourceEnd: number;
    };
    if (
      !Number.isFinite(sourceStart) ||
      !Number.isFinite(sourceEnd) ||
      sourceEnd <= sourceStart
    ) {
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
          typeof ins.brollStartSec === "number" &&
          Number.isFinite(ins.brollStartSec)
            ? ins.brollStartSec
            : 0,
        ...(typeof ins.reason === "string" ? { reason: ins.reason } : {}),
      });
    }
  }
  return { mainSegments, brollInserts };
}

export interface ConversationalAiEditAdapters {
  runAiEdit?: (input: AiEditDirectorInput) => Promise<RunAiVideoEditResult>;
}

export interface ConversationalAiEditOptions {
  /**
   * When true (Adonis chat tool), persists the updated timeline, editConfig,
   * and field patches directly to SQLite. When false (UI editor "Ask AI to
   * Edit"), returns the computed patch without mutating DB so the editor can
   * push onto its undo stack and save through its normal PATCH flow.
   */
  persist: boolean;
  /** Optional unsaved timeline from the UI editor. */
  clientTimeline?: unknown;
  /** Optional unsaved editConfig from the UI editor. */
  clientEditConfig?: unknown;
  /** Maximum allowed instruction length (defaults to 1200; UI route sets 600). */
  maxInstructionLength?: number;
  /** Injectable test adapter overriding the Claude AI edit director call. */
  adapters?: ConversationalAiEditAdapters;
}

export type ConversationalAiEditResult =
  | {
      ok: true;
      summary: string;
      appliedChanges: string[];
      timeline: TimelineDoc;
      editConfig: VideoEditConfig;
      fieldsPatch: Partial<ProjectEditableFields>;
      v2vSuggestion: AiVideoV2vSuggestion | null;
    }
  | {
      ok: false;
      status: 400 | 402 | 404 | 409 | 422 | 500;
      error: string;
      code:
        | "not_found"
        | "busy"
        | "invalid_input"
        | "ai_cap"
        | "director_rejected"
        | "internal";
    };

/**
 * Single canonical conversational AI video editor shared by both the UI
 * `/api/content-studio/projects/[id]/ai-edit` endpoint (`persist: false`) and
 * the Adonis `edit_video_project` tool (`persist: true`).
 */
export async function applyConversationalAiEdit(
  projectId: number,
  rawInstruction: string,
  opts: ConversationalAiEditOptions,
): Promise<ConversationalAiEditResult> {
  const project = Number.isInteger(projectId) ? getProject(projectId) : null;
  if (!project) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      error: "Project not found.",
    };
  }

  const editCheck = canEditProject(project);
  if (!editCheck.ok) {
    return {
      ok: false,
      status: editCheck.status,
      code: "busy",
      error: editCheck.error,
    };
  }

  if (!project.transcriptJson) {
    return {
      ok: false,
      status: 400,
      code: "invalid_input",
      error: "Project has no transcript yet. Transcribe the video first.",
    };
  }

  const maxLen = opts.maxInstructionLength ?? 1200;
  const instruction =
    typeof rawInstruction === "string" ? rawInstruction.trim() : "";
  if (instruction.length < 2 || instruction.length > maxLen) {
    return {
      ok: false,
      status: 400,
      code: "invalid_input",
      error: `Enter an editing instruction between 2 and ${maxLen} characters.`,
    };
  }

  let transcript: Transcript;
  try {
    transcript = JSON.parse(project.transcriptJson) as Transcript;
    if (
      !Array.isArray(transcript.words) ||
      !Array.isArray(transcript.segments)
    ) {
      throw new Error("Invalid transcript shape");
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "invalid_input",
      error: "Project transcript could not be read.",
    };
  }

  const allAssets = getAssets(projectId);
  const mainAsset =
    filterReadyAssets(allAssets, "main")[0] ??
    allAssets.find((a) => a.kind === "main") ??
    null;
  const readyBrollAssets = filterReadyAssets(allAssets, "broll");

  const currentTimeline: TimelineDoc =
    extractClientTimeline(opts.clientTimeline) ??
    resolveProjectTimeline(project, transcript);

  const currentEditConfig: VideoEditConfig =
    opts.clientEditConfig && typeof opts.clientEditConfig === "object"
      ? normalizeVideoEditConfig(opts.clientEditConfig)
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
    .map((s) => (s ?? "").trim())
    .filter(Boolean)
    .join(" · ");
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

  const runEdit = opts.adapters?.runAiEdit ?? runAiVideoEdit;
  let directed: RunAiVideoEditResult;
  try {
    directed = await runEdit({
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
      businessName: profile.businessName || "Your Studio",
      businessContact,
      venueType,
      musicTracks,
    });
  } catch (err) {
    if (err instanceof AiCapError) {
      return {
        ok: false,
        status: 402,
        code: "ai_cap",
        error: err.message,
      };
    }
    const message =
      err instanceof Error
        ? err.message
        : "Could not generate an AI edit right now.";
    console.error(
      `[content-studio] ai-edit failed for project ${projectId}:`,
      err,
    );
    return {
      ok: false,
      status: 500,
      code: "internal",
      error: message,
    };
  }

  if (!directed.ok) {
    return {
      ok: false,
      status: 422,
      code: "director_rejected",
      error: directed.error,
    };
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
      ...(b.visionSummary ? { bestStartSec: b.visionSummary.bestStartSec } : {}),
    })),
    validCaptionFonts: CAPTION_FONTS.map((f) => f.name),
    validMusicFilenames: musicTracks.map((t) => t.filename),
    plan: directed.plan,
  });

  if (opts.persist) {
    updateProjectFields(projectId, {
      timelineJson: JSON.stringify(applied.timeline),
      editConfigJson: JSON.stringify(applied.editConfig),
      ...applied.fieldsPatch,
    });
  }

  return {
    ok: true,
    summary: directed.plan.summary,
    appliedChanges: applied.appliedChanges,
    timeline: applied.timeline,
    editConfig: applied.editConfig,
    fieldsPatch: applied.fieldsPatch,
    v2vSuggestion: applied.v2vSuggestion,
  };
}

// ── Single Post-Production Pipeline (Transcribe -> Plan -> Render) ──────────

export interface VideoPipelineAdapters {
  transcribe?: (filePath: string) => Promise<Transcript>;
  autoPopulateLibraryBroll?: typeof autoPopulateLibraryBroll;
  ensureVision?: (
    projectId: number,
    tenantId: number,
  ) => Promise<Map<number, ClipVisionSummary>>;
  planEdit?: typeof planCut;
  render?: (input: RenderInput) => Promise<void>;
  resolveLogoPath?: () => Promise<string | null>;
}

/**
 * Merge AI director suggestions (hook title, colour grade, caption style,
 * landscape framing) into the project's edit config WITHOUT clobbering manual
 * user choices.
 */
function mergeDirectorSuggestions(
  existingJson: string | null | undefined,
  plan: CutPlan,
  mainVision: ClipVisionSummary | null,
  isInitialPlan: boolean,
): VideoEditConfig {
  const current = parseVideoEditConfig(existingJson);
  const next: VideoEditConfig = { ...current };

  if (!next.hookTitle && plan.suggestedHookTitle) {
    next.hookTitle = plan.suggestedHookTitle;
  }
  if (next.colorGrade === "none" && plan.suggestedColorGrade) {
    next.colorGrade = plan.suggestedColorGrade;
  }
  // Preserve automatic brand-matched captions ("brand") so every video keeps
  // its slick business design-system look without manual switching.
  if (
    isInitialPlan &&
    next.captionStyle !== "brand" &&
    next.captionStyle === DEFAULT_VIDEO_EDIT_CONFIG.captionStyle &&
    plan.suggestedCaptionStyle
  ) {
    next.captionStyle = plan.suggestedCaptionStyle;
  }
  if (
    next.cropOffsetX === 0 &&
    typeof mainVision?.cropOffsetX === "number" &&
    Math.abs(mainVision.cropOffsetX) >= 0.15
  ) {
    next.cropOffsetX = mainVision.cropOffsetX;
  }
  return next;
}

function buildPlannedTimeline(
  project: {
    autoTrimSilence: boolean;
    targetSeconds: number;
    timelineJson: string | null;
  },
  transcript: Transcript,
  plan: CutPlan,
  autoStoryCut: boolean,
): TimelineDoc {
  let mainSegments: MainSegment[] | null = null;
  if (autoStoryCut && plan.storyOrder && plan.storyOrder.length > 0) {
    const maxSec = Math.max(8, Math.min(180, project.targetSeconds || 45));
    const storySegs = adSegmentsFromIds(
      plan.storyOrder,
      transcript.segments,
      transcript.words,
      transcript.durationSeconds,
      maxSec,
    );
    if (storySegs.length > 0) {
      mainSegments = storySegs;
    }
  }

  if (!mainSegments) {
    const existing = parseTimeline(project.timelineJson);
    if (existing && existing.mainSegments.length > 0) {
      mainSegments = existing.mainSegments;
    } else {
      mainSegments = synthesizeTimeline(
        { autoTrimSilence: project.autoTrimSilence, planJson: null },
        transcript,
      ).mainSegments;
    }
  }

  const brollInserts = remapBrollSourceToOutput(
    plan.brollInserts.map((b) => ({
      startSec: b.startSec,
      endSec: b.endSec,
      brollAssetId: b.brollAssetId,
      brollStartSec: b.brollStartSec ?? 0,
      reason: b.reason ?? "",
    })),
    mainSegments,
  );

  return { mainSegments, brollInserts };
}

export interface PlanProjectPipelineOptions {
  /** Override transcript (e.g. fresh transcription or ad output-time transcript). */
  transcript?: Transcript;
  /** Override tone notes passed to B-roll matching and cut planning. */
  toneNotes?: string | null;
  /** Override hook-first story reordering. */
  autoStoryCut?: boolean;
  /** Override whether library B-roll is auto-picked when none are attached. */
  autoPickLibraryBroll?: boolean;
  /** Treat as initial plan when merging director suggestions. */
  isInitialPlan?: boolean;
  /** Pre-built main segments (e.g. paid video ads) kept verbatim. */
  fixedMainSegments?: MainSegment[];
  /**
   * Set true when `transcript` is already mapped into output-timeline
   * coordinates (so `plan.brollInserts` are already in output coords and must
   * not be remapped through `fixedMainSegments` a second time).
   */
  brollInOutputCoords?: boolean;
  /** Skip merging AI style/hook suggestions into editConfig (e.g. paid ads). */
  skipStyleSuggestions?: boolean;
  /** Injectable test adapters. */
  adapters?: VideoPipelineAdapters;
}

export interface PlanProjectPipelineResult {
  plan: CutPlan;
  timeline: TimelineDoc;
  editConfig: VideoEditConfig;
  brollAssets: VideoAsset[];
}

/**
 * Single core planning pipeline: auto-populate studio library B-roll (when
 * none are attached and enabled) -> run vision clip analysis -> plan B-roll
 * cutaways + director suggestions -> synthesize/remap editable timeline.
 *
 * Shared by `transcribeProject`, `planProject`, `renderProjectPipeline`, and
 * `app/src/lib/ads/videoAds.ts`.
 */
export async function planProjectPipeline(
  projectId: number,
  opts: PlanProjectPipelineOptions = {},
): Promise<PlanProjectPipelineResult> {
  const tenantId = getCurrentTenant().id;
  const project = getProject(projectId);
  if (!project) throw new Error("Project not found.");

  const transcript =
    opts.transcript ??
    (project.transcriptJson
      ? (JSON.parse(project.transcriptJson) as Transcript)
      : null);
  if (!transcript) {
    throw new Error("Project has no transcript yet.");
  }

  let assets = getAssets(projectId);
  const mainAsset =
    filterReadyAssets(assets, "main")[0] ??
    assets.find((a) => a.kind === "main") ??
    null;
  let brollAssets = filterReadyAssets(assets, "broll");

  const currentEdit = parseVideoEditConfig(project.editConfigJson);
  const toneNotes =
    opts.toneNotes !== undefined ? opts.toneNotes : (project.toneNotes ?? null);
  const allowAutoPick =
    opts.autoPickLibraryBroll ?? currentEdit.autoPickLibraryBroll !== false;

  if (brollAssets.length === 0 && allowAutoPick) {
    const matchBroll =
      opts.adapters?.autoPopulateLibraryBroll ?? autoPopulateLibraryBroll;
    const added = await matchBroll({
      projectId,
      tenantId,
      transcript,
      toneNotes,
      existingOriginalNames: assets.map((a) => a.originalName),
    });
    if (added.length > 0) {
      assets = getAssets(projectId);
      brollAssets = filterReadyAssets(assets, "broll");
    }
  }

  const ensureVision =
    opts.adapters?.ensureVision ?? ensureAssetVisionSummaries;
  const summaries = await ensureVision(projectId, tenantId);

  const autoStoryCut =
    typeof opts.autoStoryCut === "boolean"
      ? opts.autoStoryCut
      : Boolean(currentEdit.autoStoryCut);

  const runCutPlan = opts.adapters?.planEdit ?? planCut;
  const plan = await runCutPlan({
    transcript,
    broll: brollAssets.map((b) => ({
      assetId: b.id,
      originalName: b.originalName,
      durationSeconds: b.durationSeconds ?? 4,
      visionSummary: summaries.get(b.id) ?? parseVisionSummary(b.visionSummary),
    })),
    toneNotes,
    tenantId,
    targetSeconds: project.targetSeconds,
    venueType: getVenueType(),
    ...(opts.fixedMainSegments ? {} : { autoStoryCut }),
  });

  const mainVision = mainAsset
    ? (summaries.get(mainAsset.id) ?? parseVisionSummary(mainAsset.visionSummary))
    : null;

  let mergedEdit: VideoEditConfig;
  if (opts.skipStyleSuggestions) {
    mergedEdit = currentEdit;
  } else {
    mergedEdit = mergeDirectorSuggestions(
      project.editConfigJson,
      plan,
      mainVision,
      opts.isInitialPlan ?? !project.planJson,
    );
    if (typeof opts.autoStoryCut === "boolean") {
      mergedEdit.autoStoryCut = opts.autoStoryCut;
    }
  }

  let timeline: TimelineDoc;
  if (opts.fixedMainSegments) {
    const normalizedInserts = plan.brollInserts.map((b) => ({
      startSec: b.startSec,
      endSec: b.endSec,
      brollAssetId: b.brollAssetId,
      brollStartSec: b.brollStartSec ?? 0,
      reason: b.reason ?? "",
    }));
    timeline = {
      mainSegments: opts.fixedMainSegments,
      brollInserts: opts.brollInOutputCoords
        ? normalizedInserts
        : remapBrollSourceToOutput(normalizedInserts, opts.fixedMainSegments),
    };
  } else {
    timeline = buildPlannedTimeline(project, transcript, plan, autoStoryCut);
  }

  return { plan, timeline, editConfig: mergedEdit, brollAssets };
}

/**
 * Awaitable planning step: sets status `"planning"`, runs the shared
 * `planProjectPipeline`, persists plan/timeline/editConfig, and returns the
 * project to `"transcribed"` (or sets `"failed"` and rethrows on error).
 */
export async function planProject(
  projectId: number,
  opts: {
    autoStoryCut?: boolean;
    adapters?: VideoPipelineAdapters;
  } = {},
): Promise<PlanProjectPipelineResult> {
  try {
    const project = getProject(projectId);
    if (!project) throw new Error("Project not found.");
    if (!project.transcriptJson) {
      throw new Error("Project has no transcript yet.");
    }

    setStatus(projectId, "planning", { error: null });
    const result = await planProjectPipeline(projectId, {
      autoStoryCut: opts.autoStoryCut,
      adapters: opts.adapters,
    });

    setStatus(projectId, "transcribed", {
      planJson: JSON.stringify(result.plan),
      timelineJson: JSON.stringify(result.timeline),
      editConfigJson: JSON.stringify(result.editConfig),
      error: null,
    });
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logPlanOutcome(projectId, err);
    setStatus(projectId, "failed", { error: message });
    throw err;
  }
}

export interface TranscribeProjectResult {
  transcript: Transcript;
  plan: CutPlan | null;
  timeline: TimelineDoc | null;
  editConfig: VideoEditConfig | null;
}

/**
 * Awaitable transcription + initial planning pipeline: transcribes the main
 * clip, then runs the shared `planProjectPipeline` (guarded so a planning
 * error such as an AI cap still saves the transcript cleanly) before landing
 * on `"transcribed"`.
 */
export async function transcribeProject(
  projectId: number,
  opts: {
    skipPlanning?: boolean;
    adapters?: VideoPipelineAdapters;
  } = {},
): Promise<TranscribeProjectResult> {
  try {
    setStatus(projectId, "transcribing", { error: null });
    const main = filterReadyAssets(getAssets(projectId), "main")[0];
    if (!main) throw new Error("No main video uploaded.");

    const filePath = path.join(uploadDir(projectId), main.filename);
    const transcribe = opts.adapters?.transcribe ?? transcribeVideo;
    const transcript = await transcribe(filePath);

    const project = getProject(projectId);
    let planned: PlanProjectPipelineResult | null = null;

    if (!opts.skipPlanning && project && transcript.segments.length > 0) {
      setStatus(projectId, "planning", { error: null });
      try {
        planned = await planProjectPipeline(projectId, {
          transcript,
          isInitialPlan: true,
          adapters: opts.adapters,
        });
      } catch (planErr) {
        logPlanOutcome(projectId, planErr);
      }
    }

    setStatus(projectId, "transcribed", {
      transcriptJson: JSON.stringify(transcript),
      ...(planned
        ? {
            planJson: JSON.stringify(planned.plan),
            timelineJson: JSON.stringify(planned.timeline),
            editConfigJson: JSON.stringify(planned.editConfig),
          }
        : {}),
      error: null,
    });

    return {
      transcript,
      plan: planned?.plan ?? null,
      timeline: planned?.timeline ?? null,
      editConfig: planned?.editConfig ?? null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `[content-studio] transcription failed for ${projectId}:`,
      err,
    );
    setStatus(projectId, "failed", { error: message });
    throw err;
  }
}

export interface RenderProjectPipelineResult {
  outputFilename: string;
  outputPath: string;
}

/**
 * Awaitable render pipeline: resolves the editable timeline (or legacy saved
 * plan, or runs the shared `planProjectPipeline` when neither is present),
 * renders the final MP4 via `renderProject` (or an injected test adapter), and
 * persists `"rendered"` + `outputFilename`.
 */
export async function renderProjectPipeline(
  projectId: number,
  opts: {
    useSavedPlan?: boolean;
    /**
     * When `true` (default), stamps `status = "rendered"` and persists
     * `outputFilename` immediately. Pass `false` for pre-QA draft renders so
     * Export stays locked until Storyboard QA finishes and `publishRenderedOutput`
     * stamps `"rendered"` once.
     */
    publish?: boolean;
    adapters?: VideoPipelineAdapters;
  } = {},
): Promise<RenderProjectPipelineResult> {
  try {
    const project = getProject(projectId);
    if (!project) throw new Error("Project not found.");
    if (!project.transcriptJson) {
      throw new Error("Project has no transcript yet.");
    }
    const transcript = JSON.parse(project.transcriptJson) as Transcript;
    const assets = getAssets(projectId);
    const main = filterReadyAssets(assets, "main")[0];
    if (!main) throw new Error("No main video uploaded.");
    let brollAssets = filterReadyAssets(assets, "broll");
    const projectDir = uploadDir(projectId);

    // The editor's timeline (when present and non-empty) is the source of truth.
    // Legacy projects (no timelineJson) keep the plan-based flow, and fresh
    // planning delegates to the single shared `planProjectPipeline`.
    const timeline = parseTimeline(project.timelineJson);
    let plan: CutPlan;
    let mainSegments: MainSegment[] | undefined;
    let effectiveEditConfigJson = project.editConfigJson;

    if (timeline && timeline.mainSegments.length > 0) {
      mainSegments = timeline.mainSegments;
      plan = {
        brollInserts: timeline.brollInserts.map((b) => ({
          startSec: b.startSec,
          endSec: b.endSec,
          brollAssetId: b.brollAssetId,
          reason: b.reason ?? "",
          brollStartSec: b.brollStartSec ?? 0,
        })),
      };
      setStatus(projectId, "rendering", { error: null });
    } else if (opts.useSavedPlan && project.planJson) {
      plan = JSON.parse(project.planJson) as CutPlan;
      setStatus(projectId, "rendering", { error: null });
    } else {
      setStatus(projectId, "planning", { error: null });
      const planned = await planProjectPipeline(projectId, {
        transcript,
        adapters: opts.adapters,
      });
      brollAssets = planned.brollAssets;
      mainSegments = planned.timeline.mainSegments;
      plan = {
        brollInserts: planned.timeline.brollInserts.map((b) => ({
          startSec: b.startSec,
          endSec: b.endSec,
          brollAssetId: b.brollAssetId,
          reason: b.reason ?? "",
          brollStartSec: b.brollStartSec ?? 0,
        })),
      };
      effectiveEditConfigJson = JSON.stringify(planned.editConfig);
      setStatus(projectId, "rendering", {
        planJson: JSON.stringify(planned.plan),
        timelineJson: JSON.stringify(planned.timeline),
        editConfigJson: effectiveEditConfigJson,
        error: null,
      });
    }

    const renderTag = crypto.randomBytes(2).toString("hex");
    const outputFilename =
      opts.publish === false
        ? `output-draft-${Date.now()}-${renderTag}.mp4`
        : `output-${Date.now()}-${renderTag}.mp4`;
    const outputPath = path.join(projectDir, outputFilename);
    const musicPath = project.musicFilename
      ? resolveTrackPath(project.musicFilename)
      : null;

    // Rotation is the user's explicit setting (via the Rotate button on each
    // asset). New uploads auto-detect from metadata on upload; at render time
    // we trust the stored value so manual overrides are always respected.
    const mainAbsolute = path.join(projectDir, main.filename);
    const mainRotation = main.rotation ?? 0;

    const theme = getTheme();
    const profile = getBusinessProfile();
    const brandStyle = resolveVideoBrandStyle({
      designSystem: getDesignSystem(),
      theme,
      venueType: getVenueType(),
    });
    const editConfig = parseVideoEditConfig(effectiveEditConfigJson);
    if (editConfig.endCard?.enabled && !editConfig.endCard.contact) {
      const fallbackContact =
        profile.phone ||
        profile.website.replace(/^https?:\/\//, "").replace(/\/$/, "");
      editConfig.endCard = {
        ...editConfig.endCard,
        contact: fallbackContact,
      };
    }

    const resolveLogo = opts.adapters?.resolveLogoPath ?? resolveRasterLogoPath;
    const render = opts.adapters?.render ?? renderProject;
    await render({
      mainPath: mainAbsolute,
      mainRotation,
      brollAssets: brollAssets.map((b) => ({
        assetId: b.id,
        filePath: path.join(projectDir, b.filename),
        rotation: b.rotation ?? 0,
      })),
      plan,
      mainSegments,
      transcript,
      aspectRatio: project.aspectRatio,
      outputPath,
      workDir: projectDir,
      captionFont: project.captionFont,
      musicPath,
      musicVolume: project.musicVolume,
      autoTrimSilence: project.autoTrimSilence,
      showIntroOutro: project.showIntroOutro,
      logoPath: await resolveLogo(),
      introDurationSec: project.introDurationSec,
      editConfig,
      brandAccentHex: brandStyle.captionAccentHex,
      brandHeadingFont: brandStyle.headingFont,
      businessName: profile.businessName,
      brandStyle,
    });

    if (opts.publish !== false) {
      publishRenderedOutput(projectId, outputFilename);
    }
    return { outputFilename, outputPath };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof AiCapError) {
      console.error(
        `[content-studio] render skipped for ${projectId} — tenant is over its monthly AI cap`,
      );
    } else {
      console.error(`[content-studio] render failed for ${projectId}:`, err);
    }
    setStatus(projectId, "failed", { error: message });
    throw err;
  }
}

// ── Detached Fire-and-Forget Launchers ──────────────────────────────────────

/**
 * Run Claude post-production director planning in the background.
 * Status is observable via `getProject()`.
 */
export function runPlan(
  projectId: number,
  opts: { autoStoryCut?: boolean } = {},
): void {
  const tenantId = getCurrentTenant().id;
  void runWithTenant(tenantId, async () => {
    try {
      await planProject(projectId, opts);
    } catch {
      // Already logged and persisted as status="failed" by planProject.
    }
  });
}

/**
 * Kick off transcription + initial planning in the background.
 * Status is observable via `getProject()`.
 */
export function runTranscription(projectId: number): void {
  const tenantId = getCurrentTenant().id;
  void runWithTenant(tenantId, async () => {
    try {
      await transcribeProject(projectId);
    } catch {
      // Already logged and persisted as status="failed" by transcribeProject.
    }
  });
}

/**
 * Render the final MP4 in the background. Status moves planning/rendering ->
 * rendered (or failed).
 */
export function runRender(
  projectId: number,
  opts: { useSavedPlan?: boolean } = {},
): void {
  const tenantId = getCurrentTenant().id;
  void runWithTenant(tenantId, async () => {
    try {
      await renderProjectPipeline(projectId, opts);
    } catch {
      // Already logged and persisted as status="failed" by renderProjectPipeline.
    }
  });
}

export { probe };
