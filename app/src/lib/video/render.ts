import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { AspectRatio, CaptionConfig } from "@/lib/video/captions";
import {
  buildAssCaptions,
  captionFontSourcePaths,
  configFor,
  findFont,
} from "@/lib/video/captions";
import type { CutPlan } from "@/lib/ai/planCut";
import type { Transcript } from "@/lib/ai/transcribe";
import {
  ffmpegPath,
  hasAudioStream,
  probe,
  runFfmpeg,
  transposeFor,
} from "@/lib/video/ffmpeg";
import {
  renderBrandedEndCardPng,
  renderCaptionScrimPng,
  renderHookBannerPng,
  renderLowerThirdPng,
} from "@/lib/video/overlays";
import type { VideoBrandStyle } from "@/lib/video/brandStyle";
import {
  cropXExpression,
  findColorGrade,
  normalizeVideoEditConfig,
  segmentZoomFactor,
  voiceEnhanceFilterChain,
  type VideoEditConfig,
} from "@/lib/video/styleModel";
import {
  buildTimeRemap,
  computeKeepRanges,
  DEFAULT_TRIM_CONFIG,
  remapWords,
  selectExpr,
} from "@/lib/video/trim";
import {
  outputDuration,
  remapWordsThroughSegments,
  type MainSegment,
} from "@/lib/video/timeline";

export interface RenderInput {
  mainPath: string;
  /** Detected display rotation of the main clip in degrees (0/90/180/270). */
  mainRotation?: number;
  brollAssets: Array<{
    assetId: number;
    filePath: string;
    /** Detected display rotation of this B-roll clip. */
    rotation?: number;
  }>;
  plan: CutPlan;
  transcript: Transcript;
  aspectRatio: AspectRatio;
  outputPath: string;
  workDir: string;
  captionFont?: string | null;
  /** Absolute path to background music track, or null for no music. */
  musicPath?: string | null;
  /** Music gain (0..1). Defaults to 0.2 when not provided. */
  musicVolume?: number | null;
  /**
   * The editable main-track cut: an ordered list of source-clip slices that
   * are split out and concatenated (in this order) to form the main stream.
   * When present this SUPERSEDES `autoTrimSilence` (the trim is already baked
   * into the segments) and supports reordering. B-roll insert times and the
   * transcript are expected in OUTPUT coordinates relative to these segments.
   */
  mainSegments?: MainSegment[];
  /** Cut long silences to a short pause. Legacy path when no `mainSegments`. */
  autoTrimSilence?: boolean;
  /** Bookend the reel with logo intro overlay. */
  showIntroOutro?: boolean;
  /** Path to the business logo image (PNG/JPG). Used for intro and end card. */
  logoPath?: string | null;
  /** Total seconds the logo is visible at the start (fade + hold + fade). */
  introDurationSec?: number | null;
  /** Post-production look, audio, caption style, framing and graphics config. */
  editConfig?: VideoEditConfig | null;
  /** Tenant live brand accent hex (e.g. "#5B95FF") used for captions and graphics. */
  brandAccentHex?: string | null;
  /** Tenant heading font id or family name used for Satori motion graphics. */
  brandHeadingFont?: string | null;
  /** Tenant business name used as fallback on the branded CTA end card. */
  businessName?: string | null;
  /** Optional DesignSystem-derived video brand style (ground, ink, accent, fonts). */
  brandStyle?: VideoBrandStyle | null;
}

/**
 * Scale-to-cover + crop chain supporting optional punch-in zoom and horizontal
 * framing bias (`cropXExpr`). Scale target is rounded to even dimensions so
 * `yuv420p` encoders never fail on odd dimensions.
 */
function scaleCropChain(
  width: number,
  height: number,
  zoom: number,
  cropXExpr: string,
): string {
  const sw = Math.ceil((width * zoom) / 2) * 2;
  const sh = Math.ceil((height * zoom) / 2) * 2;
  return `scale=${sw}:${sh}:force_original_aspect_ratio=increase,crop=${width}:${height}:${cropXExpr}:(ih-${height})/2,setsar=1,fps=30`;
}

