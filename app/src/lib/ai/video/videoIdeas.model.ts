/**
 * Pure model, parser, angle catalogue, and deduplication for Content Studio
 * Video Ideas. Zero runtime/server imports so both the browser UI and plain
 * Node unit tests can import this directly.
 */

export type VideoReelStyle = "text_music" | "voiceover";

export interface VideoIdea {
  /** Content pillar from the business's marketing brain. */
  pillar: string;
  /** Punchy hook / topic line dropped into the video brief box. */
  hook: string;
  /** What the viewer learns or takes away in 15–45 seconds. */
  teaches: string;
  /** Suggested visual beats grounded in the business's real Media Library. */
  visualPlan: string;
  /** Established principle, mechanism, or real studio proof it rests on. */
  basis: string;
  /** Recommended treatment: music + bold timed text beats vs AI voiceover + captions. */
  style: VideoReelStyle;
  /** Recommended target duration in seconds (15–45). */
  targetSeconds: number;
  /** Optional fact/citation reminder for the operator before publishing. */
  needsSource?: string;
}

export interface LibraryInventorySummary {
  videoCount: number;
  photoCount: number;
  videoFolders: Array<{ name: string; count: number; samples: string[] }>;
  photoFolders: Array<{ name: string; count: number; samples: string[] }>;
}

/**
 * Short-form video angle catalogue — the STRUCTURE of a 15–45s Reel.
 * Distinct from static carousel angles: built around visual motion, rapid
 * hooks, studio proof, and pacing.
 */
export const VIDEO_IDEA_ANGLES: readonly string[] = [
  "Walk the viewer through what a real session actually looks like from start to finish in 4–5 quick visual beats.",
  "Open on the #1 myth or mistake clients make, then show what to do instead across crisp studio clips.",
  "Answer the exact question nervous first-timers ask before booking, paired with calming behind-the-scenes footage.",
  "Explain a real physical mechanism in plain English while showing the equipment or movement in action.",
  "Compare two services or training approaches visually — who each one suits and how to pick.",
  "Show one small coaching or treatment detail that most people overlook, and why it changes the result.",
  "Set an honest 4-week or 12-week expectation timeline — what changes first, what takes patience.",
  "Reveal who this service or programme is NOT for, and what fits them better — earns instant trust.",
  "Turn a real 'what happens in 45 minutes here' breakdown into a fast, high-energy visual tour.",
  "Break down a number or measurement clients hear often (e.g. pressure, reps, recovery window) in 25 seconds.",
  "Show the contrast between feeling busy/tired and actually recovering or progressing properly.",
  "Spotlight one popular service or class with a punchy hook, three concrete facts, and a clean booking CTA.",
  "Address the classic 'is it too late / am I fit enough to start?' objection with warm, grounded studio scenes.",
  "Share a practical before-and-after routine cue (what to do before or right after a session to get more from it).",
];

export function pickVideoAngles(
  n: number,
  rand: () => number = Math.random,
): string[] {
  const pool = [...VIDEO_IDEA_ANGLES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.min(n, pool.length));
}

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could do does for from has have how i if in into is it its of on or " +
    "should so than that the their them then there these they this to too vs versus was we what when where which " +
    "while who why will with without you your reel video clip"
  ).split(" "),
);

export function normaliseVideoHook(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function contentWords(s: string): Set<string> {
  return new Set(
    normaliseVideoHook(s)
      .split(" ")
      .filter((w) => w.length > 2 && !STOPWORDS.has(w)),
  );
}

export function similarVideoHooks(a: string, b: string): boolean {
  const na = normaliseVideoHook(a);
  const nb = normaliseVideoHook(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const wa = contentWords(a);
  const wb = contentWords(b);
  if (wa.size === 0 || wb.size === 0) return false;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  if (shared < 3) return false;
  return shared / (wa.size + wb.size - shared) >= 0.55;
}

/**
 * Extract idea JSON objects even if the model wraps in markdown fences or runs
 * out of tokens partway through the array.
 */
export function extractVideoIdeaObjects(text: string): Array<Record<string, unknown>> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as {
        ideas?: Array<Record<string, unknown>>;
      };
      if (Array.isArray(parsed.ideas)) return parsed.ideas;
    } catch {
      // fall through to salvage pass
    }
  }

  const out: Array<Record<string, unknown>> = [];
  const from = text.indexOf("[");
  let depth = 0;
  let objStart = -1;
  let inString = false;
  let escaped = false;
  for (let i = from === -1 ? 0 : from; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try {
          out.push(JSON.parse(text.slice(objStart, i + 1)) as Record<string, unknown>);
        } catch {
          // skip malformed block
        }
        objStart = -1;
      }
    }
  }
  return out;
}

