import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { getBusinessContext, getLiveSocialContext } from "@/lib/ai/businessContext";
import { CONTENT_MODEL } from "@/lib/ai/client";
import { meteredBudgetText } from "@/lib/ai/metered";
import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";
import { getBusinessProfile } from "@/lib/businessProfile";
import type { DesignSystem } from "@/lib/design/parse";
import { getDesignSystem } from "@/lib/design/system";
import { getTheme, getVenueType, readKey, setKey } from "@/lib/settings";
import { resolveVideoBrandStyle, type VideoBrandStyle } from "@/lib/video/brandStyle";
import {
  buildFolderPathMap,
  listLibraryAssets,
  listLibraryFolders,
  resolveOwnedLibraryFile,
} from "@/lib/image/library";
import { isImageExt, isVideoExt } from "@/lib/image/libraryPolicy";
import { ensureLibraryIndexed } from "@/lib/image/photoIndex";
import { parseAiTags } from "@/lib/image/photoIndex.parse";
import { listClips, parseClipCategory, resolveLibraryClip } from "@/lib/video/brollLibrary";
import { probe, runFfmpeg, transposeFor } from "@/lib/video/ffmpeg";
import { listTracks } from "@/lib/video/music";
import { copyLibraryClipIntoProject } from "@/lib/video/saveClips";
import {
  createProject,
  ensureUploadDir,
  publishRenderedOutput,
  renderProjectPipeline,
  replaceMainAsset,
  setProjectStage,
  setStatus,
  updateProjectFields,
  uploadDir,
  type VideoPipelineAdapters,
} from "@/lib/video/projects";
import { DEFAULT_VIDEO_EDIT_CONFIG, type VideoEditConfig } from "@/lib/video/styleModel";
import { configFor, type AspectRatio } from "@/lib/video/captions";
import { titleFrom } from "@/lib/content-studio/title";
import {
  formatInventoryForPrompt,
  type VideoReelStyle,
} from "@/lib/ai/video/videoIdeas.model";
import { summariseCurrentLibraryInventory } from "@/lib/ai/video/videoIdeas";
import {
  beatsToTranscript,
  defaultVoicePresetForVenue,
  type VoicePresetId,
} from "@/lib/ai/video/ttsAlignment";
import { synthesizeReelVoiceover } from "@/lib/ai/video/tts";
import {
  alignScenesToVoiceover,
  chooseMusicTrack,
  matchMediaToScenes,
  parseReelDirectorPlan,
  type LibraryMediaItem,
  type MatchedSceneMedia,
  type PhotoMotionKind,
  type ReelDirectorPlan,
} from "./libraryReelModel";
import {
  buildXfadePlan,
  filterEligibleReelMedia,
  focalCropExpressions,
  focalKenBurnsExpr,
  formatReelMediaCatalogForPrompt,
  pickReelStyle,
  rememberRecentReelStyles,
  type ReelStyleSpec,
  type XfadePlan,
} from "./reelStyles";
import {
  reelMediaWindowBox,
  renderGraphicBeatCardPng,
  renderSceneBeatOverlayPng,
  renderStructuredReelFramePng,
} from "./reelMotionOverlays";
import { inspectRenderedReelStoryboard } from "./reelQa";

const RECENT_REEL_STYLES_KEY = "recent_reel_styles";

function readRecentReelStyles(): string[] {
  const raw = readKey<unknown>(RECENT_REEL_STYLES_KEY, null);
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
}

export interface CreateLibraryReelInput {
  /** Topic or full brief (from the composer box, a picked video idea, or chat). */
  topic: string;
  /** Optional explicit project title (defaults to clean first line of topic). */
  name?: string;
  style: VideoReelStyle;
  aspectRatio: AspectRatio;
  targetSeconds: number;
  /** Optional voice preset for voiceover mode. */
  voicePreset?: VoicePresetId | string | null;
  /** Optional library folder name to strongly favour (e.g. "HBOT" or "Infrared"). */
  preferredFolder?: string | null;
  /** Optional tone/direction notes from the operator. */
  toneNotes?: string | null;
}

export interface ResolvedReelMediaItem extends LibraryMediaItem {
  filePath: string;
  rotation: number;
}

export interface LibraryReelAdapters extends VideoPipelineAdapters {
  ensureIndexed?: (tenantId: number) => Promise<void>;
  listMedia?: () => Promise<ResolvedReelMediaItem[]>;
  planReel?: typeof planLibraryReel;
  synthesizeVoiceover?: typeof synthesizeReelVoiceover;
  renderScene?: typeof renderNormalizedSceneClip;
  assembleMontage?: typeof assembleMainMontage;
  probeMedia?: typeof probe;
  copyBroll?: typeof copyLibraryClipIntoProject;
  listMusicTracks?: typeof listTracks;
  inspectStoryboard?: typeof inspectRenderedReelStoryboard;
}

export interface BuildLibraryReelResult {
  outputFilename: string;
  qaPatched: boolean;
}

/**
 * Load all eligible tenant-owned videos (first) and photos (fallback) from the
 * Content Studio Media Library, respecting `excludeFromAi`, skipping quality-1
 * blurry/unusable shots, and carrying vision descriptions, tags, and focal points.
 */
