import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { db, schema } from "@/lib/db";
import { getCurrentTenant, runWithTenant } from "@/lib/db/tenant";
import { getBusinessContext } from "@/lib/ai/businessContext";
import { CONTENT_MODEL } from "@/lib/ai/client";
import { meteredBudgetText } from "@/lib/ai/metered";
import { AiCapError, assertAiAllowed } from "@/lib/ai/usage";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getDesignSystem } from "@/lib/design/system";
import { getTheme, getVenueType } from "@/lib/settings";
import { resolveVideoBrandStyle } from "@/lib/video/brandStyle";
import {
  buildFolderPathMap,
  listLibraryAssets,
  listLibraryFolders,
  resolveOwnedLibraryFile,
} from "@/lib/image/library";
import { isImageExt, isVideoExt } from "@/lib/image/libraryPolicy";
import { listClips, parseClipCategory, resolveLibraryClip } from "@/lib/video/brollLibrary";
import { probe, runFfmpeg, transposeFor } from "@/lib/video/ffmpeg";
import { listTracks } from "@/lib/video/music";
import { copyLibraryClipIntoProject } from "@/lib/video/saveClips";
import {
  createProject,
  ensureUploadDir,
  renderProjectPipeline,
  setStatus,
  updateProjectFields,
  uploadDir,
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

interface ResolvedReelMediaItem extends LibraryMediaItem {
  filePath: string;
  rotation: number;
}

/**
 * Load all tenant-owned videos (first) and photos (fallback) from the Content
 * Studio Media Library, with verified on-disk file paths and folder categories.
 */
export async function listTenantReelMedia(): Promise<ResolvedReelMediaItem[]> {
  const out: ResolvedReelMediaItem[] = [];
  const seenAssetIds = new Set<number>();

  // 1. Video clips (via brollLibrary, which probes duration/dimensions and caches).
  const clips = await listClips();
  for (const clip of clips) {
    if (clip.source !== "media_library" || clip.assetId == null) continue;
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
    });
  }

  // 2. Photos from Media Library (for smooth Ken Burns fallback when video clips
  //    are scarce or absent for a topic/business).
  const assets = listLibraryAssets();
  const folderPaths = buildFolderPathMap(listLibraryFolders());
  for (const a of assets) {
    if (seenAssetIds.has(a.id)) continue;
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
    });
  }

  return out;
}

/**
 * Ask Claude to direct a paced 4–8 scene reel tailored to the topic, style,
 * business voice, and real Media Library folders.
 */