export function normalizeVideoStyle(raw: unknown): VideoReelStyle {
  if (typeof raw !== "string") return "text_music";
  const s = raw.trim().toLowerCase();
  if (s === "voiceover" || s === "voice" || s === "narrated" || s === "ai_voiceover") {
    return "voiceover";
  }
  return "text_music";
}

export function clampVideoTargetSeconds(raw: unknown, fallback = 25): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n / 5) * 5;
  return Math.max(15, Math.min(60, rounded));
}

export function coerceVideoIdea(raw: Record<string, unknown>): VideoIdea | null {
  const str = (k: string) =>
    typeof raw[k] === "string" ? (raw[k] as string).trim() : "";
  const hook = str("hook");
  const teaches = str("teaches");
  if (!hook || !teaches) return null;
  const style = normalizeVideoStyle(raw.style);
  const needsSource = str("needsSource");
  const visualPlan = str("visualPlan") || str("visuals");
  return {
    pillar: str("pillar") || "General",
    hook: hook.slice(0, 200),
    teaches: teaches.slice(0, 400),
    visualPlan: visualPlan.slice(0, 320),
    basis: str("basis").slice(0, 300),
    style,
    targetSeconds: clampVideoTargetSeconds(
      raw.targetSeconds,
      style === "voiceover" ? 30 : 20,
    ),
    ...(needsSource ? { needsSource: needsSource.slice(0, 240) } : {}),
  };
}

export function dedupeVideoIdeas(
  ideas: VideoIdea[],
  avoid: Iterable<string>,
  n: number,
): VideoIdea[] {
  const seen = [...avoid].map((h) => h.trim()).filter(Boolean);
  const out: VideoIdea[] = [];
  for (const idea of ideas) {
    if (out.length >= n) break;
    if (seen.some((h) => similarVideoHooks(h, idea.hook))) continue;
    out.push(idea);
    seen.push(idea.hook);
  }
  return out;
}

/**
 * Format a picked VideoIdea into the visible, editable brief inside the New Video
 * topic box (mirroring `ideaToTopic` for Images).
 */
export function videoIdeaToTopic(idea: Pick<VideoIdea, "hook" | "teaches" | "visualPlan" | "basis">): string {
  const lines = [idea.hook.trim()];
  if (idea.teaches?.trim()) lines.push(`What it should teach: ${idea.teaches.trim()}`);
  if (idea.visualPlan?.trim()) lines.push(`Visuals from library: ${idea.visualPlan.trim()}`);
  if (idea.basis?.trim()) lines.push(`Grounded in: ${idea.basis.trim()}`);
  return lines.join("\n\n");
}

/** Format a compact, prompt-ready summary of what real footage/photos live in the library. */
export function formatInventoryForPrompt(inv: LibraryInventorySummary): string {
  const lines: string[] = [];
  lines.push(
    `Studio Media Library inventory: ${inv.videoCount} video clip${inv.videoCount === 1 ? "" : "s"}, ${inv.photoCount} photo${inv.photoCount === 1 ? "" : "s"}.`,
  );
  if (inv.videoFolders.length > 0) {
    lines.push("Video clip folders / categories:");
    for (const f of inv.videoFolders.slice(0, 14)) {
      const sampleStr = f.samples.length ? ` (e.g. ${f.samples.slice(0, 3).join(", ")})` : "";
      lines.push(`- ${f.name}: ${f.count} clip${f.count === 1 ? "" : "s"}${sampleStr}`);
    }
  }
  if (inv.photoFolders.length > 0) {
    lines.push("Photo folders / categories (can be smoothly animated when video clips are scarce):");
    for (const f of inv.photoFolders.slice(0, 10)) {
      const sampleStr = f.samples.length ? ` (e.g. ${f.samples.slice(0, 3).join(", ")})` : "";
      lines.push(`- ${f.name}: ${f.count} photo${f.count === 1 ? "" : "s"}${sampleStr}`);
    }
  }
  if (inv.videoCount === 0 && inv.photoCount === 0) {
    lines.push(
      "The library currently has no uploaded footage yet — keep visual ideas simple and easy to film or upload.",
    );
  }
  return lines.join("\n");
}