/**
 * Render the final MP4: main video scaled/cropped to target ratio with
 * optional jump-cut punch-in zoom, horizontal framing bias, colour grade,
 * B-roll cutaways (cut or alpha dissolve), brand-aware multi-style captions,
 * Satori PNG motion graphics (hook banner, lower-third, optional CTA end card),
 * and broadcast audio polish with sidechain music auto-ducking.
 *
 * Uses zero `drawtext` filters (Railway Linux `ffmpeg-static` 7.0.2 omits it).
 */
export async function renderProject(input: RenderInput): Promise<void> {
  const cfg = configFor(input.aspectRatio);
  const font = findFont(input.captionFont);
  const edit = normalizeVideoEditConfig(input.editConfig);
  const accentHex =
    edit.captionAccentHex ??
    input.brandStyle?.captionAccentHex ??
    input.brandAccentHex ??
    "#ff6a32";
  const barAccentHex = input.brandStyle?.accentHex ?? accentHex;
  const gradeFilter = findColorGrade(edit.colorGrade).ffmpegFilter;
  const cropX = cropXExpression(edit.cropOffsetX);
  const runId = crypto.randomBytes(4).toString("hex");
  const tempFiles: string[] = [];

  try {
    // Stage any bundled font files alongside captions.ass so libass resolves them.
    for (const src of captionFontSourcePaths(font)) {
      if (fs.existsSync(src)) {
        const dst = path.join(input.workDir, path.basename(src));
        try {
          fs.copyFileSync(src, dst);
        } catch (err) {
          console.warn(`[render] could not stage font ${path.basename(src)}:`, err);
        }
      }
    }

    // ── Main-track planning ─────────────────────────────────────────────
    const segments =
      input.mainSegments && input.mainSegments.length > 0
        ? input.mainSegments
        : null;
    const trimming = !segments && !!input.autoTrimSilence;
    const keepRanges = trimming
      ? computeKeepRanges(
          input.transcript.words,
          input.transcript.durationSeconds,
          DEFAULT_TRIM_CONFIG,
        )
      : [
          {
            start: 0,
            end: Math.max(input.transcript.durationSeconds || 1, 1),
          },
        ];
    const remap = buildTimeRemap(keepRanges);
    const effectiveDuration = segments
      ? Math.max(outputDuration(segments), 0.5)
      : trimming
        ? Math.max(remap.newDuration, 0.5)
        : Math.max(input.transcript.durationSeconds || 1, 0.5);

    const renderWords = segments
      ? remapWordsThroughSegments(input.transcript.words, segments)
      : trimming
        ? remapWords(input.transcript.words, remap)
        : input.transcript.words;

    let assPath: string | null = null;
    if (edit.captionStyle !== "none") {
      const ass = buildAssCaptions(renderWords, cfg, font.name, {
        style: edit.captionStyle,
        accentHex,
        brandStyle: input.brandStyle,
      });
      assPath = path.join(input.workDir, "captions.ass");
      fs.writeFileSync(assPath, ass, "utf8");
    }

    const mainHasAudio = await hasAudioStream(input.mainPath);

    // ── Pre-render Satori PNG motion graphics (never drawtext) ──────────
    let scrimPngPath: string | null = null;
    if (
      assPath !== null &&
      (edit.captionStyle === "brand" || edit.captionStyle === "editorial_minimal")
    ) {
      const scrimPng = await renderCaptionScrimPng({
        width: cfg.width,
        height: cfg.height,
        brandStyle: input.brandStyle,
      });
      scrimPngPath = path.join(input.workDir, `overlay-scrim-${runId}.png`);
      fs.writeFileSync(scrimPngPath, scrimPng);
      tempFiles.push(scrimPngPath);
    }
    let hookPngPath: string | null = null;
    const hookDur = edit.hookTitle
      ? Math.min(edit.hookDurationSec, Math.max(0.8, effectiveDuration))
      : 0;
    if (edit.hookTitle && hookDur > 0.4) {
      const png = await renderHookBannerPng({
        title: edit.hookTitle,
        accentHex: barAccentHex,
        width: cfg.width,
        height: cfg.height,
        headingFont: input.brandHeadingFont,
        brandStyle: input.brandStyle,
      });
      hookPngPath = path.join(input.workDir, `overlay-hook-${runId}.png`);
      fs.writeFileSync(hookPngPath, png);
      tempFiles.push(hookPngPath);
    }

    let ltPngPath: string | null = null;
    let ltStart = 0;
    let ltDur = 0;
    if (edit.lowerThird && edit.lowerThird.title) {
      ltStart = Math.max(
        0,
        Math.min(edit.lowerThird.startSec, Math.max(0, effectiveDuration - 0.5)),
      );
      ltDur = Math.min(
        edit.lowerThird.durationSec,
        Math.max(0, effectiveDuration - ltStart),
      );
      if (ltDur >= 0.4) {
        const png = await renderLowerThirdPng({
          title: edit.lowerThird.title,
          subtitle: edit.lowerThird.subtitle,
          accentHex: barAccentHex,
          width: cfg.width,
          height: cfg.height,
          headingFont: input.brandHeadingFont,
          brandStyle: input.brandStyle,
        });
        ltPngPath = path.join(input.workDir, `overlay-lt-${runId}.png`);
        fs.writeFileSync(ltPngPath, png);
        tempFiles.push(ltPngPath);
      }
    }

    // ── Inputs ──────────────────────────────────────────────────────────
    const ffArgs: string[] = ["-y"];
    let nextInputIdx = 0;
    const addInput = (...args: string[]): number => {
      const idx = nextInputIdx++;
      ffArgs.push(...args);
      return idx;
    };

    // Main input is always index 0. -noautorotate disables ffmpeg's silent
    // rotation pass so transposeFor() is the single source of truth.
    addInput("-noautorotate", "-i", input.mainPath);

    const brollByAssetId = new Map(
      input.brollAssets.map((b) => [b.assetId, b]),
    );
    const inserts: Array<{
      inputIndex: number;
      startSec: number;
      endSec: number;
      rotation: number;
      sourceStart: number;
    }> = [];
    for (const ins of input.plan.brollInserts) {
      const asset = brollByAssetId.get(ins.brollAssetId);
      if (!asset) continue;
      const startSec = ins.startSec;
      const endSec = ins.endSec;
      if (endSec - startSec < 0.4) continue;
      const sourceStart = Math.max(0, ins.brollStartSec ?? 0);
      const inputIndex =
        sourceStart > 0
          ? addInput(
              "-noautorotate",
              "-ss",
              sourceStart.toFixed(3),
              "-i",
              asset.filePath,
            )
          : addInput("-noautorotate", "-i", asset.filePath);
      inserts.push({
        inputIndex,
        startSec,
        endSec,
        rotation: asset.rotation ?? 0,
        sourceStart,
      });
    }

    let musicInputIndex: number | null = null;
    if (input.musicPath && fs.existsSync(input.musicPath)) {
      musicInputIndex = addInput("-stream_loop", "-1", "-i", input.musicPath);
    }

    let nullAudioInputIndex: number | null = null;
    if (!mainHasAudio && musicInputIndex === null) {
      nullAudioInputIndex = addInput(
        "-f",
        "lavfi",
        "-t",
        effectiveDuration.toFixed(3),
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=44100",
      );
    }

    let logoInputIndex: number | null = null;
    const wantsLogoIntro =
      !!input.showIntroOutro &&
      !!input.logoPath &&
      fs.existsSync(input.logoPath);
    const introDuration = Math.max(
      0.5,
      Math.min(10, Number(input.introDurationSec ?? 1.6)),
    );
    if (wantsLogoIntro) {
      logoInputIndex = addInput(
        "-loop",
        "1",
        "-framerate",
        "30",
        "-t",
        (introDuration + 0.1).toFixed(2),
        "-i",
        input.logoPath as string,
      );
    }

    let scrimInputIndex: number | null = null;
    if (scrimPngPath) {
      scrimInputIndex = addInput("-i", scrimPngPath);
    }

    let hookInputIndex: number | null = null;
    if (hookPngPath) {
      hookInputIndex = addInput(
        "-loop",
        "1",
        "-framerate",
        "30",
        "-t",
        (hookDur + 0.1).toFixed(2),
        "-i",
        hookPngPath,
      );
    }

    let lowerThirdInputIndex: number | null = null;
    if (ltPngPath) {
      lowerThirdInputIndex = addInput(
        "-loop",
        "1",
        "-framerate",
        "30",
        "-t",
        (ltDur + 0.1).toFixed(2),
        "-i",
        ltPngPath,
      );
    }

    // ── Filter graph: video ─────────────────────────────────────────────
    const mainTranspose = transposeFor(input.mainRotation);
    const filters: string[] = [];

    if (segments) {
      const usePunchIn = edit.punchInZoom && segments.length > 1;
      if (segments.length === 1) {
        const s = segments[0];
        filters.push(
          `[0:v]trim=start=${s.sourceStart.toFixed(3)}:end=${s.sourceEnd.toFixed(
            3,
          )},setpts=PTS-STARTPTS,${mainTranspose}${scaleCropChain(
            cfg.width,
            cfg.height,
            1.0,
            cropX,
          )}${gradeFilter ? `,${gradeFilter}` : ""}[main]`,
        );
      } else if (usePunchIn) {
        const vins = segments.map((_, i) => `[vin${i}]`).join("");
        filters.push(`[0:v]split=${segments.length}${vins}`);
        const vlabels: string[] = [];
        segments.forEach((s, i) => {
          const zoom = segmentZoomFactor(i, edit.punchInZoom, segments.length);
          filters.push(
            `[vin${i}]trim=start=${s.sourceStart.toFixed(
              3,
            )}:end=${s.sourceEnd.toFixed(
              3,
            )},setpts=PTS-STARTPTS,${mainTranspose}${scaleCropChain(
              cfg.width,
              cfg.height,
              zoom,
              cropX,
            )}[sv${i}]`,
          );
          vlabels.push(`[sv${i}]`);
        });
        if (gradeFilter) {
          filters.push(
            `${vlabels.join("")}concat=n=${segments.length}:v=1:a=0[catv]`,
          );
          filters.push(`[catv]${gradeFilter}[main]`);
        } else {
          filters.push(
            `${vlabels.join("")}concat=n=${segments.length}:v=1:a=0[main]`,
          );
        }
      } else {
        const vins = segments.map((_, i) => `[vin${i}]`).join("");
        filters.push(`[0:v]split=${segments.length}${vins}`);
        const vlabels: string[] = [];
        segments.forEach((s, i) => {
          filters.push(
            `[vin${i}]trim=start=${s.sourceStart.toFixed(
              3,
            )}:end=${s.sourceEnd.toFixed(3)},setpts=PTS-STARTPTS[sv${i}]`,
          );
          vlabels.push(`[sv${i}]`);
        });
        filters.push(
          `${vlabels.join("")}concat=n=${segments.length}:v=1:a=0[catv]`,
        );
        filters.push(
          `[catv]${mainTranspose}${scaleCropChain(
            cfg.width,
            cfg.height,
            1.0,
            cropX,
          )}${gradeFilter ? `,${gradeFilter}` : ""}[main]`,
        );
      }
    } else if (trimming) {
      filters.push(
        `[0:v]select='${selectExpr(keepRanges)}',setpts=N/FRAME_RATE/TB,${mainTranspose}${scaleCropChain(
          cfg.width,
          cfg.height,
          1.0,
          cropX,
        )}${gradeFilter ? `,${gradeFilter}` : ""}[main]`,
      );
    } else {
      filters.push(
        `[0:v]${mainTranspose}${scaleCropChain(
          cfg.width,
          cfg.height,
          1.0,
          cropX,
        )}${gradeFilter ? `,${gradeFilter}` : ""}[main]`,
      );
    }

    for (const ins of inserts) {
      const brollTranspose = transposeFor(ins.rotation);
      const dur = Math.max(0.4, ins.endSec - ins.startSec);
      const base =
        `[${ins.inputIndex}:v]${brollTranspose}${scaleCropChain(
          cfg.width,
          cfg.height,
          1.0,
          "(iw-ow)/2",
        )}${gradeFilter ? `,${gradeFilter}` : ""}` +
        `,trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS`;

      if (edit.brollTransition === "dissolve") {
        const fadeD = Math.min(0.25, dur / 3);
        const fadeOutSt = Math.max(0, dur - fadeD);
        filters.push(
          `${base},format=yuva420p,` +
            `fade=t=in:st=0:d=${fadeD.toFixed(3)}:alpha=1,` +
            `fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${fadeD.toFixed(3)}:alpha=1,` +
            `setpts=PTS-STARTPTS+${ins.startSec.toFixed(3)}/TB[b${ins.inputIndex}]`,
        );
      } else {
        filters.push(
          `${base},setpts=PTS-STARTPTS+${ins.startSec.toFixed(3)}/TB[b${ins.inputIndex}]`,
        );
      }
    }

    let currentVideo = "main";
    for (let i = 0; i < inserts.length; i++) {
      const ins = inserts[i];
      const out = i === inserts.length - 1 ? "premerge" : `m${i + 1}`;
      filters.push(
        `[${currentVideo}][b${ins.inputIndex}]overlay=enable='between(t,${ins.startSec.toFixed(
          3,
        )},${ins.endSec.toFixed(3)})':eof_action=pass[${out}]`,
      );
      currentVideo = out;
    }

    if (scrimInputIndex !== null) {
      filters.push(`[${scrimInputIndex}:v]format=rgba[cap_scrim]`);
      filters.push(
        `[${currentVideo}][cap_scrim]overlay=0:0:eof_action=repeat[v_scrim]`,
      );
      currentVideo = "v_scrim";
    }

    if (assPath) {
      const assPathForFilter = escapeFilterPath(assPath);
      filters.push(
        `[${currentVideo}]subtitles='${assPathForFilter}':fontsdir='${escapeFilterPath(
          path.dirname(assPath),
        )}'[v_cap]`,
      );
      currentVideo = "v_cap";
    }

    if (hookInputIndex !== null) {
      const fadeD = Math.min(0.3, hookDur / 3);
      const fadeOutSt = Math.max(0, hookDur - fadeD);
      const slideInD = Math.min(0.38, hookDur / 3);
      filters.push(
        `[${hookInputIndex}:v]format=rgba,` +
          `fade=t=in:st=0:d=${fadeD.toFixed(3)}:alpha=1,` +
          `fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${fadeD.toFixed(3)}:alpha=1[hook_anim]`,
      );
      // Quadratic ease-out slide-down entrance (-44px -> 0) paired with alpha dissolve.
      filters.push(
        `[${currentVideo}][hook_anim]overlay=x=0:y='-44*pow(1-min(t/${slideInD.toFixed(3)}\\,1)\\,2)':enable='between(t,0,${hookDur.toFixed(
          3,
        )})':eof_action=pass[v_hook]`,
      );
      currentVideo = "v_hook";
    }

    if (lowerThirdInputIndex !== null) {
      const fadeD = Math.min(0.3, ltDur / 3);
      const fadeOutSt = Math.max(0, ltDur - fadeD);
      const slideInD = Math.min(0.42, ltDur / 3);
      filters.push(
        `[${lowerThirdInputIndex}:v]format=rgba,` +
          `fade=t=in:st=0:d=${fadeD.toFixed(3)}:alpha=1,` +
          `fade=t=out:st=${fadeOutSt.toFixed(3)}:d=${fadeD.toFixed(3)}:alpha=1,` +
          `setpts=PTS-STARTPTS+${ltStart.toFixed(3)}/TB[lt_anim]`,
      );
      // Quadratic ease-out slide-in from left (-68px -> 0) paired with alpha dissolve.
      filters.push(
        `[${currentVideo}][lt_anim]overlay=x='-68*pow(1-min(max(t-${ltStart.toFixed(3)}\\,0)/${slideInD.toFixed(3)}\\,1)\\,2)':y=0:enable='between(t,${ltStart.toFixed(
          3,
        )},${(ltStart + ltDur).toFixed(3)})':eof_action=pass[v_lt]`,
      );
      currentVideo = "v_lt";
    }

    if (edit.progressBar && effectiveDuration > 0.5) {
      const accentRaw = barAccentHex.replace(/^#/, "");
      const barH = Math.max(6, Math.round(cfg.height * 0.004));
      filters.push(
        `color=c=0x${accentRaw}:s=${cfg.width}x${barH}:r=30:d=${effectiveDuration.toFixed(3)}[pbar]`,
      );
      filters.push(
        `[${currentVideo}][pbar]overlay=x='-W+(W*min(t/${effectiveDuration.toFixed(3)}\\,1))':y=0:shortest=1[v_pbar]`,
      );
      currentVideo = "v_pbar";
    }

    if (wantsLogoIntro && logoInputIndex !== null) {
      const fadeIn = Math.min(0.45, Math.max(0.15, introDuration * 0.22));
      const fadeOutStart = Math.max(0, introDuration - fadeIn);
      const logoWidth = Math.round(cfg.width * 0.55);
      filters.push(
        `[${logoInputIndex}:v]format=rgba,scale=${logoWidth}:-1:flags=lanczos,` +
          `fade=t=in:st=0:d=${fadeIn.toFixed(2)}:alpha=1,` +
          `fade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeIn.toFixed(2)}:alpha=1[logo_anim]`,
      );
      filters.push(
        `[${currentVideo}][logo_anim]overlay=x=(W-w)/2:y=(H-h)/2:enable='between(t,0,${introDuration.toFixed(
          2,
        )})':eof_action=pass[v_logo]`,
      );
      currentVideo = "v_logo";
    }

    // ── Filter graph: audio ─────────────────────────────────────────────
    let audioMapArg: string;
    const rawVol =
      typeof input.musicVolume === "number" ? input.musicVolume : 0.2;
    const musicVol = Math.max(0, Math.min(1, rawVol));
    const musicFadeOutStart = Math.max(0, effectiveDuration - 1);

    if (mainHasAudio) {
      let voiceLabel = "[0:a]";
      if (segments) {
        if (segments.length === 1) {
          const s = segments[0];
          filters.push(
            `[0:a]atrim=start=${s.sourceStart.toFixed(
              3,
            )}:end=${s.sourceEnd.toFixed(3)},asetpts=PTS-STARTPTS[main_audio]`,
          );
        } else {
          const ains = segments.map((_, i) => `[ain${i}]`).join("");
          filters.push(`[0:a]asplit=${segments.length}${ains}`);
          const alabels: string[] = [];
          segments.forEach((s, i) => {
            filters.push(
              `[ain${i}]atrim=start=${s.sourceStart.toFixed(
                3,
              )}:end=${s.sourceEnd.toFixed(3)},asetpts=PTS-STARTPTS[sa${i}]`,
            );
            alabels.push(`[sa${i}]`);
          });
          filters.push(
            `${alabels.join("")}concat=n=${segments.length}:v=0:a=1[main_audio]`,
          );
        }
        voiceLabel = "[main_audio]";
      } else if (trimming) {
        filters.push(
          `[0:a]aselect='${selectExpr(keepRanges)}',asetpts=N/SR/TB[main_audio]`,
        );
        voiceLabel = "[main_audio]";
      }

      if (edit.voiceEnhance) {
        filters.push(`${voiceLabel}${voiceEnhanceFilterChain()}[voice_clean]`);
        voiceLabel = "[voice_clean]";
      }

      if (musicInputIndex !== null) {
        filters.push(
          `[${musicInputIndex}:a]atrim=duration=${effectiveDuration.toFixed(
            3,
          )},asetpts=PTS-STARTPTS,volume=${musicVol.toFixed(
            3,
          )},afade=t=in:st=0:d=0.5,afade=t=out:st=${musicFadeOutStart.toFixed(
            3,
          )}:d=1[mus_raw]`,
        );
        if (edit.musicAutoDuck) {
          filters.push(
            `${voiceLabel}aresample=44100,aformat=channel_layouts=stereo,asplit=2[v_mix][v_sc]`,
          );
          filters.push(
            `[mus_raw]aresample=44100,aformat=channel_layouts=stereo[mus_sc]`,
          );
          filters.push(
            `[mus_sc][v_sc]sidechaincompress=threshold=0.04:ratio=6:attack=40:release=350:makeup=1[mus_ducked]`,
          );
          filters.push(
            `[v_mix][mus_ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
          );
        } else {
          filters.push(
            `${voiceLabel}aresample=44100,aformat=channel_layouts=stereo[v_mix]`,
          );
          filters.push(
            `[mus_raw]aresample=44100,aformat=channel_layouts=stereo[mus_norm]`,
          );
          filters.push(
            `[v_mix][mus_norm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
          );
        }
        audioMapArg = "[aout]";
      } else {
        audioMapArg = voiceLabel === "[0:a]" ? "0:a?" : voiceLabel;
      }
    } else if (musicInputIndex !== null) {
      filters.push(
        `[${musicInputIndex}:a]atrim=duration=${effectiveDuration.toFixed(
          3,
        )},asetpts=PTS-STARTPTS,volume=${musicVol.toFixed(
          3,
        )},afade=t=in:st=0:d=0.5,afade=t=out:st=${musicFadeOutStart.toFixed(
          3,
        )}:d=1[aout]`,
      );
      audioMapArg = "[aout]";
    } else {
      audioMapArg = `${nullAudioInputIndex}:a`;
    }

    const wantsEndCard = Boolean(
      edit.endCard?.enabled &&
        (edit.endCard.headline ||
          edit.endCard.cta ||
          edit.endCard.contact ||
          input.businessName),
    );
    const bodyOutputPath = wantsEndCard
      ? path.join(input.workDir, `body-${runId}.mp4`)
      : input.outputPath;
    if (wantsEndCard) tempFiles.push(bodyOutputPath);

    ffArgs.push("-filter_complex", filters.join(";"));
    ffArgs.push("-map", `[${currentVideo}]`);
    ffArgs.push("-map", audioMapArg);
    ffArgs.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      "-shortest",
      bodyOutputPath,
    );

    await runFfmpeg(ffArgs, { cwd: input.workDir, logPrefix: "[render]" });

    if (wantsEndCard && edit.endCard) {
      const endCardMp4Path = path.join(input.workDir, `end-card-${runId}.mp4`);
      tempFiles.push(endCardMp4Path);

      await renderBrandedEndCardClip({
        aspectRatio: input.aspectRatio,
        outputPath: endCardMp4Path,
        workDir: input.workDir,
        businessName: input.businessName,
        headline: edit.endCard.headline,
        cta: edit.endCard.cta,
        contact: edit.endCard.contact,
        accentHex: barAccentHex,
        logoPath: input.logoPath,
        headingFont: input.brandHeadingFont,
        durationSec: edit.endCard.durationSec,
        brandStyle: input.brandStyle,
      });

      await concatWithEndCard({
        body: bodyOutputPath,
        endCard: endCardMp4Path,
        output: input.outputPath,
        workDir: input.workDir,
      });
    }
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // Best-effort temp cleanup.
      }
    }
  }
}

