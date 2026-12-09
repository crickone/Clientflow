/**
 * Pure conversational AI video edit model & deterministic patch application.
 *
 * Intentionally environment-agnostic (no `server-only`, no DB/Node imports) so
 * both the server API route and unit tests (and editor client types) share the
 * exact same contract. The LLM returns structured intent (sentence IDs, preset
 * names, style patches, optional V2V suggestions); this module deterministically
 * maps everything onto word-aligned, in-bounds timeline geometry and validated
 * style/project fields.
 */

import type { Transcript, TranscriptWord } from "@/lib/ai/transcribe";
import { adSegmentsFromIds } from "./adCut";
import {
  CAPTION_STYLES,
  COLOR_GRADES_BY_ID,
  isCaptionStyleId,
  isColorGradeId,
  normalizeHexColor,
  normalizeVideoEditConfig,
  type EndCardConfig,
  type VideoEditConfig,
} from "./styleModel";
import {
  outputDuration,
  type MainSegment,
  type TimelineBrollInsert,
  type TimelineDoc,
} from "./timeline";

export interface AiVideoEditBrollInput {
  startSec: number;
  endSec: number;
  brollAssetId: number;
  brollStartSec?: number;
  reason?: string;
}

export interface AiVideoEditFieldsPatch {
  captionFont?: string | null;
  musicFilename?: string | null;
  musicVolume?: number | null;
  showIntroOutro?: boolean | null;
  introDurationSec?: number | null;
}

export interface AiVideoV2vSuggestion {
  assetId: number;
  prompt: string;
  reason: string;
}

export interface AiVideoEditPlan {
  /** 1-2 sentence plain-English explanation of what was changed. */
  summary: string;
  /** Optional bulleted list of concrete changes applied. */
  changes: string[];
  /** Optional new sentence play order (transcript segment IDs) for story cuts, hook-first reordering, or trimming to a target length. */
  sentenceOrder?: number[] | null;
  /** Optional cap in seconds when applying sentenceOrder (default full selected sentences). */
  maxSeconds?: number | null;
  /** Optional filler-word / dead-air cleanup flag (removes standalone filler words + trims long pauses). */
  removeFillers?: boolean;
  /** Optional replacement B-roll cutaways (in output seconds). */
  brollInserts?: AiVideoEditBrollInput[] | null;
  /** Partial style/post-production config overrides. */
  stylePatch?: Partial<VideoEditConfig> | null;
  /** Optional project-level field changes. */
  fieldsPatch?: AiVideoEditFieldsPatch | null;
  /**
   * When the user asks for pixel-level generative video editing (relighting,
   * removing an object, changing background, styling a clip), surface a ready
   * V2V suggestion rather than pretending FFmpeg can remove objects.
   */
  v2vSuggestion?: AiVideoV2vSuggestion | null;
}

export type AiVideoEditAction = AiVideoEditPlan;

export interface ValidBrollAssetInfo {
  id: number;
  durationSeconds: number;
  bestStartSec?: number;
}

export interface ProjectEditableFields {
  captionFont: string;
  musicFilename: string | null;
  musicVolume: number;
  showIntroOutro: boolean;
  introDurationSec: number;
}

export interface ApplyAiVideoEditPlanArgs {
  currentTimeline: TimelineDoc;
  currentEditConfig: VideoEditConfig;
  currentFields: ProjectEditableFields;
  transcript: Transcript;
  mainDurationSec: number;
  /** Main clip asset ID (used to validate v2vSuggestion.assetId). */
  mainAssetId?: number | null;
  validBrollAssets: ValidBrollAssetInfo[];
  validCaptionFonts: string[];
  validMusicFilenames: string[];
  plan: AiVideoEditPlan;
}

export interface ApplyAiVideoEditPlanResult {
  timeline: TimelineDoc;
  editConfig: VideoEditConfig;
  fieldsPatch: Partial<ProjectEditableFields>;
  appliedChanges: string[];
  v2vSuggestion: AiVideoV2vSuggestion | null;
}

const STANDALONE_FILLER_WORDS = new Set([
  "um",
  "uh",
  "uhm",
  "erm",
  "er",
  "ah",
  "hmm",
]);

