/**
 * Pure director-plan parser, library media matcher (video-first with animated
 * photo fallback), music track picker, and voiceover-to-scene timeline aligner.
 *
 * Zero runtime/server imports so every decision here can be unit-tested fast
 * in Node without FFmpeg or AI calls.
 */

import {
  isCaptionStyleId,
  isColorGradeId,
  type CaptionStyleId,
  type ColorGradeId,
} from "@/lib/video/styleModel";
import { stripAiDashes } from "@/lib/design/archetypes";
import type { TranscriptWord } from "@/lib/ai/transcribe";
import type { VideoReelStyle } from "@/lib/ai/video/videoIdeas.model";
import type { ReelSceneVisualMode } from "@/lib/video/reelStyles";

export interface LibraryMediaItem {
  kind: "video" | "photo";
  assetId: number;
  filename: string;
  label: string;
  category: string | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  rotation?: number;
  /** Vision-indexed description of what is actually shown in the clip/photo. */
  aiDescription?: string | null;
  /** Vision-indexed lowercase subject tags. */
  aiTags?: string[];
  /** Normalised focal point (0..1) for smart vertical cropping & Ken Burns. */
  focalX?: number | null;
  focalY?: number | null;
  /** Usability rating (1..5) from vision indexer. */
  aiQuality?: number | null;
}

export interface ReelScenePlan {
  /** Spoken line (voiceover mode) OR punchy on-screen beat (text_music mode). */
  text: string;
  /** Concrete visual description of what footage should appear on screen. */
  visualQuery: string;
  /** Optional exact/approximate Media Library folder name suggested by Claude. */
  categoryHint: string | null;
  /** Target scene duration in seconds (2.0–7.0s). */
  durationSec: number;
  /** Optional exact Media Library `#assetId` selected by Claude from the vision catalog. */
  assetId?: number | null;
  /** Optional visual presentation mode ("footage" default, or full-screen graphic beat card). */
  visualMode?: ReelSceneVisualMode;
  /** Optional short kicker label above the scene beat headline. */
  kicker?: string | null;
  /** Optional bold short stat for `stat_card` (e.g. "8 MAX", "12 MIN", "60 SEC"). */
  stat?: string | null;
  /** Optional label under `stat` (e.g. "People per coached group"). */
  statLabel?: string | null;
  /** Verbatim real 5-star Google review quote for `review_card`. */
  reviewQuote?: string | null;
  /** Reviewer name for `review_card`. */
  reviewAuthor?: string | null;
  /** Schedule rows for `hours_card`. */
  hoursRows?: Array<{ day: string; hours: string }>;
  /** Optional crop override (0..1). */
  focalX?: number | null;
  focalY?: number | null;
}

export interface ReelDirectorPlan {
  hookTitle: string;
  ctaHeadline: string;
  ctaSubline: string;
  caption: string;
  musicMood: "calm" | "uplifting" | "energetic" | "editorial";
  colorGrade: ColorGradeId;
  captionStyle: CaptionStyleId;
  scenes: ReelScenePlan[];
}

export type PhotoMotionKind = "zoom_in" | "zoom_out" | "pan_left" | "pan_right";

export interface MatchedSceneMedia {
  sceneIndex: number;
  text: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  media: LibraryMediaItem;
  /** Starting trim timestamp inside the source video (0 for photos). */
  trimStartSec: number;
  /** Subtle Ken Burns motion when `media.kind === "photo"`. */
  photoMotion: PhotoMotionKind | null;
  reason: string;
  /** Optional visual mode & graphic beat metadata carried from the director plan. */
  visualMode?: ReelSceneVisualMode;
  kicker?: string | null;
  stat?: string | null;
  statLabel?: string | null;
  reviewQuote?: string | null;
  reviewAuthor?: string | null;
  hoursRows?: Array<{ day: string; hours: string }>;
  focalX?: number | null;
  focalY?: number | null;
}