export interface BrandedEndCardClipInput {
  aspectRatio: AspectRatio;
  outputPath: string;
  workDir: string;
  businessName?: string | null;
  headline: string;
  cta: string;
  contact: string;
  accentHex?: string | null;
  logoPath?: string | null;
  headingFont?: string | null;
  durationSec?: number;
  brandStyle?: VideoBrandStyle | null;
}

/**
 * Render a Satori-composited dark luxury branded CTA end-card MP4 clip (with
 * silent stereo audio and gentle fade-in). Uses zero FFmpeg `drawtext` filters
 * so it runs cleanly on Railway Linux `ffmpeg-static` 7.0.2.
 */
export async function renderBrandedEndCardClip(
  args: BrandedEndCardClipInput,
): Promise<void> {
  const cfg = configFor(args.aspectRatio);
  const runId = crypto.randomBytes(4).toString("hex");
  const pngPath = path.join(args.workDir, `end-card-${runId}.png`);
  const endDur = Math.max(1, Math.min(8, args.durationSec ?? 3));
  const fadeD = Math.min(0.35, endDur / 4);
  try {
    const png = await renderBrandedEndCardPng({
      businessName: args.businessName,
      headline: args.headline,
      cta: args.cta,
      contact: args.contact,
      accentHex: args.accentHex,
      logoPath: args.logoPath,
      width: cfg.width,
      height: cfg.height,
      headingFont: args.headingFont,
      brandStyle: args.brandStyle,
    });
    fs.writeFileSync(pngPath, png);

    await runFfmpeg(
      [
        "-y",
        "-loop",
        "1",
        "-framerate",
        "30",
        "-t",
        endDur.toFixed(2),
        "-i",
        pngPath,
        "-f",
        "lavfi",
        "-t",
        endDur.toFixed(2),
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=44100",
        "-vf",
        `fps=30,setsar=1,format=yuv420p,fade=t=in:st=0:d=${fadeD.toFixed(2)}`,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        args.outputPath,
      ],
      { cwd: args.workDir, logPrefix: "[render]" },
    );
  } finally {
    try {
      if (fs.existsSync(pngPath)) fs.unlinkSync(pngPath);
    } catch {
      // Best-effort temp cleanup.
    }
  }
}