const SILENCE_TRIM_THRESHOLD_SEC = 0.45;
const BREATH_HALF_PAD_SEC = 0.06; // 0.06s before + 0.06s after = 0.12s crisp breath
const EDGE_TRIM_PAD_SEC = 0.08;
const MIN_SEGMENT_SEC = 0.15;
const MIN_BROLL_INSERT_SEC = 0.5;
const EXISTING_BROLL_MIN_SEC = 0.4;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

/** Strip pictographic emoji characters and collapse whitespace. */
export function stripEmojis(raw: string): string {
  return raw
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\uFE0F/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeWordToken(word: string): string {
  return word.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
}

function clampBaseSegments(
  segments: MainSegment[],
  durationSeconds: number,
): MainSegment[] {
  const maxDur = Math.max(0.2, Number.isFinite(durationSeconds) ? durationSeconds : 0.2);
  const out: MainSegment[] = [];
  for (const seg of segments) {
    const start = round2(clamp(seg.sourceStart, 0, maxDur));
    const end = round2(clamp(seg.sourceEnd, 0, maxDur));
    if (end - start >= MIN_SEGMENT_SEC) {
      out.push({ sourceStart: start, sourceEnd: end });
    }
  }
  return out.length > 0 ? out : [{ sourceStart: 0, sourceEnd: round2(maxDur) }];
}

/**
 * Deterministically remove standalone filler words ("um", "uh", "uhm", "erm",
 * "er", "ah", "hmm") when clearly isolated from real speech, and tighten
 * silences >= 0.45s down to crisp ~0.12s breaths while preserving segment
 * ordering and word boundaries.
 */
export function stripFillerSegments(
  words: TranscriptWord[],
  baseSegments: MainSegment[],
  durationSeconds: number,
): MainSegment[] {
  if (baseSegments.length === 0) return [];
  const maxDur = Math.max(
    0.2,
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : Math.max(...baseSegments.map((s) => s.sourceEnd), 0.2),
  );

  const cleanWords = words
    .filter(
      (w) =>
        w &&
        typeof w.word === "string" &&
        w.word.trim().length > 0 &&
        Number.isFinite(w.start) &&
        Number.isFinite(w.end) &&
        w.end >= w.start,
    )
    .sort((a, b) => a.start - b.start);

  if (cleanWords.length === 0) {
    return clampBaseSegments(baseSegments, maxDur);
  }

  const out: MainSegment[] = [];

  for (const seg of baseSegments) {
    const segStart = clamp(seg.sourceStart, 0, maxDur);
    const segEnd = clamp(seg.sourceEnd, segStart, maxDur);
    if (segEnd - segStart < MIN_SEGMENT_SEC) continue;

    const segWords = cleanWords.filter((w) => {
      const mid = (w.start + w.end) / 2;
      return mid >= segStart && mid <= segEnd;
    });

    if (segWords.length === 0) {
      out.push({ sourceStart: round2(segStart), sourceEnd: round2(segEnd) });
      continue;
    }

    // Identify fillers that are clearly isolated so we never clip adjacent real words.
    const isFillerCandidate = segWords.map((w) =>
      STANDALONE_FILLER_WORDS.has(normalizeWordToken(w.word)),
    );

    const removeFlags = segWords.map((w, i) => {
      if (!isFillerCandidate[i]) return false;
      if (w.end - w.start < 0.05) return false;

      let prevReal: TranscriptWord | null = null;
      for (let j = i - 1; j >= 0; j--) {
        if (!isFillerCandidate[j]) {
          prevReal = segWords[j];
          break;
        }
      }
      let nextReal: TranscriptWord | null = null;
      for (let j = i + 1; j < segWords.length; j++) {
        if (!isFillerCandidate[j]) {
          nextReal = segWords[j];
          break;
        }
      }

      const safeFromPrev = !prevReal || prevReal.end <= w.start + 0.03;
      const safeFromNext = !nextReal || nextReal.start >= w.end - 0.03;
      return safeFromPrev && safeFromNext;
    });

    interface WordRun {
      words: TranscriptWord[];
      fillerBefore: TranscriptWord | null;
      fillerAfter: TranscriptWord | null;
      isFirstInSeg: boolean;
      isLastInSeg: boolean;
    }

    const runs: WordRun[] = [];
    let currentWords: TranscriptWord[] = [];
    let currentFillerBefore: TranscriptWord | null = null;
    let lastRemovedFiller: TranscriptWord | null = null;

    for (let i = 0; i < segWords.length; i++) {
      const w = segWords[i];
      if (removeFlags[i]) {
        if (currentWords.length > 0) {
          runs.push({
            words: currentWords,
            fillerBefore: currentFillerBefore,
            fillerAfter: w,
            isFirstInSeg: runs.length === 0,
            isLastInSeg: false,
          });
          currentWords = [];
          currentFillerBefore = null;
        }
        lastRemovedFiller = w;
        continue;
      }

      if (currentWords.length === 0) {
        currentWords = [w];
        currentFillerBefore = lastRemovedFiller;
        lastRemovedFiller = null;
      } else {
        const prevWord = currentWords[currentWords.length - 1];
        const gap = w.start - prevWord.end;
        if (gap >= SILENCE_TRIM_THRESHOLD_SEC) {
          runs.push({
            words: currentWords,
            fillerBefore: currentFillerBefore,
            fillerAfter: null,
            isFirstInSeg: runs.length === 0,
            isLastInSeg: false,
          });
          currentWords = [w];
          currentFillerBefore = null;
        } else {
          currentWords.push(w);
        }
      }
    }

    if (currentWords.length > 0) {
      runs.push({
        words: currentWords,
        fillerBefore: currentFillerBefore,
        fillerAfter: null,
        isFirstInSeg: runs.length === 0,
        isLastInSeg: true,
      });
    }

    if (runs.length > 0) {
      runs[runs.length - 1].isLastInSeg = true;
    }

    for (const run of runs) {
      const first = run.words[0];
      const last = run.words[run.words.length - 1];

      let start: number;
      if (run.fillerBefore) {
        start = Math.max(segStart, run.fillerBefore.end, first.start - BREATH_HALF_PAD_SEC);
      } else if (run.isFirstInSeg) {
        start =
          first.start - segStart >= SILENCE_TRIM_THRESHOLD_SEC
            ? Math.max(segStart, first.start - EDGE_TRIM_PAD_SEC)
            : segStart;
      } else {
        start = Math.max(segStart, first.start - BREATH_HALF_PAD_SEC);
      }

      let end: number;
      if (run.fillerAfter) {
        end = Math.min(segEnd, run.fillerAfter.start, last.end + BREATH_HALF_PAD_SEC);
      } else if (run.isLastInSeg) {
        end =
          segEnd - last.end >= SILENCE_TRIM_THRESHOLD_SEC
            ? Math.min(segEnd, last.end + EDGE_TRIM_PAD_SEC)
            : segEnd;
      } else {
        end = Math.min(segEnd, last.end + BREATH_HALF_PAD_SEC);
      }

      const rStart = round2(clamp(start, segStart, segEnd));
      const rEnd = round2(clamp(end, rStart, segEnd));
      if (rEnd - rStart >= MIN_SEGMENT_SEC) {
        out.push({ sourceStart: rStart, sourceEnd: rEnd });
      }
    }
  }

  return out.length > 0 ? out : clampBaseSegments(baseSegments, maxDur);
}

function segmentsEqual(a: MainSegment[], b: MainSegment[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      Math.abs(a[i].sourceStart - b[i].sourceStart) > 0.01 ||
      Math.abs(a[i].sourceEnd - b[i].sourceEnd) > 0.01
    ) {
      return false;
    }
  }
  return true;
}

