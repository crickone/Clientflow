import "server-only";

import { getBusinessName, getServicesList } from "@/lib/ai/businessContext";
import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import type { Transcript } from "@/lib/ai/transcribe";
import { listClips } from "@/lib/video/brollLibrary";
import { copyLibraryClipIntoProject } from "@/lib/video/saveClips";
import {
  deterministicCategoryPicks,
  filterCutawayCandidates,
  groupClipsByCategory,
  parseAiFolderPicks,
  selectClipsFromPicks,
} from "@/lib/ai/matchLibraryBrollModel";

/**
 * Automatically pick relevant B-roll clips from the current studio's Media
 * Library based on the main clip's Whisper transcript and copy them into the
 * video project so the vision analyzer + Opus cut director can place them over
 * the matching spoken phrases.
 *
 * Uses Claude Haiku (~1s) to map spoken topics (including Whisper phonetic
 * quirks like "Hyphen" -> HIFEM/PEMF) to the studio's actual library folders,
 * with a deterministic keyword + synonym fallback if Haiku is unavailable.
 */
export async function autoPopulateLibraryBroll(input: {
  projectId: number;
  tenantId: number;
  transcript: Transcript;
  toneNotes: string | null;
  existingOriginalNames?: string[];
  maxClips?: number;
}): Promise<number[]> {
  const maxClips = Math.max(1, Math.min(14, input.maxClips ?? 10));
  const allClips = await listClips();
  if (allClips.length === 0) return [];

  const candidates = filterCutawayCandidates(allClips);
  const groups = groupClipsByCategory(candidates);
  const excludeLabels = new Set(
    (input.existingOriginalNames ?? []).map((n) => n.trim().toLowerCase()),
  );

  const transcriptText =
    input.transcript.text?.trim() ||
    input.transcript.segments.map((s) => s.text.trim()).join(" ");

  let picks =
    candidates.length <= maxClips
      ? groups.map((g) => ({ category: g.category, count: g.clips.length }))
      : [];

  if (picks.length === 0 && groups.length > 0) {
    try {
      const folderLines = groups.map((g) => {
        const samples = g.clips
          .slice(0, 3)
          .map((c) => c.label)
          .join(", ");
        return `- "${g.category}" (${g.clips.length} clips; samples: ${samples})`;
      });
      const userPrompt = [
        `Spoken transcript:\n"${transcriptText.slice(0, 2500)}"`,
        input.toneNotes ? `\nOperator notes:\n${input.toneNotes}` : "",
        `\nAvailable studio library B-roll folders:\n${folderLines.join("\n")}`,
        `\nPick up to ${maxClips} total clips across the folders that visually match what the speaker mentions (include 1-2 clips for EVERY therapy, treatment, or space mentioned; use general clinic/studio folders for brand or location lines). Return ONLY raw JSON: { "picks": [{ "category": "exact folder name", "count": 1 }] }`,
      ]
        .filter(Boolean)
        .join("\n");

      const msg = await meteredCreate(
        { tenantId: input.tenantId, agentKey: "video" },
        () => ({
          model: MODELS.haiku,
          max_tokens: 512,
          system:
            `You match a talking-head video transcript to B-roll folders in ${getBusinessName()}'s Media Library.\n` +
            `Services offered:\n${getServicesList()}\n` +
            `Recognise phonetic Whisper transcription typos against those services (e.g. "Hyphen" -> HIFEM/PEMF, "Lymph Drainage" -> Lymphatic Boots, "Hyperbaric Oxygen" -> HBOT).\n` +
            `Output ONLY valid JSON with key "picks". Never use emojis.`,
          messages: [{ role: "user", content: userPrompt }],
        }),
      );

      const textBlock = msg.content.find((b) => b.type === "text");
      const raw = textBlock && textBlock.type === "text" ? textBlock.text : "";
      picks = parseAiFolderPicks(raw, groups, maxClips);
    } catch (err) {
      console.warn("[video] auto-match Haiku folder pick failed, using fallback:", err);
    }
  }

  if (picks.length === 0) {
    picks = deterministicCategoryPicks(transcriptText, input.toneNotes, groups, maxClips);
  }

  const chosenClips = selectClipsFromPicks(picks, groups, {
    maxClips,
    excludeLabels,
  });

  const addedIds: number[] = [];
  for (const clip of chosenClips) {
    try {
      const id = await copyLibraryClipIntoProject(
        input.projectId,
        input.tenantId,
        clip.filename,
        "broll",
      );
      if (id != null) addedIds.push(id);
    } catch (err) {
      console.warn(`[video] failed copying auto-matched B-roll ${clip.filename}:`, err);
    }
  }

  return addedIds;
}