export async function concatWithEndCard(args: {
  body: string;
  endCard: string;
  output: string;
  workDir: string;
}): Promise<void> {
  let bodyDur = 0;
  try {
    bodyDur = (await probe(args.body)).durationSeconds || 0;
  } catch {
    bodyDur = 0;
  }

  // Smooth 0.4s broadcast cross-dissolve into the branded CTA end card when
  // the body is at least 1s long; falls back to concat on ultra-short clips.
  const useXfade = bodyDur >= 1.0;
  const xfadeDur = 0.4;
  const xfadeOffset = Math.max(0.1, bodyDur - xfadeDur);
  const filterGraph = useXfade
    ? `[0:v]fps=30,setsar=1,format=yuv420p,settb=AVTB[v0];[1:v]fps=30,setsar=1,format=yuv420p,settb=AVTB[v1];` +
      `[v0][v1]xfade=transition=fade:duration=${xfadeDur.toFixed(2)}:offset=${xfadeOffset.toFixed(3)}[v];` +
      `[0:a]aresample=44100,aformat=channel_layouts=stereo[a0];[1:a]aresample=44100,aformat=channel_layouts=stereo[a1];` +
      `[a0][a1]acrossfade=d=${xfadeDur.toFixed(2)}:c1=tri:c2=tri[a]`
    : "[0:v]fps=30,setsar=1,format=yuv420p[v0];[1:v]fps=30,setsar=1,format=yuv420p[v1];" +
      "[0:a]aresample=44100,aformat=channel_layouts=stereo[a0];[1:a]aresample=44100,aformat=channel_layouts=stereo[a1];" +
      "[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]";

  const ff = [
    "-y",
    "-i",
    args.body,
    "-i",
    args.endCard,
    "-filter_complex",
    filterGraph,
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "22",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    args.output,
  ];
  await runFfmpeg(ff, { cwd: args.workDir, logPrefix: "[render]" });
}

function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/:/g, "\\:");
}

export { runFfmpeg, ffmpegPath, renderBrandedEndCardPng };
export type { CaptionConfig };