function brollEqual(a: TimelineBrollInsert[], b: TimelineBrollInsert[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].brollAssetId !== b[i].brollAssetId ||
      Math.abs(a[i].startSec - b[i].startSec) > 0.01 ||
      Math.abs(a[i].endSec - b[i].endSec) > 0.01 ||
      Math.abs((a[i].brollStartSec ?? 0) - (b[i].brollStartSec ?? 0)) > 0.01
    ) {
      return false;
    }
  }
  return true;
}

function clampExistingBroll(
  inserts: TimelineBrollInsert[],
  totalOutputSec: number,
): TimelineBrollInsert[] {
  return inserts
    .map((b) => ({
      ...b,
      startSec: round2(clamp(b.startSec, 0, totalOutputSec)),
      endSec: round2(Math.min(b.endSec, totalOutputSec)),
    }))
    .filter(
      (b) =>
        b.startSec >= 0 &&
        b.startSec < totalOutputSec &&
        b.endSec - b.startSec >= EXISTING_BROLL_MIN_SEC,
    );
}

function sanitizeAndDedupeBrollInserts(
  rawInserts: AiVideoEditBrollInput[],
  validBrollAssets: ValidBrollAssetInfo[],
  totalOutputSec: number,
): TimelineBrollInsert[] {
  const byId = new Map(validBrollAssets.map((a) => [a.id, a]));
  const candidates: Array<TimelineBrollInsert & { assetDuration: number }> = [];

  for (const raw of rawInserts) {
    if (!raw || typeof raw !== "object") continue;
    const assetId = Number(raw.brollAssetId);
    const asset = byId.get(assetId);
    if (!asset) continue;

    const rawStart = Number(raw.startSec);
    const rawEnd = Number(raw.endSec);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;

    const assetDur = Math.max(
      MIN_BROLL_INSERT_SEC,
      Number.isFinite(asset.durationSeconds) && asset.durationSeconds > 0
        ? asset.durationSeconds
        : 4,
    );
    const startSec = clamp(rawStart, 0, totalOutputSec);
    const endSec = Math.min(totalOutputSec, rawEnd, startSec + assetDur);
    if (endSec - startSec < MIN_BROLL_INSERT_SEC) continue;

    const insertLen = endSec - startSec;
    const maxBrollStart = Math.max(0, assetDur - insertLen);
    const requestedBrollStart =
      typeof raw.brollStartSec === "number" && Number.isFinite(raw.brollStartSec)
        ? raw.brollStartSec
        : (asset.bestStartSec ?? 0);
    const brollStartSec = round2(clamp(requestedBrollStart, 0, maxBrollStart));
    const reason =
      typeof raw.reason === "string" ? stripEmojis(raw.reason).slice(0, 160) : "";

    candidates.push({
      startSec: round2(startSec),
      endSec: round2(endSec),
      brollAssetId: assetId,
      brollStartSec,
      ...(reason ? { reason } : {}),
      assetDuration: assetDur,
    });
  }

  candidates.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const usedAssetIds = new Set<number>();
  const final: TimelineBrollInsert[] = [];

  for (const cand of candidates) {
    if (usedAssetIds.has(cand.brollAssetId)) continue;
    const prev = final[final.length - 1];
    let startSec = cand.startSec;
    const endSec = cand.endSec;

    if (prev && startSec < prev.endSec) {
      // Shift start past previous cutaway if enough duration remains; else drop.
      startSec = round2(prev.endSec);
      if (endSec - startSec < MIN_BROLL_INSERT_SEC) continue;
    }

    const insertLen = endSec - startSec;
    const maxBrollStart = Math.max(0, cand.assetDuration - insertLen);
    const brollStartSec = round2(clamp(cand.brollStartSec ?? 0, 0, maxBrollStart));

    usedAssetIds.add(cand.brollAssetId);
    final.push({
      startSec,
      endSec,
      brollAssetId: cand.brollAssetId,
      brollStartSec,
      ...(cand.reason ? { reason: cand.reason } : {}),
    });
  }

  return final;
}