async function planLibraryReel(opts: {
  tenantId: number;
  topic: string;
  style: VideoReelStyle;
  targetSeconds: number;
  preferredFolder?: string | null;
  toneNotes?: string | null;
}): Promise<ReelDirectorPlan> {
  const inventory = summariseCurrentLibraryInventory();
  const inventoryText = formatInventoryForPrompt(inventory);
  const profile = getBusinessProfile();
  const venueType = getVenueType();
  const target = Math.max(15, Math.min(60, Math.round(opts.targetSeconds)));
  const sceneCount = Math.max(4, Math.min(8, Math.round(target / (opts.style === "voiceover" ? 5.2 : 3.4))));

  const styleRules =
    opts.style === "voiceover"
      ? `STYLE: AI VOICEOVER + KARAOKE CAPTIONS (~${target}s total, roughly ${Math.round(target * 2.4)} words spoken across ${sceneCount} scenes).
- Each scene's "text" is ONE crisp, natural spoken sentence (10–22 words) written for a warm human voice — use everyday contractions (don't, you'll, we'll, it's), digits (30 minutes, 5 sessions), and plain conversational Irish English. Never sound like a textbook or an AI essay; no "X isn't just Y" contrasts, no emojis, no bullet symbols, no markdown.
- Together, the scenes flow naturally from a real human hook -> simple explanation -> clear takeaway -> friendly next step (~${target}s spoken aloud).`
      : `STYLE: MUSIC + BOLD ON-SCREEN TEXT BEATS (~${target}s total across ${sceneCount} fast visual cuts of 2.5–4.5s each, no voiceover).
- Each scene's "text" is a punchy, natural on-screen line (4–10 words max) that sounds like a real person talking, using contractions (don't, it's, you'll) and digits (30 mins, 5 sessions). Never use stiff textbook phrasing or "not X, Y" contrasts.
- Scene 1 hooks attention cleanly; middle scenes share concrete useful facts; final scene lands a clear, human takeaway.`;

  const res = await meteredBudgetText({ tenantId: opts.tenantId, agentKey: "video" }, () => ({
    fallbackModel: CONTENT_MODEL,
    maxTokens: 2800,
    system:
      `${getBusinessContext()}\n\n` +
      `${inventoryText}\n\n` +
      `You are directing a short-form social video (${opts.style === "voiceover" ? "narrated reel" : "music + kinetic text reel"}) built directly from this business's Content Library.\n\n` +
      `${styleRules}\n\n` +
      "VISUAL MATCHING RULES:\n" +
      "- For every scene, set `categoryHint` to the EXACT folder name from the Media Library inventory above that best matches the shot (or null if general), and set `visualQuery` to a concrete 4–10 word visual description matching real clips/photos in that folder.\n" +
      "- Vary shots across scenes so the edit feels dynamic and purposeful.\n" +
      "- NEVER invent prices, offers, session durations, phone numbers, or study statistics not in the business context above.\n" +
      "- Plain text only. No emojis, no hashtags inside on-screen text or voiceover (you may write clean plain-English social copy in `caption`).\n\n" +
      "Return ONLY valid JSON matching:\n" +
      `{"hookTitle":"short 3-6 word hook banner","ctaHeadline":"short closing line","ctaSubline":"e.g. Book online or DM us","caption":"ready-to-post Instagram/Facebook caption","musicMood":"calm"|"uplifting"|"energetic"|"editorial","colorGrade":"clean_clinical"|"warm_luxury"|"high_contrast_gym"|"natural_film"|"crisp_daylight","captionStyle":"bold_highlight"|"editorial_minimal"|"pill_box"|"clean_lower","scenes":[{"text":"...","visualQuery":"...","categoryHint":"exact folder name or null","durationSec":3.5}]}`,
    prompt:
      `Topic / brief:\n${opts.topic.trim()}\n` +
      (opts.preferredFolder ? `\nPreferred library folder to feature: ${opts.preferredFolder}` : "") +
      (opts.toneNotes ? `\nAdditional tone/direction notes: ${opts.toneNotes}` : "") +
      `\n\nCreate a ${sceneCount}-scene plan totalling about ${target} seconds.`,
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
 * at exact target canvas dimensions so all scenes concat with zero drift.
 */
async function renderNormalizedSceneClip(opts: {
  scene: MatchedSceneMedia;
  filePath: string;
  rotation: number;
  width: number;
  height: number;
  outputPath: string;
  workDir: string;
}): Promise<void> {
  const { scene, filePath, rotation, width, height, outputPath, workDir } = opts;
  const dur = Math.max(1.0, scene.durationSec);

  if (scene.media.kind === "video") {
    const transpose = transposeFor(rotation);
    const clipDur = scene.media.durationSeconds ?? 0;
    const needsLoop = clipDur > 0 && clipDur - scene.trimStartSec < dur + 0.15;
    const args: string[] = ["-y"];
    if (needsLoop) {
      args.push("-stream_loop", "-1");
    }
    args.push("-noautorotate");
    if (scene.trimStartSec > 0 && !needsLoop) {
      args.push("-ss", scene.trimStartSec.toFixed(3));
    }
    args.push(
      "-i",
      filePath,
      "-t",
      dur.toFixed(3),
      "-an",
      "-vf",
      `${transpose}scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=30,format=yuv420p`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    );
    await runFfmpeg(args, { cwd: workDir, logPrefix: `[library-reel:s${scene.sceneIndex}]` });
    return;
  }

  // Photo -> smooth 30fps Ken Burns clip (zoom_in / zoom_out / pan_left / pan_right).
  // Supersample slightly (1.2x target) before zoompan so motion is silky smooth.
  const frames = Math.max(30, Math.round(dur * 30));
  const motion: PhotoMotionKind = scene.photoMotion ?? "zoom_in";
  const supW = Math.ceil((width * 1.25) / 2) * 2;
  const supH = Math.ceil((height * 1.25) / 2) * 2;

  let zpExpr: string;
  if (motion === "zoom_out") {
    zpExpr = `z='max(1.0,1.12-0.12*on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  } else if (motion === "pan_left") {
    zpExpr = `z='1.12':x='(iw-iw/zoom)*(1-on/${frames})':y='ih/2-(ih/zoom/2)'`;
  } else if (motion === "pan_right") {
    zpExpr = `z='1.12':x='(iw-iw/zoom)*(on/${frames})':y='ih/2-(ih/zoom/2)'`;
  } else {
    zpExpr = `z='min(1.12,1.0+0.12*on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  }

  const vf =
    `scale=${supW}:${supH}:force_original_aspect_ratio=increase,crop=${supW}:${supH},setsar=1,` +
    `zoompan=${zpExpr}:d=${frames}:s=${width}x${height}:fps=30,format=yuv420p`;

  await runFfmpeg(
    [
      "-y",
      "-i",
      filePath,
      "-vf",
      vf,
      "-t",
      dur.toFixed(3),
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    { cwd: workDir, logPrefix: `[library-reel:photo-s${scene.sceneIndex}]` },
  );
}

/**
 * Stitch normalized 30fps scene MP4s into the project's base `main` MP4,
 * optionally muxing the AI voiceover MP3.
 */
async function assembleMainMontage(opts: {
  scenePaths: string[];
  voiceoverPath: string | null;
  outputPath: string;
  workDir: string;
}): Promise<void> {
  const { scenePaths, voiceoverPath, outputPath, workDir } = opts;
  const listPath = path.join(workDir, `concat-${crypto.randomBytes(4).toString("hex")}.txt`);
  const listContent = scenePaths
    .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
    .join("\n");
  fs.writeFileSync(listPath, listContent, "utf8");

  try {
    if (voiceoverPath && fs.existsSync(voiceoverPath)) {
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
          voiceoverPath,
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
      // best effort cleanup
    }
  }
}

/**
 * Execute the full background library-reel pipeline:
 * plan scenes -> TTS (if voiceover) -> match library clips/photos ->
 * stitch normalized montage -> save transcript + timeline + look ->
 * run broadcast FFmpeg renderProjectPipeline() to produce final MP4.
 */
export async function buildAndRenderLibraryReel(
  projectId: number,
  tenantId: number,
  input: CreateLibraryReelInput,
): Promise<void> {
  const tempFiles: string[] = [];
  try {
    setStatus(projectId, "planning", { error: null });

    const mediaItems = await listTenantReelMedia();
    if (mediaItems.length === 0) {
      throw new Error(
        "Your Media Library has no videos or photos yet. Upload a few clips or photos in Content Studio → Library first.",
      );
    }

    const mediaByAssetId = new Map(mediaItems.map((m) => [m.assetId, m]));

    // 1. Direct the reel with Claude
    const plan = await planLibraryReel({
      tenantId,
      topic: input.topic,
      style: input.style,
      targetSeconds: input.targetSeconds,
      preferredFolder: input.preferredFolder,
      toneNotes: input.toneNotes,
    });

    const projectDir = ensureUploadDir(projectId);
    const runTag = crypto.randomBytes(4).toString("hex");
    const venueType = getVenueType();
    const profile = getBusinessProfile();
    const theme = getTheme();
    const brandStyle = resolveVideoBrandStyle({
      designSystem: getDesignSystem(),
      theme,
      venueType,
    });

    // 2. Audio + scene timings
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
    }>;

    if (input.style === "voiceover") {
      const fullScript = plan.scenes.map((s) => s.text.trim()).join(" ");
      voiceoverPath = path.join(projectDir, `voiceover-${runTag}.mp3`);
      tempFiles.push(voiceoverPath);

      const vo = await synthesizeReelVoiceover({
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
        };
      });
      transcript = beatsToTranscript(timedScenes);
    }

    // 3. Match library videos (first) + photos (Ken Burns fallback) to each scene
    const matched = matchMediaToScenes(timedScenes, mediaItems, {
      aspectRatio: input.aspectRatio,
      preferredFolder: input.preferredFolder,
    });

    // 4. Normalize each scene clip to exact target WxH @ 30fps and stitch main-reel.mp4
    const cfg = configFor(input.aspectRatio);
    const scenePaths: string[] = [];
    for (const m of matched) {
      const resolved = mediaByAssetId.get(m.media.assetId);
      if (!resolved) continue;
      const sceneFile = path.join(projectDir, `scene-${runTag}-${m.sceneIndex}.mp4`);
      tempFiles.push(sceneFile);
      await renderNormalizedSceneClip({
        scene: m,
        filePath: resolved.filePath,
        rotation: resolved.rotation,
        width: cfg.width,
        height: cfg.height,
        outputPath: sceneFile,
        workDir: projectDir,
      });
      scenePaths.push(sceneFile);
    }

    if (scenePaths.length === 0) {
      throw new Error("Could not prepare any library media clips for this video.");
    }

    const mainFilename = `main-library-${runTag}.mp4`;
    const mainOutputPath = path.join(projectDir, mainFilename);
    await assembleMainMontage({
      scenePaths,
      voiceoverPath,
      outputPath: mainOutputPath,
      workDir: projectDir,
    });

    const mainMeta = await probe(mainOutputPath);
    const mainStat = fs.statSync(mainOutputPath);
    const actualDuration = Math.max(
      1,
      mainMeta.durationSeconds || transcript.durationSeconds,
    );

    // Ensure transcript duration matches actual assembled video duration cleanly
    transcript = {
      ...transcript,
      durationSeconds: Number(actualDuration.toFixed(3)),
    };

    // Persist assembled montage as the project's `main` video_asset row
    db.insert(schema.videoAssets)
      .values({
        projectId,
        kind: "main",
        filename: mainFilename,
        originalName: `${titleFrom(input.name || input.topic, 50) || "Library Reel"}.mp4`,
        mimeType: "video/mp4",
        sizeBytes: mainStat.size,
        durationSeconds: actualDuration,
        width: mainMeta.width ?? cfg.width,
        height: mainMeta.height ?? cfg.height,
        rotation: 0,
        metaRotation: 0,
      })
      .run();

    // Attach distinct chosen library video clips as broll assets so the operator
    // can easily see or swap them later inside the CapCut-style VideoEditor.
    const uniqueVideoFilenames = [
      ...new Set(
        matched
          .filter((m) => m.media.kind === "video")
          .map((m) => m.media.filename),
      ),
    ].slice(0, 8);
    for (const fn of uniqueVideoFilenames) {
      try {
        await copyLibraryClipIntoProject(projectId, tenantId, fn, "broll");
      } catch (err) {
        console.warn(`[library-reel] optional broll copy skipped for ${fn}:`, err);
      }
    }

    // 5. Pick background music + build broadcast post-production VideoEditConfig
    const tracks = listTracks();
    const musicFilename = chooseMusicTrack(tracks, plan.musicMood, venueType);
    const musicVolume = input.style === "voiceover" ? 0.16 : 0.42;

    const fallbackContact =
      profile.phone ||
      profile.website.replace(/^https?:\/\//, "").replace(/\/$/, "");

    // Respect calm editorial DesignSystems (e.g. Optimal Health Sage Field):
    // never let a light editorial brand accidentally get loud ALL-CAPS TikTok
    // captions or an off-brand rusty orange accent.
    const captionStyle = brandStyle.isLightEditorial
      ? plan.captionStyle === "clean_lower"
        ? "clean_lower"
        : "editorial_minimal"
      : plan.captionStyle;

    const editConfig: VideoEditConfig = {
      ...DEFAULT_VIDEO_EDIT_CONFIG,
      colorGrade: brandStyle.isLightEditorial ? brandStyle.defaultColorGrade : plan.colorGrade,
      captionStyle,
      captionAccentHex: brandStyle.captionAccentHex,
      hookTitle: plan.hookTitle,
      hookDurationSec: Math.min(3.0, Math.max(1.8, (timedScenes[0]?.durationSec ?? 3) * 0.85)),
      progressBar: true,
      voiceEnhance: input.style === "voiceover",
      musicAutoDuck: input.style === "voiceover",
      punchInZoom: !brandStyle.isLightEditorial,
      brollTransition: "dissolve",
      autoPickLibraryBroll: false,
      endCard: {
        enabled: true,
        headline: plan.ctaHeadline,
        cta: plan.ctaSubline,
        contact: fallbackContact,
        durationSec: 2.5,
      },
    };

    const timeline = {
      mainSegments: [{ sourceStart: 0, sourceEnd: Number(actualDuration.toFixed(3)) }],
      brollInserts: [],
    };

    // Persist social caption alongside brief in toneNotes so it's immediately visible
    const notesParts = [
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
      captionFont: brandStyle.isLightEditorial
        ? "Inter"
        : input.style === "voiceover"
          ? "Arial Black"
          : "Inter",
      transcriptJson: JSON.stringify(transcript),
      planJson: JSON.stringify({ brollInserts: [] }),
      timelineJson: JSON.stringify(timeline),
      editConfigJson: JSON.stringify(editConfig),
    });

    // 6. Auto-render the finished broadcast MP4 immediately
    await renderProjectPipeline(projectId, { useSavedPlan: true });
  } catch (err) {
    const message =
      err instanceof AiCapError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Couldn't generate the video from your library.";
    console.error(`[library-reel] project ${projectId} failed:`, err);
    setStatus(projectId, "failed", { error: message });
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
  const targetSeconds = Math.max(15, Math.min(60, Math.round(Number(input.targetSeconds) || 25)));

  const project = createProject({
    name,
    aspectRatio,
    targetSeconds,
    toneNotes: input.toneNotes?.trim() || null,
    autoPickLibraryBroll: false,
  });

  // Mark planning right away so the editor & Content Studio hub immediately show active work.
  setStatus(project.id, "planning", { error: null });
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
