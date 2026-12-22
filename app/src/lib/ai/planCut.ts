import "server-only";
import type Anthropic from "@anthropic-ai/sdk";

import type { Transcript } from "@/lib/ai/transcribe";
import { getBusinessName, getServicesList } from "@/lib/ai/businessContext";
import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import {
  CAPTION_STYLES,
  COLOR_GRADES,
  isCaptionStyleId,
  isColorGradeId,
  type CaptionStyleId,
  type ClipVisionSummary,
  type ColorGradeId,
} from "@/lib/video/styleModel";
import type { VenueType } from "@/lib/vocabulary";

export interface BrollOption {
  assetId: number;
  originalName: string;
  durationSeconds: number;
  /** Vision-derived description, tags, and action start second when available. */
  visionSummary?: ClipVisionSummary | null;
}

export interface CutPlan {
  brollInserts: Array<{
    /** Where the B-roll appears in the MAIN timeline. */
    startSec: number;
    /** When the B-roll cuts out in the main timeline. */
    endSec: number;
    brollAssetId: number;
    reason: string;
    /**
     * Optional: which second of the B-ROLL SOURCE to start playing from.
     * Defaults to 0 (or seeded from visual action peak).
     */
    brollStartSec?: number;
  }>;
  /** Optional hook-first, filler/retake-trimmed sentence IDs when autoStoryCut is enabled. */
  storyOrder?: number[];
  /** Optional punchy 4-7 word on-screen hook banner title. */
  suggestedHookTitle?: string;
  /** Optional colour grade preset recommendation suited to the venue and footage. */
  suggestedColorGrade?: ColorGradeId;
  /** Optional caption style preset recommendation. */
  suggestedCaptionStyle?: CaptionStyleId;
}

const VALID_GRADES_LIST = COLOR_GRADES.filter((g) => g.id !== "none")
  .map((g) => `"${g.id}" (${g.description})`)
  .join(", ");

const VALID_CAP_STYLES_LIST = CAPTION_STYLES.filter((s) => s.id !== "none")
  .map((s) => `"${s.id}" (${s.description})`)
  .join(", ");

function buildPlanRules(autoStoryCut: boolean): string {
  const storyRule = autoStoryCut
    ? `- STORY CUT (autoStoryCut enabled): Also return "storyOrder": an ordered array of transcript sentence IDs (integers matching the [id=N] tags) arranged hook-first (strongest attention-grabbing line first), removing false starts, retakes, rambling filler, or weak intros, aiming roughly for the target length. Only use sentence IDs that exist in the transcript; never repeat an ID.\n`
    : "";

  return `You are an AI post-production director for short-form vertical/square social reels. You receive a timestamped transcript of a talking-head clip and a list of available B-roll clips (with visual descriptions when analysed).

Your job:
1. Place B-roll cutaways over moments where the spoken words visually match what the B-roll actually shows.
2. Suggest a punchy 4-7 word on-screen hook title ("suggestedHookTitle") grounded strictly in what the speaker says (plain words, zero emojis, no clickbait hype).
3. Recommend a fitting colour grade ("suggestedColorGrade") from: ${VALID_GRADES_LIST}.
4. Recommend a fitting caption style ("suggestedCaptionStyle") from: ${VALID_CAP_STYLES_LIST}. Prefer "brand" unless operator tone notes specifically request another caption style.
${storyRule}
B-roll placement rules:
- Use each B-roll's visual summary, tags, and label/folder name to match spoken moments accurately (recognising phonetic Whisper typos against the business's services, e.g. "Hyphen" -> HIFEM/PEMF, "Lymph Drainage" -> Lymphatic Boots).
- Each cutaway should last between 1.5 seconds and 4.5 seconds (and never exceed the B-roll's remaining duration after brollStartSec).
- When a B-roll provides a visual "bestStartSec", prefer starting the cutaway around that second ("brollStartSec") as long as enough clip duration remains for the cutaway.
- Do not place cutaways within the first 1.5 seconds (let the speaker's face land the hook first), and return to the speaker's face for the final closing CTA line.
- Do not overlap cutaways. Back-to-back cutaways (0s gap) are encouraged during rapid lists or montages (for example listing multiple therapies in a row); outside montages, return to the speaker's face briefly between sections so the reel breathes.
- When relevant B-roll clips are provided, aim to weave 4 to 8 dynamic, well-matched cutaways across a 30-60s reel rather than leaving the video static. Skip any clip that truly does not fit.
- NEVER reuse the same B-roll twice in the same video. Each brollAssetId may appear at most once.
- NEVER include emojis anywhere in your output.
- Output ONLY raw JSON, no markdown fences, no preamble. Schema:
{
  "brollInserts": [
    { "startSec": number, "endSec": number, "brollAssetId": number, "brollStartSec": number, "reason": "short string" }
  ],
  ${autoStoryCut ? '"storyOrder": [number],\n  ' : ""}"suggestedHookTitle": "4-7 word on-screen hook",
  "suggestedColorGrade": "one of the grade ids above",
  "suggestedCaptionStyle": "one of the caption style ids above"
}
`;
}