const PHOTO_MOTIONS: readonly PhotoMotionKind[] = [
  "zoom_in",
  "pan_right",
  "zoom_out",
  "pan_left",
];

const SYNONYMS: Record<string, string[]> = {
  hbot: ["hyperbaric", "oxygen", "chamber", "pressurised", "pressure"],
  infrared: ["sauna", "heat", "warmth", "bed", "red light"],
  pemf: ["magnetic", "pulse", "mat", "hifem", "pelvic", "chair"],
  lymphatic: ["boots", "compression", "drainage", "legs", "recovery"],
  massage: ["physio", "therapy", "table", "muscle", "manual", "back", "shoulder"],
  reflexology: ["feet", "foot", "relax", "calm"],
  strength: ["gym", "weights", "barbell", "squat", "deadlift", "lift", "dumbbells", "kettlebell", "coach"],
  cardio: ["conditioning", "erg", "bike", "row", "ski", "run", "circuit", "sweat"],
  clinic: ["studio", "reception", "space", "welcome", "room", "arrival"],
  gaa: ["pitch", "hurling", "football", "training", "squad", "match"],
};

const STOP = new Set(
  "the and for with from this that into over your our clip video photo shot scene showing show quick cut of in on to at a an is are be".split(
    " ",
  ),
);

function tokenise(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP.has(w));
}

function expandTokens(tokens: string[]): Set<string> {
  const out = new Set(tokens);
  for (const t of tokens) {
    for (const [root, alts] of Object.entries(SYNONYMS)) {
      if (t === root || alts.some((a) => a.includes(t) || t.includes(a))) {
        out.add(root);
        for (const a of alts) {
          for (const part of tokenise(a)) out.add(part);
        }
      }
    }
  }
  return out;
}

function defaultGradeForVenue(venueType?: string | null): ColorGradeId {
  if (venueType === "gym" || venueType === "gaa_club") return "high_contrast_gym";
  return "clean_clinical";
}