export async function listTenantReelMedia(): Promise<ResolvedReelMediaItem[]> {
  const out: ResolvedReelMediaItem[] = [];
  const seenAssetIds = new Set<number>();

  const allAssets = listLibraryAssets();
  const assetById = new Map(allAssets.map((a) => [a.id, a]));
  const folderPaths = buildFolderPathMap(listLibraryFolders());

  // 1. Video clips (via brollLibrary, which probes duration/dimensions and caches).
  const clips = await listClips();
  for (const clip of clips) {
    if (clip.source !== "media_library" || clip.assetId == null) continue;
    const dbRow = assetById.get(clip.assetId);
    if (dbRow?.excludeFromAi) continue;
    if (dbRow?.aiQuality != null && dbRow.aiQuality < 2) continue;

    const resolved = resolveLibraryClip(clip.filename);
    if (!resolved || !fs.existsSync(resolved.path)) continue;
    let rotation = 0;
    try {
      const p = await probe(resolved.path);
      rotation = p.rotation ?? 0;
    } catch {
      rotation = 0;
    }
    seenAssetIds.add(clip.assetId);
    out.push({
      kind: "video",
      assetId: clip.assetId,
      filename: clip.filename,
      label: clip.label,
      category: clip.category,
      durationSeconds: clip.durationSeconds,
      width: clip.width,
      height: clip.height,
      rotation,
      filePath: resolved.path,
      aiDescription: dbRow?.aiDescription ?? null,
      aiTags: parseAiTags(dbRow?.aiTags),
      focalX: dbRow?.focalX ?? null,
      focalY: dbRow?.focalY ?? null,
      aiQuality: dbRow?.aiQuality ?? null,
    });
  }

  // 2. Photos from Media Library (for smooth focal Ken Burns when video clips
  //    are scarce or absent for a topic/business).
  for (const a of allAssets) {
    if (seenAssetIds.has(a.id)) continue;
    if (a.excludeFromAi) continue;
    if (a.aiQuality != null && a.aiQuality < 2) continue;

    const isVid = a.mimeType?.startsWith("video/") || isVideoExt(a.filename);
    const isImg = !isVid && (a.mimeType?.startsWith("image/") || isImageExt(a.filename));
    if (!isImg) continue;
    const owned = resolveOwnedLibraryFile({ id: a.id }, { kind: "image" });
    if (!owned || !owned.existsOnDisk) continue;
    const label = a.label?.trim() || a.originalName || a.filename;
    const category =
      (a.folderId != null ? folderPaths.get(a.folderId) : null) ||
      parseClipCategory(label) ||
      null;
    out.push({
      kind: "photo",
      assetId: a.id,
      filename: a.filename,
      label,
      category,
      durationSeconds: null,
      width: a.width ?? null,
      height: a.height ?? null,
      rotation: 0,
      filePath: owned.filePath,
      aiDescription: a.aiDescription ?? null,
      aiTags: parseAiTags(a.aiTags),
      focalX: a.focalX ?? null,
      focalY: a.focalY ?? null,
      aiQuality: a.aiQuality ?? null,
    });
  }

  return out;
}

/**
 * Ask Claude to direct a paced 4–8 scene reel tailored to the topic, rotated
 * Brand-Kit Reel Style, live business snapshot (date, hours, real 5-star reviews),
 * and vision-indexed Content Library clips & photos.
 */