function buildUserPrompt(
  transcript: Transcript,
  broll: BrollOption[],
  toneNotes: string | null,
  targetSeconds?: number,
  venueType?: VenueType,
  autoStoryCut?: boolean,
): string {
  const lines: string[] = [];
  lines.push(`Main video duration: ${transcript.durationSeconds.toFixed(2)}s`);
  if (targetSeconds) {
    lines.push(`Target reel length: ~${targetSeconds}s`);
  }
  if (venueType) {
    lines.push(`Venue type: ${venueType}`);
  }
  lines.push(`Language: ${transcript.language}`);
  if (toneNotes) {
    lines.push("");
    lines.push("Operator tone notes:");
    lines.push(toneNotes);
  }
  lines.push("");
  lines.push("Transcript (sentence-level with IDs and timestamps):");
  for (const seg of transcript.segments) {
    lines.push(
      `[id=${seg.id} ${seg.start.toFixed(2)}-${seg.end.toFixed(2)}] ${seg.text.trim()}`,
    );
  }
  lines.push("");
  lines.push("Available B-roll clips:");
  if (broll.length === 0) {
    lines.push("(none — return empty brollInserts)");
  } else {
    for (const b of broll) {
      const vs = b.visionSummary;
      if (vs) {
        const tagPart = vs.tags.length > 0 ? ` tags=[${vs.tags.join(", ")}]` : "";
        lines.push(
          `- assetId=${b.assetId}, name="${b.originalName}", duration=${b.durationSeconds.toFixed(2)}s, bestStartSec=${vs.bestStartSec.toFixed(2)}s${tagPart} | visual: "${vs.summary}"`,
        );
      } else {
        lines.push(
          `- assetId=${b.assetId}, name="${b.originalName}", duration=${b.durationSeconds.toFixed(2)}s`,
        );
      }
    }
  }
  lines.push("");
  lines.push(
    autoStoryCut
      ? "Return the JSON plan (including storyOrder, suggestedHookTitle, suggestedColorGrade, suggestedCaptionStyle, and brollInserts) now. ONLY the JSON object, nothing else."
      : "Return the JSON plan now. Remember: ONLY the JSON object, nothing else.",
  );
  return lines.join("\n");
}

function sanitizeHookTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned.length >= 3 ? cleaned : undefined;
}