function mergeStylePatch(
  current: VideoEditConfig,
  patch: Partial<VideoEditConfig> | null | undefined,
): VideoEditConfig {
  if (!patch || typeof patch !== "object") {
    return normalizeVideoEditConfig(current);
  }

  const raw = patch as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...current };

  if (raw.colorGrade !== undefined && isColorGradeId(raw.colorGrade)) {
    merged.colorGrade = raw.colorGrade;
  }
  if (raw.captionStyle !== undefined && isCaptionStyleId(raw.captionStyle)) {
    merged.captionStyle = raw.captionStyle;
  }
  if (raw.captionAccentHex !== undefined) {
    if (raw.captionAccentHex === null || raw.captionAccentHex === "") {
      merged.captionAccentHex = null;
    } else {
      const hex = normalizeHexColor(raw.captionAccentHex);
      if (hex) merged.captionAccentHex = hex;
    }
  }
  if (typeof raw.voiceEnhance === "boolean") {
    merged.voiceEnhance = raw.voiceEnhance;
  }
  if (typeof raw.musicAutoDuck === "boolean") {
    merged.musicAutoDuck = raw.musicAutoDuck;
  }
  if (typeof raw.punchInZoom === "boolean") {
    merged.punchInZoom = raw.punchInZoom;
  }
  if (typeof raw.progressBar === "boolean") {
    merged.progressBar = raw.progressBar;
  }
  if (raw.brollTransition === "cut" || raw.brollTransition === "dissolve") {
    merged.brollTransition = raw.brollTransition;
  }
  if (raw.hookTitle !== undefined) {
    if (raw.hookTitle === null) {
      merged.hookTitle = null;
    } else if (typeof raw.hookTitle === "string") {
      const clean = stripEmojis(raw.hookTitle);
      merged.hookTitle = clean || null;
    }
  }
  if (raw.hookDurationSec !== undefined) {
    const n = Number(raw.hookDurationSec);
    if (Number.isFinite(n)) merged.hookDurationSec = n;
  }
  if (raw.lowerThird !== undefined) {
    if (raw.lowerThird === null) {
      merged.lowerThird = null;
    } else if (typeof raw.lowerThird === "object") {
      const lt = raw.lowerThird as Record<string, unknown>;
      const title = typeof lt.title === "string" ? stripEmojis(lt.title) : "";
      const subtitle = typeof lt.subtitle === "string" ? stripEmojis(lt.subtitle) : undefined;
      if (title) {
        merged.lowerThird = {
          title,
          ...(subtitle ? { subtitle } : {}),
          startSec: lt.startSec ?? current.lowerThird?.startSec ?? 1.5,
          durationSec: lt.durationSec ?? current.lowerThird?.durationSec ?? 4,
        };
      }
    }
  }
  if (raw.endCard !== undefined) {
    if (raw.endCard === null) {
      merged.endCard = null;
    } else if (typeof raw.endCard === "object") {
      const ec = raw.endCard as Record<string, unknown>;
      const base: EndCardConfig = current.endCard ?? {
        enabled: true,
        headline: "",
        cta: "",
        contact: "",
        durationSec: 3,
      };
      merged.endCard = {
        enabled: typeof ec.enabled === "boolean" ? ec.enabled : base.enabled,
        headline:
          typeof ec.headline === "string" ? stripEmojis(ec.headline) : base.headline,
        cta: typeof ec.cta === "string" ? stripEmojis(ec.cta) : base.cta,
        contact:
          typeof ec.contact === "string" ? stripEmojis(ec.contact) : base.contact,
        durationSec:
          ec.durationSec !== undefined && Number.isFinite(Number(ec.durationSec))
            ? Number(ec.durationSec)
            : base.durationSec,
      };
    }
  }
  if (raw.cropOffsetX !== undefined) {
    const n = Number(raw.cropOffsetX);
    if (Number.isFinite(n)) merged.cropOffsetX = n;
  }
  if (typeof raw.autoStoryCut === "boolean") {
    merged.autoStoryCut = raw.autoStoryCut;
  }

  return normalizeVideoEditConfig(merged);
}