async function planLibraryReel(opts: {
  tenantId: number;
  topic: string;
  style: VideoReelStyle;
  targetSeconds: number;
  reelStyle: ReelStyleSpec;
  liveContext: string;
  mediaCatalogText: string;
  preferredFolder?: string | null;
  toneNotes?: string | null;
}): Promise<ReelDirectorPlan> {
  const inventory = summariseCurrentLibraryInventory();
  const inventoryText = formatInventoryForPrompt(inventory);
  const profile = getBusinessProfile();
  const venueType = getVenueType();
  const target = Math.max(15, Math.min(60, Math.round(opts.targetSeconds)));
  const sceneCount = Math.max(
    4,
    Math.min(8, Math.round(target / (opts.style === "voiceover" ? 5.2 : 3.4))),
  );

  const styleRules =
    opts.style === "voiceover"
      ? `AUDIO STYLE: AI VOICEOVER + BRAND CAPTIONS (~${target}s total, roughly ${Math.round(target * 2.4)} words spoken across ${sceneCount} scenes).
- Each scene's "text" is ONE crisp, natural spoken sentence (10 to 22 words) written for a warm Irish human voice with everyday contractions (don't, you'll, we'll, it's) and digits (30 minutes, 5 sessions).
- ZERO em dashes (—) or en dashes (–) anywhere. Never sound like a textbook or an AI essay; no "X isn't just Y" contrasts, no emojis, no bullet symbols, no markdown.`
      : `AUDIO STYLE: MUSIC + BRAND-KIT MOTION TYPOGRAPHY BEATS (~${target}s total across ${sceneCount} visual cuts of 2.6 to 4.5s each, no voiceover).
- Each scene's "text" is a punchy, natural on-screen headline beat (4 to 10 words max) rendered in the brand's own Satori motion graphics typography. Use natural contractions and digits ("12 mins", "8 max", "5 sessions").
- ZERO em dashes (—) or en dashes (–) anywhere. Never use stiff textbook phrasing or "not X, Y" contrasts.`;

  const res = await meteredBudgetText({ tenantId: opts.tenantId, agentKey: "video" }, () => ({
    fallbackModel: CONTENT_MODEL,
    maxTokens: 3200,
    system:
      `${getBusinessContext()}\n\n` +
      `${opts.liveContext}\n\n` +
      `${inventoryText}\n\n` +
      (opts.mediaCatalogText ? `${opts.mediaCatalogText}\n\n` : "") +
      `You are directing a short-form social Reel (${opts.style === "voiceover" ? "narrated reel" : "music + brand motion graphics reel"}) built directly from this business's verified Content Library.\n\n` +
      `CHOSEN VISUAL REEL FORMAT: "${opts.reelStyle.id}" (${opts.reelStyle.label})\n` +
      `${opts.reelStyle.directorGuidance}\n\n` +
      `${styleRules}\n\n` +
      "VISUAL MATCHING & GRAPHIC BEAT RULES:\n" +
      "- For every footage scene (`visualMode`: \"footage\"), choose the EXACT best matching integer `#id` from VERIFIED REAL MEDIA LIBRARY above and put it in `assetId`. Strongly prefer clean raw video clips over static photos when a good clip matches; never repeat the same `assetId` back-to-back.\n" +
      "- ONLY pick raw camera footage and clean real photographs — NEVER pick previous finished ads, exported reels, off-season holiday/Christmas clips (unless the brief is seasonal), or static graphic posts that already have text baked onto them.\n" +
      "- Also set `categoryHint` to the best folder name and `visualQuery` to a concrete 4 to 8 word description as fallback.\n" +
      "- Set `kicker` (optional 2 to 4 word eyebrow label like \"Small Groups\", \"Red Light\", \"How It Works\") on scenes where it adds clarity.\n" +
      "- Graphic beat cards (use at most 1 to 2 per reel when the chosen visual format calls for them):\n" +
      "  * `visualMode`: \"stat_card\" -> include short punchy `stat` (e.g. \"8 MAX\", \"12 MIN\", \"60 SEC\", \"€50\") and `statLabel` (2 to 4 words).\n" +
      "  * `visualMode`: \"statement_card\" -> full-screen bold brand typography beat.\n" +
      "  * `visualMode`: \"review_card\" -> ONLY use with a REAL 5-star Google review verbatim from the live snapshot above (`reviewQuote` + `reviewAuthor`). Never invent a review.\n" +
      "  * `visualMode`: \"hours_card\" -> ONLY when sharing specific opening hours/dates (`hoursRows`: [{\"day\":\"Tue 29 Dec\",\"hours\":\"10am to 4pm\"}]).\n" +
      "- ZERO em dashes (—) and ZERO en dashes (–) in any field including `caption`. Use commas, full stops, or \"to\".\n" +
      "- NEVER invent prices, offers, session durations, phone numbers, opening hours, or reviews not in the business context above.\n\n" +
      "Return ONLY valid JSON matching:\n" +
      `{"hookTitle":"short 3-6 word hook","ctaHeadline":"short closing headline","ctaSubline":"e.g. Book online or call ...","caption":"natural Instagram/Facebook caption with zero em dashes","musicMood":"calm"|"uplifting"|"energetic"|"editorial","colorGrade":"clean_clinical"|"warm_luxury"|"high_contrast_gym"|"natural_film"|"crisp_daylight","captionStyle":"brand","scenes":[{"text":"...","kicker":"optional short label","visualMode":"footage"|"stat_card"|"statement_card"|"review_card"|"hours_card","assetId":123,"visualQuery":"...","categoryHint":"folder or null","durationSec":3.4,"stat":"optional","statLabel":"optional","reviewQuote":"optional","reviewAuthor":"optional","hoursRows":[{"day":"...","hours":"..."}]}]}`,
    prompt:
      `Topic / brief:\n${opts.topic.trim()}\n` +
      (opts.preferredFolder ? `\nPreferred library folder to feature: ${opts.preferredFolder}` : "") +
      (opts.toneNotes ? `\nAdditional tone/direction notes: ${opts.toneNotes}` : "") +
      `\n\nCreate a ${sceneCount}-scene "${opts.reelStyle.label}" reel totalling about ${target} seconds.`,
    validate: (text) =>
      parseReelDirectorPlan(text, {
        topic: opts.topic,
        style: opts.style,
        targetSeconds: target,
        venueType,
        businessName: profile.businessName,
      }) !== null,
  }));

  const parsed = parseReelDirectorPlan(res.text, {
    topic: opts.topic,
    style: opts.style,
    targetSeconds: target,
    venueType,
    businessName: profile.businessName,
  });

  if (!parsed) {
    throw new Error("Adonis couldn't structure a valid scene plan for this topic. Please try again.");
  }
  return parsed;
}

/**
 * Render one scene into a normalized, frame-accurate 30fps H.264 MP4 (video-only)
 * at exact target canvas dimensions. Supports:
 * - Full-screen animated Brand-Kit Graphic Beat Cards (`stat_card`, `statement_card`, `review_card`, `hours_card`)
 * - Split-Screen (`split_top`) and Magazine-Frame (`framed_window`) transparent Satori mattes
 * - Full-bleed video clips with focal-point cropping & photos with focal-point Ken Burns
 * - Smooth fade-in/fade-out Satori scene beat typography overlays in `text_music` mode
 */