export async function planCut(input: {
  transcript: Transcript;
  broll: BrollOption[];
  toneNotes: string | null;
  /** The real current tenant — required so the monthly AI cap is checked and metered against the right business. */
  tenantId: number;
  /** Desired output length in seconds (used for pacing and story cut). */
  targetSeconds?: number;
  /** Venue type ("clinic" | "gym") for grade and pacing direction. */
  venueType?: VenueType;
  /** When true, also select and reorder sentences hook-first into `storyOrder`. */
  autoStoryCut?: boolean;
}): Promise<CutPlan> {
  const autoStoryCut = Boolean(input.autoStoryCut);

  const message = await meteredCreate({ tenantId: input.tenantId, agentKey: "video" }, () => {
    const systemPrompt =
      `You are a short-form video post-production director for ${getBusinessName()}.\n\n` +
      `Services offered:\n${getServicesList()}\n\n` +
      buildPlanRules(autoStoryCut);

    return {
      model: MODELS.opus,
      max_tokens: 8192,
      output_config: { effort: "medium" },
      system: [
        {
          type: "text",
          text: systemPrompt,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        {
          role: "user",
          content: buildUserPrompt(
            input.transcript,
            input.broll,
            input.toneNotes,
            input.targetSeconds,
            input.venueType,
            autoStoryCut,
          ),
        },
      ],
    };
  });

  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  const stripped = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stripped) as Record<string, unknown>;
  } catch {
    throw new Error(
      `Could not parse cut plan as JSON. Got: ${stripped.slice(0, 200)}`,
    );
  }

  if (!Array.isArray(parsed.brollInserts)) {
    throw new Error("Cut plan missing brollInserts array.");
  }

  // Validate + clamp each insert against asset durations and main duration.
  const brollById = new Map(input.broll.map((b) => [b.assetId, b]));
  const cleaned: CutPlan["brollInserts"] = [];
  for (const rawIns of parsed.brollInserts) {
    if (!rawIns || typeof rawIns !== "object") continue;
    const ins = rawIns as Record<string, unknown>;
    const brollAssetId = Number(ins.brollAssetId);
    const asset = brollById.get(brollAssetId);
    if (!asset) continue;

    const start = Math.max(0, Number(ins.startSec));
    const desiredEnd = Math.min(
      input.transcript.durationSeconds,
      Number(ins.endSec),
      start + asset.durationSeconds,
    );
    if (!(desiredEnd > start + 0.5)) continue;

    const insertLen = desiredEnd - start;
    const maxBrollStart = Math.max(0, asset.durationSeconds - insertLen);
    const rawSourceStart =
      typeof ins.brollStartSec === "number" && Number.isFinite(ins.brollStartSec)
        ? ins.brollStartSec
        : (asset.visionSummary?.bestStartSec ?? 0);
    const brollStartSec = Number(
      Math.max(0, Math.min(rawSourceStart, maxBrollStart)).toFixed(2),
    );

    cleaned.push({
      startSec: Number(start.toFixed(2)),
      endSec: Number(desiredEnd.toFixed(2)),
      brollAssetId,
      reason: String(ins.reason || "").replace(/\p{Extended_Pictographic}/gu, "").trim(),
      brollStartSec,
    });
  }

  // De-overlap and enforce "no B-roll used twice". Allow crisp back-to-back
  // montage cuts (prev.endSec <= ins.startSec) without overlapping frames.
  cleaned.sort((a, b) => a.startSec - b.startSec);
  const final: CutPlan["brollInserts"] = [];
  const usedAssetIds = new Set<number>();
  for (const ins of cleaned) {
    if (usedAssetIds.has(ins.brollAssetId)) continue;
    const prev = final[final.length - 1];
    if (prev && ins.startSec < prev.endSec) continue;
    final.push(ins);
    usedAssetIds.add(ins.brollAssetId);
  }

  // Optional storyOrder (when autoStoryCut is enabled).
  let storyOrder: number[] | undefined;
  if (autoStoryCut && Array.isArray(parsed.storyOrder)) {
    const validIds = new Set(input.transcript.segments.map((s) => s.id));
    const seen = new Set<number>();
    const ids: number[] = [];
    for (const v of parsed.storyOrder) {
      const id = Number(v);
      if (Number.isInteger(id) && validIds.has(id) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (ids.length > 0) storyOrder = ids;
  }

  const suggestedHookTitle = sanitizeHookTitle(parsed.suggestedHookTitle);
  const suggestedColorGrade =
    isColorGradeId(parsed.suggestedColorGrade) && parsed.suggestedColorGrade !== "none"
      ? parsed.suggestedColorGrade
      : undefined;
  const suggestedCaptionStyle =
    isCaptionStyleId(parsed.suggestedCaptionStyle) && parsed.suggestedCaptionStyle !== "none"
      ? parsed.suggestedCaptionStyle
      : undefined;

  return {
    brollInserts: final,
    ...(storyOrder ? { storyOrder } : {}),
    ...(suggestedHookTitle ? { suggestedHookTitle } : {}),
    ...(suggestedColorGrade ? { suggestedColorGrade } : {}),
    ...(suggestedCaptionStyle ? { suggestedCaptionStyle } : {}),
  };
}
