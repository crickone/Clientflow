import "server-only";
import type Anthropic from "@anthropic-ai/sdk";

import { getServicesList } from "@/lib/ai/businessContext";
import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import type { Transcript } from "@/lib/ai/transcribe";
import { getVenueType } from "@/lib/settings";
import {
  parseAiVideoEditPlanJson,
  type AiVideoEditPlan,
  type ProjectEditableFields,
} from "@/lib/video/aiEditModel";
import { CAPTION_FONTS } from "@/lib/video/captions";
import {
  CAPTION_STYLES,
  COLOR_GRADES,
  type ClipVisionSummary,
  type VideoEditConfig,
} from "@/lib/video/styleModel";
import { outputDuration, type TimelineDoc } from "@/lib/video/timeline";
import type { VenueType } from "@/lib/vocabulary";

export interface AiEditDirectorMainAsset {
  assetId: number;
  originalName: string;
  durationSeconds: number;
}

export interface AiEditDirectorBrollAsset {
  assetId: number;
  originalName: string;
  durationSeconds: number;
  visionSummary?: ClipVisionSummary | null;
}

export interface AiEditDirectorInput {
  tenantId: number;
  instruction: string;
  transcript: Transcript;
  timeline: TimelineDoc;
  editConfig: VideoEditConfig;
  fields: ProjectEditableFields;
  mainAsset: AiEditDirectorMainAsset | null;
  brollAssets: AiEditDirectorBrollAsset[];
  businessName: string;
  businessContact: string;
  musicTracks: Array<{ filename: string; label: string }>;
  venueType?: VenueType;
  servicesList?: string;
}

export type RunAiVideoEditResult =
  | { ok: true; plan: AiVideoEditPlan }
  | { ok: false; error: string };

const COLOR_GRADE_MENU = COLOR_GRADES.map(
  (g) => `- "${g.id}" (${g.label}): ${g.description}`,
).join("\n");

const CAPTION_STYLE_MENU = CAPTION_STYLES.map(
  (s) => `- "${s.id}" (${s.label}): ${s.description}`,
).join("\n");

const CAPTION_FONT_MENU = CAPTION_FONTS.map(
  (f) => `- "${f.name}" (${f.label})`,
).join("\n");