function diffStyleChanges(prev: VideoEditConfig, next: VideoEditConfig): string[] {
  const out: string[] = [];
  if (prev.colorGrade !== next.colorGrade) {
    const label = COLOR_GRADES_BY_ID[next.colorGrade]?.label ?? next.colorGrade;
    out.push(next.colorGrade === "none" ? "Cleared colour grade" : `Colour grade: ${label}`);
  }
  if (prev.captionStyle !== next.captionStyle) {
    const label =
      CAPTION_STYLES.find((s) => s.id === next.captionStyle)?.label ?? next.captionStyle;
    out.push(`Captions: ${label}`);
  }
  if (prev.captionAccentHex !== next.captionAccentHex) {
    out.push(
      next.captionAccentHex
        ? `Accent colour: ${next.captionAccentHex}`
        : "Reset accent colour to brand default",
    );
  }
  if (prev.voiceEnhance !== next.voiceEnhance) {
    out.push(next.voiceEnhance ? "Enabled voice enhance" : "Disabled voice enhance");
  }
  if (prev.musicAutoDuck !== next.musicAutoDuck) {
    out.push(next.musicAutoDuck ? "Enabled music auto-duck" : "Disabled music auto-duck");
  }
  if (prev.punchInZoom !== next.punchInZoom) {
    out.push(next.punchInZoom ? "Enabled punch-in zoom" : "Disabled punch-in zoom");
  }
  if (Boolean(prev.progressBar) !== Boolean(next.progressBar)) {
    out.push(next.progressBar ? "Added top progress bar" : "Removed top progress bar");
  }
  if (prev.brollTransition !== next.brollTransition) {
    out.push(
      next.brollTransition === "dissolve"
        ? "B-roll transition: smooth dissolve"
        : "B-roll transition: hard cut",
    );
  }
  if (prev.hookTitle !== next.hookTitle) {
    out.push(next.hookTitle ? `Hook title: "${next.hookTitle}"` : "Removed hook title banner");
  } else if (next.hookTitle && prev.hookDurationSec !== next.hookDurationSec) {
    out.push(`Hook banner duration: ${next.hookDurationSec}s`);
  }
  if (JSON.stringify(prev.lowerThird) !== JSON.stringify(next.lowerThird)) {
    out.push(
      next.lowerThird
        ? `Lower third: "${next.lowerThird.title}"`
        : "Removed lower-third banner",
    );
  }
  if (JSON.stringify(prev.endCard) !== JSON.stringify(next.endCard)) {
    if (!next.endCard || !next.endCard.enabled) {
      out.push("Disabled end card");
    } else {
      out.push(
        next.endCard.headline
          ? `End card: "${next.endCard.headline}"`
          : "Enabled branded end card",
      );
    }
  }
  if (Math.abs(prev.cropOffsetX - next.cropOffsetX) > 0.001) {
    out.push(
      next.cropOffsetX === 0
        ? "Centered horizontal framing"
        : `Horizontal framing: ${next.cropOffsetX > 0 ? "+" : ""}${Math.round(next.cropOffsetX * 100)}%`,
    );
  }
  if (Boolean(prev.autoStoryCut) !== Boolean(next.autoStoryCut)) {
    out.push(next.autoStoryCut ? "Enabled AI Story Cut" : "Disabled AI Story Cut");
  }
  return out;
}