function defaultCaptionForStyle(_style: VideoReelStyle): CaptionStyleId {
  return "brand";
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function cleanLine(v: unknown, maxLen: number): string {
  if (typeof v !== "string") return "";
  return stripAiDashes(
    v
      .replace(/[*_`#]+/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  ).slice(0, maxLen);
}

const VALID_VISUAL_MODES = new Set<string>([
  "footage",
  "stat_card",
  "statement_card",
  "review_card",
  "hours_card",
]);

function clampFocalOpt(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  return Number(Math.max(0.05, Math.min(0.95, v)).toFixed(2));
}

/**
 * Parse and sanitise Claude's reel director JSON into a guaranteed-valid plan
 * with bounded scenes and clean durations.
 */
export function parseReelDirectorPlan(
  rawText: string,
  opts: {
    topic: string;
    style: VideoReelStyle;
    targetSeconds: number;
    venueType?: string | null;
    businessName?: string;
  },
): ReelDirectorPlan | null {
  const obj = extractJsonObject(rawText);
  if (!obj) return null;

  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
  const scenes: ReelScenePlan[] = [];
  for (const entry of rawScenes) {
    if (!entry || typeof entry !== "object") continue;
    const s = entry as Record<string, unknown>;
    const text = cleanLine(s.text ?? s.line ?? s.voiceover ?? s.overlayText, 240);
    if (!text) continue;
    const visualQuery =
      cleanLine(s.visualQuery ?? s.visual ?? s.shot, 180) || text;
    const categoryHint = cleanLine(s.categoryHint ?? s.folder ?? s.category, 80) || null;
    const rawDur = Number(s.durationSec ?? s.duration ?? 3.5);
    const durationSec = Number.isFinite(rawDur)
      ? Math.max(2.0, Math.min(7.0, Number(rawDur.toFixed(2))))
      : opts.style === "voiceover"
        ? 4.0
        : 3.2;
    const rawAssetId = s.assetId ?? s.mediaAssetId;
    const assetId =
      typeof rawAssetId === "number" && Number.isInteger(rawAssetId) && rawAssetId > 0
        ? rawAssetId
        : typeof rawAssetId === "string" && /^\d+$/.test(rawAssetId.trim())
          ? Number(rawAssetId.trim())
          : undefined;
    const rawMode = typeof s.visualMode === "string" ? s.visualMode.trim() : "";
    const visualMode: ReelSceneVisualMode | undefined = VALID_VISUAL_MODES.has(rawMode)
      ? (rawMode as ReelSceneVisualMode)
      : undefined;
    const kicker = cleanLine(s.kicker, 48) || undefined;
    const stat = cleanLine(s.stat, 18) || undefined;
    const statLabel = cleanLine(s.statLabel, 48) || undefined;
    const reviewQuote = cleanLine(s.reviewQuote, 260) || undefined;
    const reviewAuthor = cleanLine(s.reviewAuthor, 60) || undefined;
    const hoursRows = Array.isArray(s.hoursRows)
      ? s.hoursRows
          .slice(0, 6)
          .map((r) => {
            if (!r || typeof r !== "object") return null;
            const o = r as Record<string, unknown>;
            const day = cleanLine(o.day ?? o.title, 44);
            const hours = cleanLine(o.hours ?? o.meta, 44);
            return day && hours ? { day, hours } : null;
          })
          .filter((x): x is { day: string; hours: string } => x !== null)
      : undefined;
    const focalX = clampFocalOpt(s.focalX);
    const focalY = clampFocalOpt(s.focalY);

    scenes.push({
      text,
      visualQuery,
      categoryHint,
      durationSec,
      ...(assetId != null ? { assetId } : {}),
      ...(visualMode ? { visualMode } : {}),
      ...(kicker ? { kicker } : {}),
      ...(stat ? { stat } : {}),
      ...(statLabel ? { statLabel } : {}),
      ...(reviewQuote ? { reviewQuote } : {}),
      ...(reviewAuthor ? { reviewAuthor } : {}),
      ...(hoursRows && hoursRows.length > 0 ? { hoursRows } : {}),
      ...(focalX !== undefined ? { focalX } : {}),
      ...(focalY !== undefined ? { focalY } : {}),
    });
    if (scenes.length >= 10) break;
  }

  if (scenes.length < 2) return null;

  // Normalize total duration gently toward targetSeconds for text_music mode.
  if (opts.style === "text_music") {
    const sum = scenes.reduce((acc, s) => acc + s.durationSec, 0);
    const target = Math.max(12, Math.min(58, opts.targetSeconds));
    if (sum > 0 && (sum < target * 0.72 || sum > target * 1.28)) {
      const ratio = target / sum;
      for (const s of scenes) {
        s.durationSec = Math.max(
          2.0,
          Math.min(6.0, Number((s.durationSec * ratio).toFixed(2))),
        );
      }
    }
  }

  const moodRaw = cleanLine(obj.musicMood, 30).toLowerCase();
  const musicMood: ReelDirectorPlan["musicMood"] =
    moodRaw === "calm" ||
    moodRaw === "uplifting" ||
    moodRaw === "energetic" ||
    moodRaw === "editorial"
      ? moodRaw
      : opts.venueType === "gym" || opts.venueType === "gaa_club"
        ? "energetic"
        : "calm";

  const colorGrade = isColorGradeId(obj.colorGrade)
    ? obj.colorGrade
    : defaultGradeForVenue(opts.venueType);

  const captionStyle =
    isCaptionStyleId(obj.captionStyle) && obj.captionStyle !== "none"
      ? obj.captionStyle
      : defaultCaptionForStyle(opts.style);

  const hookTitle =
    cleanLine(obj.hookTitle, 52) ||
    cleanLine(opts.topic.split(/\r?\n/)[0], 48) ||
    "Watch this";
  const ctaHeadline =
    cleanLine(obj.ctaHeadline, 56) ||
    (opts.businessName ? `Book with ${opts.businessName}` : "Book your session");
  const ctaSubline = cleanLine(obj.ctaSubline, 48) || "Link in bio";
  const caption =
    cleanLine(obj.caption, 1200) ||
    `${hookTitle}\n\n${scenes.map((s) => s.text).join(" ")}`;

  return {
    hookTitle,
    ctaHeadline,
    ctaSubline,
    caption,
    musicMood,
    colorGrade,
    captionStyle,
    scenes,
  };
}

/**
 * Align scene timings to actual voiceover audio so every scene cut lands right
 * on its spoken sentence boundary! Uses exact word counts per scene mapped onto
 * the real ElevenLabs/Whisper `TranscriptWord[]`, falling back cleanly to
 * proportional scaling if word counts diverge slightly.
 */
export function alignScenesToVoiceover(
  scenes: readonly ReelScenePlan[],
  words: readonly TranscriptWord[],
  audioDurationSec: number,
): Array<{ sceneIndex: number; text: string; startSec: number; endSec: number; durationSec: number }> {
  const totalDur = Math.max(2, audioDurationSec);
  if (scenes.length === 0) return [];

  const sceneWordCounts = scenes.map((s) =>
    Math.max(1, s.text.trim().split(/\s+/).filter(Boolean).length),
  );
  const totalPlannedWords = sceneWordCounts.reduce((a, b) => a + b, 0);

  const out: Array<{
    sceneIndex: number;
    text: string;
    startSec: number;
    endSec: number;
    durationSec: number;
  }> = [];

  if (words.length >= scenes.length * 2 && totalPlannedWords > 0) {
    let cursorWord = 0;
    let prevEnd = 0;
    for (let i = 0; i < scenes.length; i++) {
      const isLast = i === scenes.length - 1;
      const share = sceneWordCounts[i] / totalPlannedWords;
      const targetWords = isLast
        ? words.length - cursorWord
        : Math.max(1, Math.round(share * words.length));
      const endWordIdx = Math.min(
        words.length - 1,
        Math.max(cursorWord, cursorWord + targetWords - 1),
      );
      const startSec = i === 0 ? 0 : prevEnd;
      const endSec = isLast
        ? totalDur
        : Math.max(
            startSec + 1.4,
            Math.min(
              totalDur - (scenes.length - 1 - i) * 1.2,
              words[endWordIdx].end + 0.08,
            ),
          );
      out.push({
        sceneIndex: i,
        text: scenes[i].text,
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        durationSec: Number(Math.max(0.8, endSec - startSec).toFixed(3)),
      });
      prevEnd = endSec;
      cursorWord = Math.min(words.length - 1, endWordIdx + 1);
    }
    return out;
  }

  // Fallback: proportional to planned word count.
  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const isLast = i === scenes.length - 1;
    const dur = isLast
      ? Math.max(1.0, totalDur - cursor)
      : Math.max(1.4, (sceneWordCounts[i] / totalPlannedWords) * totalDur);
    const startSec = cursor;
    const endSec = isLast ? totalDur : Math.min(totalDur, cursor + dur);
    out.push({
      sceneIndex: i,
      text: scenes[i].text,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      durationSec: Number(Math.max(0.8, endSec - startSec).toFixed(3)),
    });
    cursor = endSec;
  }
  return out;
}

/**
 * Match real Content Library videos (preferred) and photos (smooth Ken Burns
 * fallback) to every scene in the director plan.
 *
 * Scoring favours:
 * 1. Real video clips over static photos (+30) when available.
 * 2. Folder/category match with `scene.categoryHint` (+35 exact / +22 partial).
 * 3. Keyword & synonym match against `visualQuery` + `text` (+6 per token).
 * 4. Matching aspect orientation (portrait clips for 9:16 Reels, +8).
 * 5. Freshness: unused clips beat already-used clips (+45) so consecutive
 *    scenes never show the exact same footage back to back.
 */
export function matchMediaToScenes(
  timedScenes: ReadonlyArray<{
    sceneIndex: number;
    text: string;
    visualQuery: string;
    categoryHint: string | null;
    startSec: number;
    endSec: number;
    durationSec: number;
    assetId?: number | null;
    visualMode?: ReelSceneVisualMode;
    kicker?: string | null;
    stat?: string | null;
    statLabel?: string | null;
    reviewQuote?: string | null;
    reviewAuthor?: string | null;
    hoursRows?: Array<{ day: string; hours: string }>;
    focalX?: number | null;
    focalY?: number | null;
  }>,
  mediaLibrary: readonly LibraryMediaItem[],
  opts: {
    aspectRatio: "9:16" | "1:1";
    /** Optional explicit folder preference (e.g. from Adonis chat tool). */
    preferredFolder?: string | null;
  },
): MatchedSceneMedia[] {
  if (mediaLibrary.length === 0 || timedScenes.length === 0) return [];

  const byId = new Map(mediaLibrary.map((m) => [m.assetId, m]));
  const usageCount = new Map<number, number>();
  const lastOffsetUsed = new Map<number, number>();
  let prevAssetId: number | null = null;
  let photoMotionIdx = 0;

  const prefFolderNorm = opts.preferredFolder?.trim().toLowerCase() || null;

  return timedScenes.map((scene) => {
    // 0. If Claude selected a specific vision-indexed assetId from the catalog
    //    and it isn't repeating the immediately preceding scene, honour it directly!
    const explicitPick =
      scene.assetId != null ? byId.get(scene.assetId) ?? null : null;
    let bestItem: LibraryMediaItem = mediaLibrary[0];

    if (explicitPick && (prevAssetId !== explicitPick.assetId || mediaLibrary.length <= 1)) {
      bestItem = explicitPick;
    } else {
      const queryTokens = expandTokens(
        tokenise(`${scene.categoryHint ?? ""} ${scene.visualQuery} ${scene.text}`),
      );
      const hintNorm = scene.categoryHint?.trim().toLowerCase() || "";
      let bestScore = -Infinity;

      for (const item of mediaLibrary) {
        let score = 0;
        const catNorm = (item.category ?? "").trim().toLowerCase();
        const labelNorm = item.label.toLowerCase();
        const descNorm = (item.aiDescription ?? "").toLowerCase();
        const tagsNorm = (item.aiTags ?? []).join(" ").toLowerCase();
        const hayTokens = expandTokens(
          tokenise(`${catNorm} ${labelNorm} ${descNorm} ${tagsNorm}`),
        );

        // 1. Video clips strongly preferred over photos (photos fill gaps nicely).
        if (item.kind === "video") {
          score += 30;
          if (item.durationSeconds != null && item.durationSeconds < 0.8) {
            score -= 40;
          } else if (item.durationSeconds != null && item.durationSeconds >= scene.durationSec) {
            score += 6;
          }
        }

        // Vision quality weighting (+0..+15 for crisp shots)
        if (item.aiQuality != null) {
          score += (item.aiQuality - 2) * 5;
        }

        // 2. Preferred folder override (e.g. "HBOT" from chat)
        if (prefFolderNorm && (catNorm.includes(prefFolderNorm) || labelNorm.includes(prefFolderNorm))) {
          score += 32;
        }

        // 3. Claude's category hint match
        if (hintNorm && catNorm) {
          if (catNorm === hintNorm || catNorm.endsWith(`/ ${hintNorm}`)) score += 35;
          else if (catNorm.includes(hintNorm) || hintNorm.includes(catNorm)) score += 22;
        }

        // 4. Token overlap between scene visualQuery/text and clip vision description + tags + folder + label
        let overlap = 0;
        for (const t of queryTokens) {
          if (hayTokens.has(t)) overlap++;
        }
        score += Math.min(42, overlap * 7);

        // 5. Orientation match
        if (item.width && item.height) {
          const isPortrait = item.height >= item.width;
          if (opts.aspectRatio === "9:16" && isPortrait) score += 8;
          if (opts.aspectRatio === "1:1" && Math.abs(item.width - item.height) / Math.max(item.width, item.height) < 0.3) {
            score += 5;
          }
        }

        // 6. Strong anti-repeat penalty so every beat gets a fresh shot
        const used = usageCount.get(item.assetId) ?? 0;
        if (used === 0) score += 45;
        else score -= used * 28;
        if (prevAssetId === item.assetId && mediaLibrary.length > 1) score -= 50;

        if (score > bestScore) {
          bestScore = score;
          bestItem = item;
        }
      }
    }

    const usedBefore = usageCount.get(bestItem.assetId) ?? 0;
    usageCount.set(bestItem.assetId, usedBefore + 1);
    prevAssetId = bestItem.assetId;

    let trimStartSec = 0;
    if (bestItem.kind === "video" && bestItem.durationSeconds && bestItem.durationSeconds > scene.durationSec + 0.8) {
      const prevOff = lastOffsetUsed.get(bestItem.assetId);
      const maxStart = Math.max(0, bestItem.durationSeconds - scene.durationSec - 0.15);
      if (prevOff === undefined) {
        trimStartSec = Math.min(0.35, maxStart);
      } else {
        trimStartSec = Math.min(maxStart, prevOff + scene.durationSec + 0.5);
      }
      lastOffsetUsed.set(bestItem.assetId, trimStartSec);
    }

    const photoMotion =
      bestItem.kind === "photo"
        ? PHOTO_MOTIONS[photoMotionIdx++ % PHOTO_MOTIONS.length]
        : null;

    return {
      sceneIndex: scene.sceneIndex,
      text: scene.text,
      startSec: scene.startSec,
      endSec: scene.endSec,
      durationSec: scene.durationSec,
      media: bestItem,
      trimStartSec: Number(trimStartSec.toFixed(3)),
      photoMotion,
      reason:
        bestItem.kind === "photo"
          ? `Animated photo from ${bestItem.category || "Library"}: ${bestItem.label}`
          : `Library clip from ${bestItem.category || "Library"}: ${bestItem.label}`,
      ...(scene.visualMode ? { visualMode: scene.visualMode } : {}),
      ...(scene.kicker ? { kicker: scene.kicker } : {}),
      ...(scene.stat ? { stat: scene.stat } : {}),
      ...(scene.statLabel ? { statLabel: scene.statLabel } : {}),
      ...(scene.reviewQuote ? { reviewQuote: scene.reviewQuote } : {}),
      ...(scene.reviewAuthor ? { reviewAuthor: scene.reviewAuthor } : {}),
      ...(scene.hoursRows ? { hoursRows: scene.hoursRows } : {}),
      focalX: scene.focalX ?? bestItem.focalX ?? null,
      focalY: scene.focalY ?? bestItem.focalY ?? null,
    };
  });
}

/**
 * Choose a bundled royalty-free music track matching the reel's mood and venue.
 */
export function chooseMusicTrack(
  tracks: ReadonlyArray<{ filename: string; label: string }>,
  mood: ReelDirectorPlan["musicMood"],
  venueType?: string | null,
): string | null {
  if (tracks.length === 0) return null;
  const preferKeywords: Record<ReelDirectorPlan["musicMood"], string[]> = {
    calm: ["light within", "echoes", "pearl", "sunset"],
    editorial: ["pearl", "echoes", "sunset", "light within"],
    uplifting: ["hands held", "sunset", "heart beat", "shoujo"],
    energetic: ["victory lap", "heart beat", "hands held", "baby", "shoujo"],
  };
  const keys =
    venueType === "gym" && mood === "calm"
      ? preferKeywords.uplifting
      : preferKeywords[mood];

  for (const kw of keys) {
    const found = tracks.find((t) => t.label.toLowerCase().includes(kw));
    if (found) return found.filename;
  }
  return tracks[0].filename;
}