function buildSystemPrompt(args: {
  businessName: string;
  businessContact: string;
  venueType: VenueType;
  servicesList: string;
  musicTracks: Array<{ filename: string; label: string }>;
}): string {
  const musicMenu =
    args.musicTracks.length > 0
      ? args.musicTracks
          .map((t) => `- "${t.filename}" (${t.label})`)
          .join("\n")
      : "(no music tracks available — do not set a musicFilename)";

  return `You are an interactive AI video post-production director for ${args.businessName || "this business"} (venue type: ${args.venueType}).
${args.businessContact ? `Business contact details (for end cards / lower thirds): ${args.businessContact}` : "No phone or website configured — leave endCard.contact blank unless the operator gave one."}

Services offered:
${args.servicesList}

Available colour grades (exact IDs for stylePatch.colorGrade):
${COLOR_GRADE_MENU}

Available caption styles (exact IDs for stylePatch.captionStyle):
${CAPTION_STYLE_MENU}

Available caption fonts (exact names for fieldsPatch.captionFont):
${CAPTION_FONT_MENU}

Available background music tracks (exact filenames for fieldsPatch.musicFilename, or null to remove):
${musicMenu}

Editing rules:
1. Only change what the operator asked for. If they ask for a broad "auto-polish", "make it look professional", or "full reel polish", apply a cohesive set of tasteful improvements (tightening fillers/pauses, fitting colour grade, crisp caption style, voiceEnhance + musicAutoDuck, punch-in zoom, hook banner, and branded end card).
2. Never invent asset IDs, sentence IDs, music filenames, font names, colour grade IDs, or caption style IDs outside the provided lists.
3. Story cuts & trimming ("sentenceOrder" + optional "maxSeconds"):
   - Leave "sentenceOrder": null if the operator did NOT ask to cut, shorten, reorder, or make a hook-first cut.
   - When asked to reorder hook-first or cut to a target length (e.g. "25s hook-first"), select transcript sentence IDs (integers from [id=N]) in play order — strongest scroll-stopping line first, then only clear supporting sentences. Never repeat an ID. Set "maxSeconds" when a target length was requested.
4. Filler & dead-air cleanup ("removeFillers"):
   - Set "removeFillers": true ONLY when the operator asks to remove filler words (um/uh), tighten pauses/dead air, speed up pacing, or auto-polish the reel. Otherwise false.
5. B-roll cutaways ("brollInserts"):
   - Leave "brollInserts": null to keep existing cutaways untouched.
   - Set an array ONLY when the operator asks to add, change, re-time, or remove B-roll cutaways (pass [] to clear all), or during a broad auto-polish when B-roll clips exist and none are placed yet.
   - All startSec/endSec values are in OUTPUT seconds of the resulting timeline (within the new length if sentenceOrder shortens the video).
   - Never reuse the same brollAssetId twice. Do not overlap cutaways. Avoid placing a cutaway in the first 1.5s unless requested.
   - Use each B-roll clip's visual description and bestStartSec when matching spoken moments.
6. Style & motion graphics ("stylePatch"):
   - Include ONLY the keys you intend to change. Omit untouched keys.
   - Set a nullable field ("hookTitle", "lowerThird", "endCard", "captionAccentHex") to explicit null ONLY to clear/remove it.
   - Keep "hookTitle" punchy (4-7 plain words grounded in what the speaker says; no clickbait hype).
   - For "endCard", use the real business name and contact details provided above; set enabled: true, concise headline, short cta (2-4 words), contact, durationSec (2.5-4).
   - For "lowerThird", include title, optional subtitle, startSec, durationSec.
   - Use Irish/UK English spelling (colour, programme, centre) when writing copy.
7. Project fields ("fieldsPatch"):
   - Include ONLY changed keys among: "captionFont", "musicFilename" (or null to remove), "musicVolume" (0 to 1, typical voice-over bed 0.14-0.22), "showIntroOutro" (boolean), "introDurationSec" (0.5 to 10).
8. Pixel-level generative video edits ("v2vSuggestion"):
   - FFmpeg CANNOT erase objects/clutter, replace backgrounds, relight a scene to golden hour or studio lighting, change clothing/weather, or apply AI visual restyling to footage.
   - Whenever the operator asks for a pixel-level visual transformation, set "v2vSuggestion": { "assetId": <matching main or B-roll assetId>, "prompt": "<tight, concrete visual transformation prompt>", "reason": "<1 short sentence explaining why generative video edit is suggested>" } while ALSO applying any helpful timeline/grade/audio edits you can.
   - Otherwise set "v2vSuggestion": null.
9. NEVER use emojis anywhere in your JSON output.
10. Reply with ONLY one raw JSON object (no markdown fences, no commentary) matching:
{
  "summary": "1-2 plain-English sentences explaining what was changed.",
  "changes": ["Short concrete bullet 1", "Short concrete bullet 2"],
  "sentenceOrder": [number] | null,
  "maxSeconds": number | null,
  "removeFillers": boolean,
  "brollInserts": [{ "startSec": number, "endSec": number, "brollAssetId": number, "brollStartSec": number, "reason": "short note" }] | null,
  "stylePatch": {
    "colorGrade"?: "...",
    "captionStyle"?: "...",
    "captionAccentHex"?: "#rrggbb" | null,
    "voiceEnhance"?: boolean,
    "musicAutoDuck"?: boolean,
    "punchInZoom"?: boolean,
    "progressBar"?: boolean,
    "brollTransition"?: "cut" | "dissolve",
    "hookTitle"?: "4-7 word hook" | null,
    "hookDurationSec"?: number,
    "lowerThird"?: { "title": "...", "subtitle"?: "...", "startSec": number, "durationSec": number } | null,
    "endCard"?: { "enabled": boolean, "headline": "...", "cta": "...", "contact": "...", "durationSec": number } | null,
    "cropOffsetX"?: number,
    "autoStoryCut"?: boolean
  } | null,
  "fieldsPatch": {
    "captionFont"?: "...",
    "musicFilename"?: "..." | null,
    "musicVolume"?: number,
    "showIntroOutro"?: boolean,
    "introDurationSec"?: number
  } | null,
  "v2vSuggestion": {
    "assetId": number,
    "prompt": "tight visual editing prompt",
    "reason": "short explanation"
  } | null
}`;
}