export async function renderNormalizedSceneClip(opts: {
  scene: MatchedSceneMedia;
  sceneCount: number;
  renderDurationSec: number;
  filePath: string;
  rotation: number;
  width: number;
  height: number;
  reelStyle: ReelStyleSpec;
  videoStyle: VideoReelStyle;
  businessName: string;
  designSystem: DesignSystem | null;
  brandStyle: VideoBrandStyle;
  outputPath: string;
  workDir: string;
}): Promise<void> {
  const {
    scene,
    sceneCount,
    renderDurationSec,
    filePath,
    rotation,
    width,
    height,
    reelStyle,
    videoStyle,
    businessName,
    designSystem,
    brandStyle,
    outputPath,
    workDir,
  } = opts;
  const dur = Math.max(1.0, renderDurationSec);
  const frames = Math.max(30, Math.round(dur * 30));
  const tag = crypto.randomBytes(3).toString("hex");
  const tempPngs: string[] = [];

  try {
    // 1. Full-screen Brand-Kit Graphic Beat Card (animated with gentle 1.00 -> 1.04 zoom)
    const mode = scene.visualMode ?? "footage";
    if (
      mode === "stat_card" ||
      mode === "statement_card" ||
      mode === "review_card" ||
      mode === "hours_card"
    ) {
      const cardPng = await renderGraphicBeatCardPng({
        mode,
        heading: scene.text,
        kicker: scene.kicker,
        stat: scene.stat,
        statLabel: scene.statLabel,
        reviewQuote: scene.reviewQuote,
        reviewAuthor: scene.reviewAuthor,
        hoursRows: scene.hoursRows,
        businessName,
        width,
        height,
        designSystem,
        brandStyle,
      });
      const pngPath = path.join(workDir, `beat-card-${scene.sceneIndex}-${tag}.png`);
      fs.writeFileSync(pngPath, cardPng);
      tempPngs.push(pngPath);

      const supW = Math.ceil((width * 1.06) / 2) * 2;
      const supH = Math.ceil((height * 1.06) / 2) * 2;
      const vf =
        `scale=${supW}:${supH}:flags=lanczos,setsar=1,` +
        `zoompan=z='min(1.045,1.0+0.045*on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=30,` +
        `format=yuv420p`;

      await runFfmpeg(
        [
          "-y",
          "-i",
          pngPath,
          "-vf",
          vf,
          "-t",
          dur.toFixed(3),
          "-an",
          "-r",
          "30",
          "-video_track_timescale",
          "30000",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "19",
          "-pix_fmt",
          "yuv420p",
          outputPath,
        ],
        { cwd: workDir, logPrefix: `[library-reel:card-s${scene.sceneIndex}]` },
      );
      return;
    }

    // 2. Determine target footage box (full canvas OR split_top / framed_window aperture)
    const isStructured =
      reelStyle.frameLayout === "split_top" || reelStyle.frameLayout === "framed_window";
    const win = isStructured
      ? reelMediaWindowBox(reelStyle.frameLayout as "split_top" | "framed_window", width, height)
      : { left: 0, top: 0, width, height };

    // Build optional overlay PNG (matte frame for structured styles, or animated beat typography for full-bleed text_music)
    let overlayPngPath: string | null = null;
    let fadeOverlay = false;

    if (isStructured) {
      const mattePng = await renderStructuredReelFramePng({
        layout: reelStyle.frameLayout as "split_top" | "framed_window",
        text: scene.text,
        kicker: scene.kicker,
        businessName,
        sceneIndex: scene.sceneIndex,
        sceneCount,
        width,
        height,
        leaveRoomForCaptions: videoStyle === "voiceover",
        designSystem,
        brandStyle,
      });
      overlayPngPath = path.join(workDir, `matte-${scene.sceneIndex}-${tag}.png`);
      fs.writeFileSync(overlayPngPath, mattePng);
      tempPngs.push(overlayPngPath);
    } else if (videoStyle === "text_music" && scene.text.trim()) {
      const beatPng = await renderSceneBeatOverlayPng({
        reelStyle: reelStyle.id,
        text: scene.text,
        kicker: scene.kicker,
        sceneIndex: scene.sceneIndex,
        sceneCount,
        width,
        height,
        designSystem,
        brandStyle,
      });
      overlayPngPath = path.join(workDir, `beat-ov-${scene.sceneIndex}-${tag}.png`);
      fs.writeFileSync(overlayPngPath, beatPng);
      tempPngs.push(overlayPngPath);
      fadeOverlay = true;
    }

    const { xExpr, yExpr } = focalCropExpressions(scene.focalX, scene.focalY);
    const args: string[] = ["-y"];

    if (scene.media.kind === "video") {
      const clipDur = scene.media.durationSeconds ?? 0;
      const needsLoop = clipDur > 0 && clipDur - scene.trimStartSec < dur + 0.15;
      if (needsLoop) args.push("-stream_loop", "-1");
      args.push("-noautorotate");
      if (scene.trimStartSec > 0 && !needsLoop) {
        args.push("-ss", scene.trimStartSec.toFixed(3));
      }
      args.push("-i", filePath);
    } else {
      args.push("-i", filePath);
    }

    if (overlayPngPath) {
      args.push("-loop", "1", "-framerate", "30", "-t", dur.toFixed(3), "-i", overlayPngPath);
    }

    // Build media filter chain sized cleanly to `win.width x win.height`
    let mediaChain: string;
    if (scene.media.kind === "video") {
      const transpose = transposeFor(rotation);
      mediaChain = `[0:v]${transpose}scale=${win.width}:${win.height}:force_original_aspect_ratio=increase,crop=${win.width}:${win.height}:${xExpr}:${yExpr},setsar=1,fps=30,trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS[med]`;
    } else {
      const motion: PhotoMotionKind = scene.photoMotion ?? "zoom_in";
      const supW = Math.ceil((win.width * 1.25) / 2) * 2;
      const supH = Math.ceil((win.height * 1.25) / 2) * 2;
      const zpExpr = focalKenBurnsExpr({
        motion,
        focalX: scene.focalX,
        focalY: scene.focalY,
        frames,
      });
      mediaChain =
        `[0:v]scale=${supW}:${supH}:force_original_aspect_ratio=increase,` +
        `crop=${supW}:${supH}:${xExpr}:${yExpr},setsar=1,` +
        `zoompan=${zpExpr}:d=${frames}:s=${win.width}x${win.height}:fps=30,` +
        `trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS[med]`;
    }

    const filters: string[] = [mediaChain];
    let baseLabel = "med";

    if (isStructured) {
      // Place footage cleanly into its aperture on a full-size dark canvas
      filters.push(`color=c=0x111111:s=${width}x${height}:r=30:d=${dur.toFixed(3)}[bg]`);
      filters.push(`[bg][med]overlay=${win.left}:${win.top}:shortest=1[placed]`);
      baseLabel = "placed";
    }

    if (overlayPngPath) {
      if (fadeOverlay) {
        const fadeIn = Math.min(0.28, dur * 0.16);
        const fadeOut = Math.min(0.24, dur * 0.14);
        const fadeOutSt = Math.max(fadeIn + 0.2, scene.durationSec - fadeOut - 0.08);
        filters.push(
          `[1:v]format=rgba,fade=t=in:st=0.04:d=${fadeIn.toFixed(3)}:alpha=1,fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${fadeOut.toFixed(3)}:alpha=1[ov]`,
        );
      } else {
        filters.push(`[1:v]format=rgba[ov]`);
      }
      filters.push(`[${baseLabel}][ov]overlay=0:0:shortest=1,format=yuv420p[vout]`);
    } else {
      filters.push(`[${baseLabel}]format=yuv420p[vout]`);
    }

    args.push(
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[vout]",
      "-t",
      dur.toFixed(3),
      "-an",
      "-r",
      "30",
      "-video_track_timescale",
      "30000",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "19",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    );

    await runFfmpeg(args, {
      cwd: workDir,
      logPrefix: `[library-reel:s${scene.sceneIndex}]`,
    });
  } finally {
    for (const p of tempPngs) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Stitch normalized 30fps scene MP4s into the project's base `main` MP4 using
 * exact duration-preserving FFmpeg `xfade` transitions (gracefully falling back
 * to clean `concat` for 1-scene sets or unexpected filter issues), optionally
 * muxing the AI voiceover MP3.
 */
export async function assembleMainMontage(opts: {
  scenePaths: string[];
  xfadePlan: XfadePlan;
  voiceoverPath: string | null;
  outputPath: string;
  workDir: string;
}): Promise<void> {
  const { scenePaths, xfadePlan, voiceoverPath, outputPath, workDir } = opts;
  const hasVoice = Boolean(voiceoverPath && fs.existsSync(voiceoverPath));

  if (scenePaths.length >= 2 && xfadePlan.filters.length === scenePaths.length - 1) {
    try {
      const args: string[] = ["-y"];
      for (const p of scenePaths) {
        args.push("-i", p);
      }
      const audioIdx = hasVoice ? scenePaths.length : null;
      if (hasVoice) args.push("-i", voiceoverPath!);

      args.push("-filter_complex", xfadePlan.filters.join(";"));
      args.push("-map", "[vout]");
      if (audioIdx != null) {
        args.push("-map", `${audioIdx}:a:0`, "-c:a", "aac", "-b:a", "192k", "-shortest");
      } else {
        args.push("-an");
      }
      args.push(
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "19",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        outputPath,
      );
      await runFfmpeg(args, { cwd: workDir, logPrefix: "[library-reel:xfade]" });
      return;
    } catch (err) {
      console.warn("[library-reel] xfade stitch failed, falling back to concat:", err);
    }
  }

  // Fallback concat path
  const listPath = path.join(workDir, `concat-${crypto.randomBytes(4).toString("hex")}.txt`);
  const listContent = scenePaths
    .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
    .join("\n");
  fs.writeFileSync(listPath, listContent, "utf8");

  try {
    if (hasVoice) {
      await runFfmpeg(
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-i",
          voiceoverPath!,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-shortest",
          "-movflags",
          "+faststart",
          outputPath,
        ],
        { cwd: workDir, logPrefix: "[library-reel:mux]" },
      );
    } else {
      await runFfmpeg(
        [
          "-y",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-c:v",
          "copy",
          "-an",
          "-movflags",
          "+faststart",
          outputPath,
        ],
        { cwd: workDir, logPrefix: "[library-reel:concat]" },
      );
    }
  } finally {
    try {
      fs.rmSync(listPath, { force: true });
    } catch {
      // ignore
    }
  }
}

/**
 * Execute the full upgraded 5-stage library-reel pipeline:
 * 1. Vision-index unindexed clips & photos + load eligible non-excluded media
 * 2. Pick rotated Brand-Kit Reel Style + direct scenes with live business context
 * 3. Align TTS (if voiceover) + match real clips/photos + compute exact xfade plan
 * 4. Render Brand-Kit Satori scenes/mattes/cards + stitch with smooth xfade transitions
 * 5. Run broadcast FFmpeg renderProjectPipeline() + Storyboard Vision QA pass!
 */
export async function buildAndRenderLibraryReel(
  projectId: number,
  tenantId: number,
  input: CreateLibraryReelInput,
  opts: { adapters?: LibraryReelAdapters } = {},
): Promise<BuildLibraryReelResult | null> {
  const adapters = opts.adapters;
  const ensureIndexed =
    adapters?.ensureIndexed ??
    ((tid: number) =>
      ensureLibraryIndexed(tid, {
        limit: 12,
        agentKey: "video",
        includeVideos: true,
      }).then(() => undefined));
  const listMedia = adapters?.listMedia ?? listTenantReelMedia;
  const planReel = adapters?.planReel ?? planLibraryReel;
  const synthesizeVoiceover = adapters?.synthesizeVoiceover ?? synthesizeReelVoiceover;
  const renderScene = adapters?.renderScene ?? renderNormalizedSceneClip;
  const assembleMontage = adapters?.assembleMontage ?? assembleMainMontage;
  const probeMedia = adapters?.probeMedia ?? probe;
  const copyBroll = adapters?.copyBroll ?? copyLibraryClipIntoProject;
  const listMusicTracks = adapters?.listMusicTracks ?? listTracks;
  const inspectStoryboard = adapters?.inspectStoryboard ?? inspectRenderedReelStoryboard;

  const tempFiles: string[] = [];
  try {
    setStatus(projectId, "planning", {
      error: null,
      generationStage: "Scanning your Content Library",
    });

    // Stage 1: Opportunistically vision-index unindexed videos & photos
    try {
      await ensureIndexed(tenantId);
    } catch (err) {
      console.warn("[library-reel] opportunistic media indexing skipped:", err);
    }

    const allMediaItems = await listMedia();
    if (allMediaItems.length === 0) {
      throw new Error(
        "Your Media Library has no usable videos or photos yet. Upload a few clips or photos in Content Studio → Library first.",
      );
    }
    const mediaItems = filterEligibleReelMedia(allMediaItems, {
      topic: input.topic,
      preferredFolder: input.preferredFolder,
    });

    const mediaByAssetId = new Map(mediaItems.map((m) => [m.assetId, m]));
    const venueType = getVenueType();
    const profile = getBusinessProfile();
    const theme = getTheme();
    const designSystem = getDesignSystem();
    const brandStyle = resolveVideoBrandStyle({
      designSystem,
      theme,
      venueType,
    });
    const liveContext = getLiveSocialContext();
    const hasRealReviews = liveContext.includes("Real 5-star Google reviews");
    const recentStyles = readRecentReelStyles();
    const reelStyle = pickReelStyle({
      topic: input.topic,
      venueType,
      hasRealReviews,
      recentStyles,
    });
    const mediaCatalogText = formatReelMediaCatalogForPrompt(mediaItems, 50);

    // Stage 2: Direct the reel with Claude using rotated style + vision catalog + live context
    setProjectStage(projectId, `Directing ${reelStyle.label} reel`);
    const plan = await planReel({
      tenantId,
      topic: input.topic,
      style: input.style,
      targetSeconds: input.targetSeconds,
      reelStyle,
      liveContext,
      mediaCatalogText,
      preferredFolder: input.preferredFolder,
      toneNotes: input.toneNotes,
    });

    const projectDir = ensureUploadDir(projectId);
    const runTag = crypto.randomBytes(4).toString("hex");

    // Stage 3: Audio + exact scene timings
    let voiceoverPath: string | null = null;
    let transcript;
    let timedScenes: Array<{
      sceneIndex: number;
      text: string;
      visualQuery: string;
      categoryHint: string | null;
      startSec: number;
      endSec: number;
      durationSec: number;
      assetId?: number | null;
      visualMode?: MatchedSceneMedia["visualMode"];
      kicker?: string | null;
      stat?: string | null;
      statLabel?: string | null;
      reviewQuote?: string | null;
      reviewAuthor?: string | null;
      hoursRows?: Array<{ day: string; hours: string }>;
      focalX?: number | null;
      focalY?: number | null;
    }>;

    if (input.style === "voiceover") {
      setProjectStage(projectId, "Recording voiceover");
      const fullScript = plan.scenes.map((s) => s.text.trim()).join(" ");
      voiceoverPath = path.join(projectDir, `voiceover-${runTag}.mp3`);
      tempFiles.push(voiceoverPath);

      const vo = await synthesizeVoiceover({
        tenantId,
        script: fullScript,
        voicePresetId: input.voicePreset || defaultVoicePresetForVenue(venueType),
        outputPath: voiceoverPath,
      });

      transcript = vo.transcript;
      const aligned = alignScenesToVoiceover(
        plan.scenes,
        vo.transcript.words,
        vo.durationSeconds,
      );
      timedScenes = aligned.map((a, idx) => ({
        ...a,
        visualQuery: plan.scenes[idx].visualQuery,
        categoryHint: plan.scenes[idx].categoryHint,
        assetId: plan.scenes[idx].assetId,
        visualMode: plan.scenes[idx].visualMode,
        kicker: plan.scenes[idx].kicker,
        stat: plan.scenes[idx].stat,
        statLabel: plan.scenes[idx].statLabel,
        reviewQuote: plan.scenes[idx].reviewQuote,
        reviewAuthor: plan.scenes[idx].reviewAuthor,
        hoursRows: plan.scenes[idx].hoursRows,
        focalX: plan.scenes[idx].focalX,
        focalY: plan.scenes[idx].focalY,
      }));
    } else {
      let cursor = 0;
      timedScenes = plan.scenes.map((s, idx) => {
        const startSec = Number(cursor.toFixed(3));
        const endSec = Number((cursor + s.durationSec).toFixed(3));
        cursor = endSec;
        return {
          sceneIndex: idx,
          text: s.text,
          visualQuery: s.visualQuery,
          categoryHint: s.categoryHint,
          startSec,
          endSec,
          durationSec: s.durationSec,
          assetId: s.assetId,
          visualMode: s.visualMode,
          kicker: s.kicker,
          stat: s.stat,
          statLabel: s.statLabel,
          reviewQuote: s.reviewQuote,
          reviewAuthor: s.reviewAuthor,
          hoursRows: s.hoursRows,
          focalX: s.focalX,
          focalY: s.focalY,
        };
      });
      transcript = beatsToTranscript(timedScenes);
    }

    // Match vision-indexed library videos + photos to every scene
    let matched = matchMediaToScenes(timedScenes, mediaItems, {
      aspectRatio: input.aspectRatio,
      preferredFolder: input.preferredFolder,
    });

    const cfg = configFor(input.aspectRatio);
    const xfadePlan = buildXfadePlan(
      matched.map((m) => m.durationSec),
      reelStyle.xfadeTransition,
      reelStyle.xfadeDurationSec,
    );

    // Stage 4: Render each scene clip with Satori motion graphics / focal framing
    const scenePaths: string[] = [];
    const renderSceneAt = async (idx: number, scene: MatchedSceneMedia): Promise<string | null> => {
      const resolved = mediaByAssetId.get(scene.media.assetId);
      if (!resolved) return null;
      const sceneFile = path.join(
        projectDir,
        `scene-${runTag}-${idx}-${crypto.randomBytes(2).toString("hex")}.mp4`,
      );
      tempFiles.push(sceneFile);
      await renderScene({
        scene,
        sceneCount: matched.length,
        renderDurationSec: xfadePlan.renderDurations[idx] ?? scene.durationSec,
        filePath: resolved.filePath,
        rotation: resolved.rotation,
        width: cfg.width,
        height: cfg.height,
        reelStyle,
        videoStyle: input.style,
        businessName: profile.businessName,
        designSystem,
        brandStyle,
        outputPath: sceneFile,
        workDir: projectDir,
      });
      return sceneFile;
    };

    for (let i = 0; i < matched.length; i++) {
      setProjectStage(projectId, `Rendering scene ${i + 1} of ${matched.length}`);
      const f = await renderSceneAt(i, matched[i]);
      if (f) scenePaths.push(f);
    }

    if (scenePaths.length === 0) {
      throw new Error("Could not prepare any library media clips for this video.");
    }

    setProjectStage(projectId, "Stitching smooth transitions");
    const mainFilename = `main-library-${runTag}.mp4`;
    const mainOutputPath = path.join(projectDir, mainFilename);
    await assembleMontage({
      scenePaths,
      xfadePlan,
      voiceoverPath,
      outputPath: mainOutputPath,
      workDir: projectDir,
    });

    const mainMeta = await probeMedia(mainOutputPath);
    const mainStat = fs.statSync(mainOutputPath);
    let actualDuration = Math.max(
      1,
      mainMeta.durationSeconds || transcript.durationSeconds,
    );

    transcript = {
      ...transcript,
      durationSeconds: Number(actualDuration.toFixed(3)),
    };

    const originalMainName = `${titleFrom(input.name || input.topic, 50) || "Library Reel"}.mp4`;
    replaceMainAsset(projectId, {
      filename: mainFilename,
      originalName: originalMainName,
      mimeType: "video/mp4",
      sizeBytes: mainStat.size,
      durationSeconds: actualDuration,
      width: mainMeta.width ?? cfg.width,
      height: mainMeta.height ?? cfg.height,
      rotation: 0,
      metaRotation: 0,
    });

    // Attach distinct chosen library video clips as broll assets for editor visibility
    const uniqueVideoFilenames = [
      ...new Set(
        matched
          .filter((m) => m.media.kind === "video")
          .map((m) => m.media.filename),
      ),
    ].slice(0, 8);
    for (const fn of uniqueVideoFilenames) {
      try {
        await copyBroll(projectId, tenantId, fn, "broll");
      } catch (err) {
        console.warn(`[library-reel] optional broll copy skipped for ${fn}:`, err);
      }
    }

    // Stage 5: Music + brand-matched VideoEditConfig
    const tracks = listMusicTracks();
    const musicFilename = chooseMusicTrack(tracks, plan.musicMood, venueType);
    const musicVolume = input.style === "voiceover" ? 0.16 : 0.42;

    const fallbackContact =
      profile.phone ||
      profile.website.replace(/^https?:\/\//, "").replace(/\/$/, "");

    // In `text_music` mode, every scene already renders custom Satori Brand-Kit
    // typography / split panels / graphic beat cards, so skip redundant karaoke
    // ASS captions and the generic floating hook box! In `voiceover` mode, keep
    // Brand Auto captions cleanly synced to the spoken voiceover.
    const isTextMusic = input.style === "text_music";
    const isStructuredLayout = reelStyle.frameLayout !== "full_bleed";

    const editConfig: VideoEditConfig = {
      ...DEFAULT_VIDEO_EDIT_CONFIG,
      colorGrade:
        isStructuredLayout
          ? "none" // preserve exact brand ground hexes on split/framed mattes
          : brandStyle.isLightEditorial
            ? brandStyle.defaultColorGrade
            : plan.colorGrade,
      captionStyle: isTextMusic ? "none" : "brand",
      captionAccentHex: null,
      hookTitle: isTextMusic || isStructuredLayout ? null : plan.hookTitle,
      hookDurationSec: Math.min(2.8, Math.max(1.6, (timedScenes[0]?.durationSec ?? 3) * 0.8)),
      progressBar: true,
      voiceEnhance: input.style === "voiceover",
      musicAutoDuck: input.style === "voiceover",
      punchInZoom: false, // smooth focal Ken Burns & xfade already drive motion
      brollTransition: "dissolve",
      autoPickLibraryBroll: false,
      endCard: {
        enabled: true,
        headline: plan.ctaHeadline,
        cta: plan.ctaSubline,
        contact: fallbackContact,
        durationSec: 2.6,
      },
    };

    const timeline = {
      mainSegments: [{ sourceStart: 0, sourceEnd: Number(actualDuration.toFixed(3)) }],
      brollInserts: [],
    };

    const notesParts = [
      `Reel style: ${reelStyle.label}`,
      `Suggested caption:\n${plan.caption}`,
      input.toneNotes?.trim() ? `Notes: ${input.toneNotes.trim()}` : "",
    ].filter(Boolean);

    updateProjectFields(projectId, {
      targetSeconds: Math.round(actualDuration),
      toneNotes: notesParts.join("\n\n"),
      autoTrimSilence: false,
      showIntroOutro: false,
      musicFilename,
      musicVolume,
      captionFont: "Inter",
      transcriptJson: JSON.stringify(transcript),
      planJson: JSON.stringify({ brollInserts: [] }),
      timelineJson: JSON.stringify(timeline),
      editConfigJson: JSON.stringify(editConfig),
    });

    // Stage 6: Draft broadcast FFmpeg render (keeps status = "rendering" so Export stays locked through QA!)
    setProjectStage(projectId, "Adding music, grade, and end card");
    const firstRender = await renderProjectPipeline(projectId, {
      useSavedPlan: true,
      publish: false,
      adapters,
    });

    let finalOutputFilename = firstRender.outputFilename;
    let supersededDraftOutput: string | null = null;
    let qaPatched = false;

    // Stage 7: Post-Render Storyboard Vision QA Pass (1 contact sheet check, surgical 1-pass patch!)
    try {
      setProjectStage(projectId, "Checking visual quality");
      const qa = await inspectStoryboard({
        mp4Path: firstRender.outputPath,
        durationSec: actualDuration + (editConfig.endCard?.durationSec ?? 0),
        aspectRatio: input.aspectRatio,
        topic: input.topic,
        isVoiceover: input.style === "voiceover",
        scenes: matched,
        catalogText: mediaCatalogText,
        meter: { tenantId, agentKey: "video" },
      });

      if (!qa.approved && qa.patches.length > 0 && scenePaths.length === matched.length) {
        let patchedAny = false;
        const nextMatched = [...matched];
        const nextScenePaths = [...scenePaths];

        for (const patch of qa.patches) {
          const idx = patch.sceneIndex;
          const prev = nextMatched[idx];
          if (!prev) continue;

          const replacementMedia =
            patch.assetId != null ? mediaByAssetId.get(patch.assetId) ?? prev.media : prev.media;
          const updatedScene: MatchedSceneMedia = {
            ...prev,
            media: replacementMedia,
            focalX: patch.focalX ?? replacementMedia.focalX ?? prev.focalX,
            focalY: patch.focalY ?? replacementMedia.focalY ?? prev.focalY,
            text:
              input.style === "text_music" && patch.text
                ? patch.text
                : prev.text,
          };

          const reRendered = await renderSceneAt(idx, updatedScene);
          if (reRendered) {
            nextMatched[idx] = updatedScene;
            nextScenePaths[idx] = reRendered;
            patchedAny = true;
          }
        }

        if (patchedAny) {
          setProjectStage(projectId, "Polishing flagged scenes");
          matched = nextMatched;
          const patchedMainFilename = `main-library-${runTag}-qa.mp4`;
          const patchedMainPath = path.join(projectDir, patchedMainFilename);
          await assembleMontage({
            scenePaths: nextScenePaths,
            xfadePlan,
            voiceoverPath,
            outputPath: patchedMainPath,
            workDir: projectDir,
          });
          const patchedMeta = await probeMedia(patchedMainPath);
          const patchedStat = fs.statSync(patchedMainPath);
          actualDuration = Math.max(1, patchedMeta.durationSeconds || actualDuration);

          const syncedTranscript =
            input.style === "text_music"
              ? {
                  ...beatsToTranscript(nextMatched),
                  durationSeconds: Number(actualDuration.toFixed(3)),
                }
              : {
                  ...transcript,
                  durationSeconds: Number(actualDuration.toFixed(3)),
                };
          const syncedTimeline = {
            mainSegments: [{ sourceStart: 0, sourceEnd: Number(actualDuration.toFixed(3)) }],
            brollInserts: [],
          };

          updateProjectFields(projectId, {
            targetSeconds: Math.round(actualDuration),
            transcriptJson: JSON.stringify(syncedTranscript),
            timelineJson: JSON.stringify(syncedTimeline),
          });

          replaceMainAsset(projectId, {
            filename: patchedMainFilename,
            originalName: originalMainName,
            mimeType: "video/mp4",
            sizeBytes: patchedStat.size,
            durationSeconds: actualDuration,
            width: patchedMeta.width ?? cfg.width,
            height: patchedMeta.height ?? cfg.height,
            rotation: 0,
            metaRotation: 0,
          });

          const finalRender = await renderProjectPipeline(projectId, {
            useSavedPlan: true,
            publish: false,
            adapters,
          });
          supersededDraftOutput = firstRender.outputFilename;
          finalOutputFilename = finalRender.outputFilename;
          qaPatched = true;
        }
      }
    } catch (err) {
      if (err instanceof AiCapError) {
        console.warn("[library-reel] storyboard QA skipped due to AI cap:", err.message);
      } else {
        console.warn("[library-reel] storyboard QA skipped:", err);
      }
    }

    // Stage 8: Single atomic publish -> flips status to "rendered" once and unlinks any superseded draft MP4.
    publishRenderedOutput(projectId, finalOutputFilename, {
      previousOutputFilename: supersededDraftOutput,
    });
    try {
      setKey(
        RECENT_REEL_STYLES_KEY,
        rememberRecentReelStyles(recentStyles, reelStyle.id),
      );
    } catch {
      // non-critical
    }
    return { outputFilename: finalOutputFilename, qaPatched };
  } catch (err) {
    const message =
      err instanceof AiCapError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Couldn't generate the video from your library.";
    console.error(`[library-reel] project ${projectId} failed:`, err);
    setStatus(projectId, "failed", { error: message });
    return null;
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // best effort cleanup
      }
    }
  }
}