/**
 * Deterministically apply an AI Director edit plan onto the current project
 * state. Never invents out-of-bounds timestamps, unknown asset IDs, invalid
 * preset IDs, unknown fonts/tracks, or mid-word cuts.
 */
export function applyAiVideoEditPlan(
  args: ApplyAiVideoEditPlanArgs,
): ApplyAiVideoEditPlanResult {
  const {
    currentTimeline,
    currentEditConfig,
    currentFields,
    transcript,
    mainDurationSec,
    mainAssetId,
    validBrollAssets,
    validCaptionFonts,
    validMusicFilenames,
    plan,
  } = args;

  const appliedChanges: string[] = [];
  const safeDuration = Math.max(
    0.5,
    Number.isFinite(mainDurationSec) && mainDurationSec > 0
      ? mainDurationSec
      : transcript.durationSeconds || outputDuration(currentTimeline.mainSegments) || 1,
  );

  // 1. Main segments (sentenceOrder + removeFillers)
  let mainSegments: MainSegment[] =
    currentTimeline.mainSegments.length > 0
      ? currentTimeline.mainSegments.map((s) => ({ ...s }))
      : [{ sourceStart: 0, sourceEnd: round2(safeDuration) }];
  let mainSegmentsChanged = false;

  if (Array.isArray(plan.sentenceOrder) && plan.sentenceOrder.length > 0) {
    const ids = plan.sentenceOrder
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n));
    const maxSec =
      typeof plan.maxSeconds === "number" &&
      Number.isFinite(plan.maxSeconds) &&
      plan.maxSeconds >= 1
        ? Math.min(plan.maxSeconds, safeDuration)
        : safeDuration;
    const rebuilt = adSegmentsFromIds(
      ids,
      transcript.segments,
      transcript.words,
      safeDuration,
      maxSec,
    );
    if (rebuilt.length > 0) {
      if (!segmentsEqual(mainSegments, rebuilt)) {
        mainSegments = rebuilt;
        mainSegmentsChanged = true;
        appliedChanges.push(
          `Updated story cut (${rebuilt.length} segment${rebuilt.length === 1 ? "" : "s"}, ${outputDuration(rebuilt).toFixed(1)}s)`,
        );
      }
    }
  }

  if (plan.removeFillers === true) {
    const beforeDur = outputDuration(mainSegments);
    const cleaned = stripFillerSegments(transcript.words, mainSegments, safeDuration);
    if (!segmentsEqual(mainSegments, cleaned)) {
      const afterDur = outputDuration(cleaned);
      const saved = Math.max(0, beforeDur - afterDur);
      mainSegments = cleaned;
      mainSegmentsChanged = true;
      appliedChanges.push(
        saved >= 0.1
          ? `Removed filler words and tightened pauses (-${saved.toFixed(1)}s)`
          : "Cleaned filler words and pauses",
      );
    }
  }

  // 2. B-roll inserts
  const totalOut = outputDuration(mainSegments);
  let brollInserts: TimelineBrollInsert[];

  if (Array.isArray(plan.brollInserts)) {
    brollInserts = sanitizeAndDedupeBrollInserts(
      plan.brollInserts,
      validBrollAssets,
      totalOut,
    );
    if (!brollEqual(currentTimeline.brollInserts, brollInserts)) {
      appliedChanges.push(
        brollInserts.length === 0
          ? "Cleared B-roll cutaways"
          : `Updated B-roll cutaways (${brollInserts.length} clip${brollInserts.length === 1 ? "" : "s"})`,
      );
    }
  } else if (mainSegmentsChanged) {
    brollInserts = clampExistingBroll(currentTimeline.brollInserts, totalOut);
  } else {
    brollInserts = currentTimeline.brollInserts.map((b) => ({ ...b }));
  }

  const timeline: TimelineDoc = { mainSegments, brollInserts };

  // 3. Style patch
  const normalizedCurrentConfig = normalizeVideoEditConfig(currentEditConfig);
  const editConfig = mergeStylePatch(normalizedCurrentConfig, plan.stylePatch);
  appliedChanges.push(...diffStyleChanges(normalizedCurrentConfig, editConfig));

  // 4. Project-level fields patch
  const fieldsPatch: Partial<ProjectEditableFields> = {};
  const validFonts = new Set(validCaptionFonts);
  const validMusic = new Set(validMusicFilenames);

  if (plan.fieldsPatch && typeof plan.fieldsPatch === "object") {
    const fp = plan.fieldsPatch;

    if (
      typeof fp.captionFont === "string" &&
      validFonts.has(fp.captionFont) &&
      fp.captionFont !== currentFields.captionFont
    ) {
      fieldsPatch.captionFont = fp.captionFont;
      appliedChanges.push(`Caption font: ${fp.captionFont}`);
    }

    if (fp.musicFilename !== undefined) {
      if (fp.musicFilename === null || fp.musicFilename === "") {
        if (currentFields.musicFilename !== null) {
          fieldsPatch.musicFilename = null;
          appliedChanges.push("Removed background music");
        }
      } else if (
        typeof fp.musicFilename === "string" &&
        validMusic.has(fp.musicFilename) &&
        fp.musicFilename !== currentFields.musicFilename
      ) {
        fieldsPatch.musicFilename = fp.musicFilename;
        appliedChanges.push(`Music track: ${fp.musicFilename.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ")}`);
      }
    }

    if (typeof fp.musicVolume === "number" && Number.isFinite(fp.musicVolume)) {
      const clampedVol = round2(clamp(fp.musicVolume, 0, 1));
      if (Math.abs(clampedVol - currentFields.musicVolume) > 0.001) {
        fieldsPatch.musicVolume = clampedVol;
        appliedChanges.push(`Music volume: ${Math.round(clampedVol * 100)}%`);
      }
    }

    if (
      typeof fp.showIntroOutro === "boolean" &&
      fp.showIntroOutro !== currentFields.showIntroOutro
    ) {
      fieldsPatch.showIntroOutro = fp.showIntroOutro;
      appliedChanges.push(
        fp.showIntroOutro ? "Enabled logo intro/outro cards" : "Disabled logo intro/outro cards",
      );
    }

    if (
      typeof fp.introDurationSec === "number" &&
      Number.isFinite(fp.introDurationSec)
    ) {
      const clampedIntro = round2(clamp(fp.introDurationSec, 0.5, 10));
      if (Math.abs(clampedIntro - currentFields.introDurationSec) > 0.001) {
        fieldsPatch.introDurationSec = clampedIntro;
        appliedChanges.push(`Intro card duration: ${clampedIntro}s`);
      }
    }
  }

  // 5. V2V pixel-transform suggestion validation
  const validAssetIds = new Set<number>(validBrollAssets.map((a) => a.id));
  if (typeof mainAssetId === "number" && Number.isInteger(mainAssetId)) {
    validAssetIds.add(mainAssetId);
  }

  let v2vSuggestion: AiVideoV2vSuggestion | null = null;
  if (plan.v2vSuggestion && typeof plan.v2vSuggestion === "object") {
    const rawId = Number(plan.v2vSuggestion.assetId);
    const prompt = stripEmojis(String(plan.v2vSuggestion.prompt ?? "")).slice(0, 400);
    const reason = stripEmojis(String(plan.v2vSuggestion.reason ?? "")).slice(0, 240);
    if (Number.isInteger(rawId) && validAssetIds.has(rawId) && prompt.length >= 4) {
      v2vSuggestion = { assetId: rawId, prompt, reason };
    }
  }

  return {
    timeline,
    editConfig,
    fieldsPatch,
    appliedChanges,
    v2vSuggestion,
  };
}

