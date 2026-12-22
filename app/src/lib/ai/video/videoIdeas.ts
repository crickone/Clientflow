import "server-only";

import { CONTENT_MODEL } from "@/lib/ai/client";
import { meteredBudgetText } from "@/lib/ai/metered";
import { getBusinessContext } from "@/lib/ai/businessContext";
import {
  buildFolderPathMap,
  listLibraryAssets,
  listLibraryFolders,
} from "@/lib/image/library";
import { isImageExt, isVideoExt } from "@/lib/image/libraryPolicy";
import { parseClipCategory } from "@/lib/video/brollLibrary";
import {
  coerceVideoIdea,
  dedupeVideoIdeas,
  extractVideoIdeaObjects,
  formatInventoryForPrompt,
  pickVideoAngles,
  type LibraryInventorySummary,
  type VideoIdea,
} from "./videoIdeas.model";

export type { VideoIdea, LibraryInventorySummary };

const OVERDRAW = 3;

/**
 * Inspect the current tenant's Content Studio Media Library (both video clips
 * and photos, grouped by folder/category) so video idea generation and reel
 * planning stay grounded in real footage the business already owns.
 */
export function summariseCurrentLibraryInventory(): LibraryInventorySummary {
  const assets = listLibraryAssets();
  const folderPaths = buildFolderPathMap(listLibraryFolders());

  const videoMap = new Map<string, { count: number; samples: string[] }>();
  const photoMap = new Map<string, { count: number; samples: string[] }>();
  let videoCount = 0;
  let photoCount = 0;

  for (const a of assets) {
    const label = a.label?.trim() || a.originalName || a.filename;
    const folder =
      (a.folderId != null ? folderPaths.get(a.folderId) : null) ||
      parseClipCategory(label) ||
      "General";

    const isVideo = a.mimeType?.startsWith("video/") || isVideoExt(a.filename);
    const isPhoto = !isVideo && (a.mimeType?.startsWith("image/") || isImageExt(a.filename));
    if (isVideo) {
      videoCount++;
      const entry = videoMap.get(folder) ?? { count: 0, samples: [] };
      entry.count++;
      if (entry.samples.length < 4) entry.samples.push(label);
      videoMap.set(folder, entry);
    } else if (isPhoto) {
      photoCount++;
      const entry = photoMap.get(folder) ?? { count: 0, samples: [] };
      entry.count++;
      if (entry.samples.length < 4) entry.samples.push(label);
      photoMap.set(folder, entry);
    }
  }

  const sortFolders = (m: Map<string, { count: number; samples: string[] }>) =>
    [...m.entries()]
      .map(([name, info]) => ({ name, count: info.count, samples: info.samples }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    videoCount,
    photoCount,
    videoFolders: sortFolders(videoMap),
    photoFolders: sortFolders(photoMap),
  };
}

export interface GenerateVideoIdeasOptions {
  avoid?: readonly string[];
}

/**
 * Generate short-form Reel / Square video ideas tailored to the business's
 * content pillars AND actual Content Library footage/photos.
 */
export async function generateVideoIdeas(
  tenantId: number,
  count = 6,
  opts: GenerateVideoIdeasOptions = {},
): Promise<VideoIdea[]> {
  const n = Math.max(1, Math.min(10, count));
  const avoid = (opts.avoid ?? [])
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 60);
  const ask = Math.min(n + OVERDRAW, 12);
  const angles = pickVideoAngles(ask);
  const inventory = summariseCurrentLibraryInventory();
  const inventoryText = formatInventoryForPrompt(inventory);

  try {
    const res = await meteredBudgetText({ tenantId, agentKey: "content" }, () => ({
      fallbackModel: CONTENT_MODEL,
      maxTokens: 6000,
      system:
        `${getBusinessContext()}\n\n` +
        `${inventoryText}\n\n` +
        "You are proposing short-form vertical video (Reel / TikTok / Square) ideas that Adonis will build directly from this business's Content Library footage and photos.\n\n" +
        "DEPTH AND VISUAL PROOF ARE THE POINT. Every idea must teach something concrete or show real studio proof a knowledgeable practitioner or coach would be proud to put their name to. Reject filler ('stay motivated', '5 tips', generic quotes with no substance).\n\n" +
        "SOUND LIKE A REAL PERSON, NEVER LIKE AI:\n" +
        "- Write every hook and summary the way a real Irish owner, therapist, or coach actually talks to a client across the desk — warm, direct, natural contractions (don't, you'll, we'll, it's), digits for numbers (30 mins, 5 sessions, 45 mins).\n" +
        "- NEVER parrot the angle prompt phrasing back verbatim as a title, NEVER use stiff uncontracted English ('You do not need', 'is not simply', 'are not for'), and NEVER use robotic binary contrasts ('X isn't just Y, it's Z') or clinical-essay words ('rarely representative', 'fitness baseline', 'start to finish.').\n" +
        "- BAD hooks (robotic AI): 'The part of a deep tissue massage that decides how it goes happens before the therapist starts.' / 'Who the machines here are not for, and what suits them better.' / 'You do not need to be fit to start here.' / 'What forty-five minutes here actually looks like.'\n" +
        "- GOOD hooks (real human): 'How we pick the right pressure before your deep tissue massage' / 'Massage or the oxygen chamber? How to pick the right one' / 'Never tried a recovery clinic before? Here's what visit 1 is like' / 'Fitting a 30-min HIFEM session into a busy weekday'\n\n" +
        "GROUND EVERY IDEA IN THE REAL LIBRARY ABOVE:\n" +
        "- Check what video folders and photo folders actually exist. Pick subjects that match real footage in the library whenever available, and name those visual beats in `visualPlan` (e.g. '4 quick cuts from the HBOT chamber and clinic arrival folders').\n" +
        "- Spread ideas ACROSS content pillars and across different library folders so the operator gets variety.\n" +
        "- Pick the best style for each idea: `text_music` (15–25s fast visual reel with bold on-screen text beats + music — ideal for visual walkthroughs, myth-busting, crisp tips, studio atmosphere) or `voiceover` (25–45s narrated explainer with AI voiceover + karaoke captions — ideal for explaining a mechanism, comparing two options, or answering a real client question). Include a mix of both styles across the batch.\n\n" +
        "EVIDENCE RULES — strict:\n" +
        "- Ground claims in well-established consensus or real facts from the business context above.\n" +
        "- NEVER invent studies, journals, authors, years, prices, session lengths, or percentages not present in the business context.\n" +
        "- If a hard figure would help, note it in `needsSource` instead of guessing.\n" +
        "- Plain text only — no emojis, no hashtags.\n\n" +
        `Return ONLY valid JSON: {"ideas":[{"pillar":"…","hook":"…","teaches":"…","visualPlan":"…","basis":"…","style":"text_music"|"voiceover","targetSeconds":25,"needsSource":"…"}]} ` +
        `with exactly ${ask} ideas. Omit "needsSource" when nothing needs verifying.`,
      prompt:
        `Give me ${ask} short-form video ideas that Adonis can assemble from our Content Library, mixing fast "text_music" reels and narrated "voiceover" reels.\n\n` +
        "Write one idea for each of these video angles, in order:\n" +
        angles.map((a, i) => `${i + 1}. ${a}`).join("\n") +
        (avoid.length
          ? "\n\nALREADY PROPOSED — do not repeat or rephrase any of these:\n" +
            avoid.map((h) => `- ${h}`).join("\n")
          : ""),
      validate: (text) => extractVideoIdeaObjects(text).length > 0,
    }));

    const parsed = extractVideoIdeaObjects(res.text)
      .map((r) => coerceVideoIdea(r))
      .filter((x): x is VideoIdea => x !== null);
    const kept = dedupeVideoIdeas(parsed, avoid, n);
    if (kept.length === 0) {
      console.warn(
        `[video-ideas] empty batch for tenant ${tenantId}: reply ${res.text.length} chars, ${parsed.length} parsed`,
      );
    }
    return kept;
  } catch (err) {
    console.error("[video-ideas] fallback:", err);
    return [];
  }
}