/**
 * Synchronous entry point called by the UI route and Adonis chat tool:
 * validates the topic, AI cap, and Media Library availability, creates the
 * `video_projects` row, and kicks off background generation + auto-render.
 */
export async function createAndQueueLibraryReel(
  input: CreateLibraryReelInput,
): Promise<{ projectId: number; name: string }> {
  const topic = input.topic.trim();
  if (!topic) {
    throw new Error("Tell Adonis what the video is about first.");
  }

  const tenantId = getCurrentTenant().id;
  assertAiAllowed(tenantId);

  const inventory = summariseCurrentLibraryInventory();
  if (inventory.videoCount === 0 && inventory.photoCount === 0) {
    throw new Error(
      "Your Content Library has no videos or photos yet. Upload a few clips or photos in Content Studio → Library first.",
    );
  }

  const name = (input.name?.trim() || titleFrom(topic, 80) || "Untitled video").slice(0, 120);
  const aspectRatio: AspectRatio = input.aspectRatio === "1:1" ? "1:1" : "9:16";
  const targetSeconds = Math.max(
    15,
    Math.min(60, Math.round(Number(input.targetSeconds) || 25)),
  );

  const project = createProject({
    name,
    aspectRatio,
    targetSeconds,
    toneNotes: input.toneNotes?.trim() || null,
    autoPickLibraryBroll: false,
  });

  setStatus(project.id, "planning", {
    error: null,
    generationStage: "Scanning your Content Library",
  });
  uploadDir(project.id);

  const normalizedInput: CreateLibraryReelInput = {
    ...input,
    topic,
    name,
    aspectRatio,
    targetSeconds,
  };

  void runWithTenant(tenantId, async () => {
    await buildAndRenderLibraryReel(project.id, tenantId, normalizedInput);
  });

  return { projectId: project.id, name };
}
