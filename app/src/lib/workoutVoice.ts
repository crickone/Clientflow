import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { AiCapError } from "@/lib/ai/usage";
import { listExercises, type ExerciseLibRow } from "@/lib/exerciseLibrary";
import { parseYouTubeId } from "@/lib/youtube";
import type { ExerciseInput, Section, WorkoutInput } from "@/lib/workoutModel";

export interface GeneratedWorkoutResult {
  draft: WorkoutInput;
  matchedLibraryCount: number;
  matchedVideoCount: number;
}

const VALID_SECTIONS = new Set<Section>(["warmup", "workout", "cooldown"]);

function cleanSection(v: unknown): Section {
  return typeof v === "string" && VALID_SECTIONS.has(v as Section) ? (v as Section) : "workout";
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Pure parser for the AI JSON response: extracts the JSON object, validates
 * every exercise, and re-hydrates matched `exerciseId`s directly against the
 * real Exercise Library so IDs, names, muscle groups, and video availability
 * are always grounded.
 */
export function parseGeneratedWorkoutJson(
  rawText: string,
  library: readonly ExerciseLibRow[],
): GeneratedWorkoutResult | null {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : rawText).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const obj = parsed as Record<string, unknown>;
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 120) : "Voice Workout";
  const instructions =
    typeof obj.instructions === "string" && obj.instructions.trim()
      ? obj.instructions.trim().slice(0, 1500)
      : null;
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
        .map((t) => t.trim().slice(0, 40))
        .slice(0, 6)
    : [];

  const rawExercises = Array.isArray(obj.exercises) ? obj.exercises : [];
  if (rawExercises.length === 0) return null;

  const byId = new Map(library.map((e) => [e.id, e]));
  const byName = new Map(library.map((e) => [e.name.trim().toLowerCase(), e]));

  const exercises: ExerciseInput[] = [];
  let matchedLibraryCount = 0;
  let matchedVideoCount = 0;

  for (const item of rawExercises.slice(0, 24)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.exerciseId === "number" ? rec.exerciseId : Number(rec.exerciseId);
    const rawName = typeof rec.name === "string" ? rec.name.trim() : "";

    let libMatch: ExerciseLibRow | undefined;
    if (Number.isInteger(rawId) && rawId > 0) {
      libMatch = byId.get(rawId);
    }
    if (!libMatch && rawName) {
      libMatch = byName.get(rawName.toLowerCase());
    }

    const finalName = (libMatch?.name ?? rawName).slice(0, 180);
    if (!finalName) continue;

    if (libMatch) {
      matchedLibraryCount += 1;
      if (parseYouTubeId(libMatch.videoUrl)) matchedVideoCount += 1;
    }

    const section = cleanSection(rec.section);
    const sets = clampInt(rec.sets, 1, 12, section === "workout" ? 3 : 2);
    const reps =
      typeof rec.reps === "string" && rec.reps.trim()
        ? rec.reps.trim().slice(0, 40)
        : typeof rec.reps === "number" && Number.isFinite(rec.reps)
          ? String(Math.round(rec.reps))
          : section === "workout"
            ? "10"
            : "30s";
    const restSeconds = clampInt(rec.restSeconds, 0, 600, section === "workout" ? 60 : 30);
    const notes =
      typeof rec.notes === "string" && rec.notes.trim() ? rec.notes.trim().slice(0, 300) : null;
    const muscleGroups = libMatch
      ? libMatch.muscleGroups
      : Array.isArray(rec.muscleGroups)
        ? rec.muscleGroups
            .filter((m): m is string => typeof m === "string" && Boolean(m.trim()))
            .map((m) => m.trim().slice(0, 40))
            .slice(0, 6)
        : [];

    exercises.push({
      exerciseId: libMatch?.id ?? null,
      section,
      name: finalName,
      sets,
      reps,
      restSeconds,
      notes,
      muscleGroups,
    });
  }

  if (exercises.length === 0) return null;

  return {
    draft: { name, tags, instructions, exercises },
    matchedLibraryCount,
    matchedVideoCount,
  };
}

/**
 * Turn a coach's spoken (or typed) brief into a structured workout grounded in
 * the tenant's real Exercise Library (preferring exercises that already carry
 * YouTube demo videos). Metered per tenant like every other AI call.
 */
export async function generateWorkoutFromPrompt(
  tenantId: number,
  prompt: string,
): Promise<{ ok: true; result: GeneratedWorkoutResult } | { ok: false; error: string }> {
  const cleanPrompt = prompt.trim();
  if (cleanPrompt.length < 4) {
    return { ok: false, error: "Describe the workout first (e.g. duration, focus, level, injuries)." };
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return { ok: false, error: "AI workout generation isn't configured on this server." };
  }

  const library = listExercises();
  // Compact pipe-delimited catalog (sorted with video-backed exercises first so
  // even large libraries fit cleanly in one cached system block).
  const sortedLib = [...library].sort((a, b) => {
    const av = parseYouTubeId(a.videoUrl) ? 1 : 0;
    const bv = parseYouTubeId(b.videoUrl) ? 1 : 0;
    return bv - av || a.name.localeCompare(b.name);
  });
  const catalogLines = sortedLib
    .slice(0, 450)
    .map((e) => {
      const vid = parseYouTubeId(e.videoUrl) ? "V" : "";
      const cat = e.category ?? "";
      const eq = e.equipment ?? "";
      const mus = e.muscleGroups.slice(0, 3).join("/");
      return `${e.id}|${e.name}|${cat}|${eq}|${mus}|${vid}`;
    })
    .join("\n");

  const systemPrompt = `You are a strength and conditioning coach building a structured gym workout from a coach's brief.

RULES:
- Select exercises primarily from the EXERCISE LIBRARY below using their exact numeric exerciseId and name.
- Strongly prefer exercises marked "V" (they already have a demo video attached for members).
- Respect any injury constraints, experience level, equipment limits, or target duration in the brief.
- Organise into logical sections: "warmup" (2-3 movements), "workout" (4-6 movements), and "cooldown" (1-2 movements).
- Keep coaching notes short, practical, and plain (zero emojis, zero fluff).
- Output ONLY a single valid JSON object matching this exact schema (no prose outside the JSON):
{
  "name": "Short clear workout title",
  "tags": ["Lower Body", "Beginner"],
  "instructions": "1-2 sentence session brief for the member",
  "exercises": [
    {
      "exerciseId": 123,
      "section": "warmup" | "workout" | "cooldown",
      "name": "Exact library exercise name",
      "sets": 3,
      "reps": "10-12",
      "restSeconds": 60,
      "notes": "Optional brief coaching cue or modification"
    }
  ]
}

EXERCISE LIBRARY (id|name|category|equipment|muscles|V=has video):
${catalogLines}`;

  try {
    const message = await meteredCreate(
      { tenantId, agentKey: "workout-voice" },
      () => ({
        model: MODELS.sonnet,
        max_tokens: 2000,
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
            content: `Coach brief: ${cleanPrompt}`,
          },
        ],
      }),
    );

    const text = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");

    const result = parseGeneratedWorkoutJson(text, library);
    if (!result) {
      return { ok: false, error: "Could not build a workout from that brief — try adding a bit more detail." };
    }
    return { ok: true, result };
  } catch (err) {
    if (err instanceof AiCapError) {
      return { ok: false, error: "Monthly AI credit cap reached. Top up credits in Billing to generate workouts." };
    }
    console.error("[workoutVoice] generation failed:", err);
    return { ok: false, error: "Workout generation failed — please try again." };
  }
}