/**
 * Parse and validate raw LLM text into a clean `AiVideoEditPlan`.
 * Handles optional markdown code fences or surrounding prose without throwing.
 */
export function parseAiVideoEditPlanJson(
  rawText: string,
): { ok: true; plan: AiVideoEditPlan } | { ok: false; error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: "The AI director returned an empty response. Please try again.",
    };
  }

  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(stripped.slice(start, end + 1));
      } catch {
        return {
          ok: false,
          error: "Could not read the AI edit plan. Please rephrase your request and try again.",
        };
      }
    } else {
      return {
        ok: false,
        error: "Could not read the AI edit plan. Please rephrase your request and try again.",
      };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "The AI edit plan had an unexpected format. Please try again.",
    };
  }

  const obj = parsed as Record<string, unknown>;
  const summary =
    typeof obj.summary === "string" && stripEmojis(obj.summary)
      ? stripEmojis(obj.summary).slice(0, 320)
      : "Applied your requested video edits.";

  const changes = Array.isArray(obj.changes)
    ? obj.changes
        .map((c) => (typeof c === "string" ? stripEmojis(c).slice(0, 140) : ""))
        .filter(Boolean)
        .slice(0, 10)
    : [];

  const sentenceOrder = Array.isArray(obj.sentenceOrder)
    ? obj.sentenceOrder.map((n) => Number(n)).filter((n) => Number.isInteger(n))
    : null;

  const maxSeconds =
    typeof obj.maxSeconds === "number" && Number.isFinite(obj.maxSeconds) && obj.maxSeconds > 0
      ? obj.maxSeconds
      : null;

  const removeFillers = obj.removeFillers === true;

  let brollInserts: AiVideoEditBrollInput[] | null = null;
  if (Array.isArray(obj.brollInserts)) {
    brollInserts = obj.brollInserts
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        startSec: Number(item.startSec),
        endSec: Number(item.endSec),
        brollAssetId: Number(item.brollAssetId),
        ...(typeof item.brollStartSec === "number" && Number.isFinite(item.brollStartSec)
          ? { brollStartSec: item.brollStartSec }
          : {}),
        ...(typeof item.reason === "string" ? { reason: stripEmojis(item.reason) } : {}),
      }));
  }

  const stylePatch =
    obj.stylePatch && typeof obj.stylePatch === "object" && !Array.isArray(obj.stylePatch)
      ? (obj.stylePatch as Partial<VideoEditConfig>)
      : null;

  const fieldsPatch =
    obj.fieldsPatch && typeof obj.fieldsPatch === "object" && !Array.isArray(obj.fieldsPatch)
      ? (obj.fieldsPatch as AiVideoEditFieldsPatch)
      : null;

  let v2vSuggestion: AiVideoV2vSuggestion | null = null;
  if (
    obj.v2vSuggestion &&
    typeof obj.v2vSuggestion === "object" &&
    !Array.isArray(obj.v2vSuggestion)
  ) {
    const v = obj.v2vSuggestion as Record<string, unknown>;
    const assetId = Number(v.assetId);
    const prompt = typeof v.prompt === "string" ? stripEmojis(v.prompt) : "";
    const reason = typeof v.reason === "string" ? stripEmojis(v.reason) : "";
    if (Number.isInteger(assetId) && prompt) {
      v2vSuggestion = { assetId, prompt, reason };
    }
  }

  return {
    ok: true,
    plan: {
      summary,
      changes,
      sentenceOrder: sentenceOrder && sentenceOrder.length > 0 ? sentenceOrder : null,
      maxSeconds,
      removeFillers,
      brollInserts,
      stylePatch,
      fieldsPatch,
      v2vSuggestion,
    },
  };
}