function buildUserPrompt(input: AiEditDirectorInput): string {
  const currentOutSec = outputDuration(input.timeline.mainSegments);
  const lines: string[] = [];

  lines.push(`Operator instruction: ${input.instruction.trim()}`);
  lines.push("");
  lines.push("Current project state:");
  lines.push(`- Current output duration: ${currentOutSec.toFixed(2)}s across ${input.timeline.mainSegments.length} main segment(s)`);
  lines.push(`- Current editConfig: ${JSON.stringify(input.editConfig)}`);
  lines.push(`- Current fields: ${JSON.stringify(input.fields)}`);

  if (input.timeline.brollInserts.length > 0) {
    lines.push("- Current B-roll placements (output seconds):");
    for (const b of input.timeline.brollInserts) {
      lines.push(
        `  - ${b.startSec.toFixed(2)}s-${b.endSec.toFixed(2)}s -> assetId=${b.brollAssetId} (source start ${(b.brollStartSec ?? 0).toFixed(2)}s)`,
      );
    }
  } else {
    lines.push("- Current B-roll placements: none");
  }

  lines.push("");
  if (input.mainAsset) {
    lines.push(
      `Main clip: assetId=${input.mainAsset.assetId}, name="${input.mainAsset.originalName}", duration=${input.mainAsset.durationSeconds.toFixed(2)}s`,
    );
  } else {
    lines.push(
      `Main clip duration: ${input.transcript.durationSeconds.toFixed(2)}s`,
    );
  }

  lines.push("");
  lines.push("Available B-roll clips:");
  if (input.brollAssets.length === 0) {
    lines.push("(none)");
  } else {
    for (const b of input.brollAssets) {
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
  lines.push("Transcript sentences ([id=N] (duration) text):");
  if (input.transcript.segments.length === 0) {
    lines.push("(no segments)");
  } else {
    for (const seg of input.transcript.segments) {
      const dur = Math.max(0, seg.end - seg.start);
      lines.push(`[id=${seg.id}] (${dur.toFixed(1)}s) ${seg.text.trim()}`);
    }
  }

  lines.push("");
  lines.push("Return ONLY the raw JSON object now.");
  return lines.join("\n");
}

/**
 * Ask the metered AI Video Director (Sonnet) to translate a natural-language
 * editing request into a structured, deterministic `AiVideoEditPlan`.
 *
 * Lets `AiCapError` propagate so callers can surface HTTP 402 cleanly; returns
 * `{ ok: false, error }` without throwing if model output is malformed JSON.
 */
export async function runAiVideoEdit(
  input: AiEditDirectorInput,
): Promise<RunAiVideoEditResult> {
  const message = await meteredCreate(
    { tenantId: input.tenantId, agentKey: "video" },
    () => {
      const venueType = input.venueType ?? getVenueType();
      const servicesList = input.servicesList ?? getServicesList();
      const systemPrompt = buildSystemPrompt({
        businessName: input.businessName,
        businessContact: input.businessContact,
        venueType,
        servicesList,
        musicTracks: input.musicTracks,
      });

      return {
        model: MODELS.sonnet,
        max_tokens: 4096,
        output_config: { effort: "low" },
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
            content: buildUserPrompt(input),
          },
        ],
      };
    },
  );

  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  return parseAiVideoEditPlanJson(text);
}
