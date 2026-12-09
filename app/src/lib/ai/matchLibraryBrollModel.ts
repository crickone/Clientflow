import type { LibraryClip } from "@/lib/video/brollLibrary";

export interface CategoryGroup {
  category: string;
  clips: LibraryClip[];
}

export interface FolderPick {
  category: string;
  count: number;
}

const SYNONYM_MAP: Array<{ folderTokens: string[]; transcriptTokens: string[] }> = [
  {
    folderTokens: ["hbot", "hyperbaric", "oxygen"],
    transcriptTokens: ["hbot", "hyperbaric", "oxygen", "chamber", "pressur"],
  },
  {
    folderTokens: ["infrared", "sauna", "red light"],
    transcriptTokens: ["infrared", "sauna", "red light", "heat", "sweat"],
  },
  {
    folderTokens: ["pemf", "hifem", "pelvic"],
    transcriptTokens: ["pemf", "hifem", "hyphen", "pelvic", "chair", "magnetic", "bladder", "kegel"],
  },
  {
    folderTokens: ["massage", "bodywork"],
    transcriptTokens: ["massage", "deep tissue", "swedish", "sports massage", "knot", "muscle", "back pain", "shoulder"],
  },
  {
    folderTokens: ["reflexology"],
    transcriptTokens: ["reflexology", "foot", "feet"],
  },
  {
    folderTokens: ["lymphatic", "boots", "compression"],
    transcriptTokens: ["lymph", "lymphatic", "drainage", "boots", "compression", "circulation", "swelling"],
  },
  {
    folderTokens: ["clinic", "studio", "gym", "walkthrough", "general"],
    transcriptTokens: [
      "clinic",
      "studio",
      "voucher",
      "gift",
      "optimal health",
      "recovery",
      "therapy",
      "therapies",
      "business park",
      "parking",
      "clonmel",
      "clamel",
      "welcome",
      "gym",
      "class",
      "training",
    ],
  },
];

/**
 * Prefer short B-roll cutaways (1.5s–18s) over finished 30s–60s promo ads when
 * both exist in a studio's Media Library.
 */
export function filterCutawayCandidates(clips: LibraryClip[]): LibraryClip[] {
  const cutaways = clips.filter(
    (c) =>
      c.durationSeconds == null ||
      (c.durationSeconds >= 1.5 && c.durationSeconds <= 18.5),
  );
  return cutaways.length > 0 ? cutaways : clips;
}

export function groupClipsByCategory(clips: LibraryClip[]): CategoryGroup[] {
  const map = new Map<string, LibraryClip[]>();
  for (const clip of clips) {
    const key = clip.category?.trim() || "Other";
    const list = map.get(key) ?? [];
    list.push(clip);
    map.set(key, list);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([category, list]) => ({ category, clips: list }));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Deterministic keyword + wellness/clinic alias fallback matcher: scores each
 * library folder against the transcript and returns balanced folder picks.
 */
export function deterministicCategoryPicks(
  transcriptText: string,
  toneNotes: string | null,
  groups: CategoryGroup[],
  maxClips = 10,
): FolderPick[] {
  if (groups.length === 0 || maxClips <= 0) return [];
  const haystack = `${transcriptText} ${toneNotes ?? ""}`.toLowerCase();
  const transcriptWords = new Set(tokenize(haystack));

  const scored = groups.map((g) => {
    const catLower = g.category.toLowerCase();
    // Strip generic leading folder prefixes like "b-roll / " when tokenizing.
    const leaf = catLower.includes("/") ? catLower.split("/").pop()!.trim() : catLower;
    let score = 0;

    for (const tok of tokenize(leaf)) {
      if (tok === "broll" || tok === "roll" || tok === "other") continue;
      if (transcriptWords.has(tok) || haystack.includes(tok)) {
        score += 5;
      }
    }

    for (const entry of SYNONYM_MAP) {
      const folderHit = entry.folderTokens.some((ft) => leaf.includes(ft));
      if (!folderHit) continue;
      let hits = 0;
      for (const tt of entry.transcriptTokens) {
        if (haystack.includes(tt)) hits++;
      }
      if (hits > 0) {
        // Specific therapies outrank generic "clinic" matches so each mentioned
        // therapy gets guaranteed representation.
        const isGeneric = entry.folderTokens.includes("clinic");
        score += isGeneric ? Math.min(3, hits) : 6 + hits * 2;
      }
    }

    return { group: g, score };
  });

  const matched = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  const chosen =
    matched.length > 0
      ? matched.map((m) => m.group)
      : groups.filter((g) => g.category !== "Other");
  const pool = chosen.length > 0 ? chosen : groups;

  // Give every matched folder at least 1 clip first, then top up higher-scoring
  // folders up to maxClips so a 6-therapy reel covers EVERY therapy mentioned.
  const counts = new Map<string, number>();
  let used = 0;
  for (const g of pool) {
    if (used >= maxClips) break;
    counts.set(g.category, 1);
    used++;
  }
  let round = 0;
  while (used < maxClips && round < 3) {
    let added = false;
    for (const g of pool) {
      if (used >= maxClips) break;
      const cur = counts.get(g.category) ?? 0;
      if (cur < g.clips.length && cur < 3) {
        counts.set(g.category, cur + 1);
        used++;
        added = true;
      }
    }
    if (!added) break;
    round++;
  }

  return pool
    .map((g) => ({ category: g.category, count: counts.get(g.category) ?? 0 }))
    .filter((p) => p.count > 0);
}

/**
 * Parse `{ "picks": [{ "category": string, "count": number }] }` from Claude,
 * matching category names case-insensitively (or by leaf folder name) against
 * real available groups.
 */
export function parseAiFolderPicks(
  rawText: string,
  groups: CategoryGroup[],
  maxClips = 10,
): FolderPick[] {
  let text = rawText.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return [];

  let parsed: { picks?: unknown };
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as { picks?: unknown };
  } catch {
    return [];
  }
  if (!Array.isArray(parsed.picks)) return [];

  const byLower = new Map<string, CategoryGroup>();
  const byLeaf = new Map<string, CategoryGroup>();
  for (const g of groups) {
    const low = g.category.toLowerCase();
    byLower.set(low, g);
    const leaf = low.includes("/") ? low.split("/").pop()!.trim() : low;
    if (!byLeaf.has(leaf)) byLeaf.set(leaf, g);
  }

  const merged = new Map<string, number>();
  let total = 0;
  for (const item of parsed.picks) {
    if (!item || typeof item !== "object") continue;
    const rawCat = String((item as { category?: unknown }).category ?? "").trim().toLowerCase();
    const rawCount = Math.round(Number((item as { count?: unknown }).count ?? 1));
    if (!rawCat || !Number.isFinite(rawCount) || rawCount <= 0) continue;
    const match = byLower.get(rawCat) ?? byLeaf.get(rawCat);
    if (!match) continue;
    const prev = merged.get(match.category) ?? 0;
    const room = Math.min(maxClips - total, match.clips.length - prev, 4 - prev);
    const add = Math.min(rawCount, room);
    if (add <= 0) continue;
    merged.set(match.category, prev + add);
    total += add;
    if (total >= maxClips) break;
  }

  return [...merged.entries()].map(([category, count]) => ({ category, count }));
}

/**
 * Turn folder picks into concrete LibraryClip objects, preferring crisp
 * 2.5s–10s cutaways spaced across each folder rather than always taking clip 01.
 */
export function selectClipsFromPicks(
  picks: FolderPick[],
  groups: CategoryGroup[],
  opts: { maxClips?: number; excludeLabels?: Set<string> } = {},
): LibraryClip[] {
  const maxClips = opts.maxClips ?? 10;
  const exclude = opts.excludeLabels ?? new Set<string>();
  const byCat = new Map(groups.map((g) => [g.category, g.clips]));
  const selected: LibraryClip[] = [];
  const seenFiles = new Set<string>();

  for (const pick of picks) {
    if (selected.length >= maxClips) break;
    const all = (byCat.get(pick.category) ?? []).filter(
      (c) => !seenFiles.has(c.filename) && !exclude.has(c.label.toLowerCase()),
    );
    if (all.length === 0) continue;

    // Prefer ideal cutaway durations (2.5s..10s) first, then fall back to any.
    const ideal = all.filter(
      (c) => c.durationSeconds == null || (c.durationSeconds >= 2.5 && c.durationSeconds <= 10),
    );
    const pool = ideal.length >= pick.count ? ideal : all;
    const want = Math.min(pick.count, pool.length, maxClips - selected.length);

    // Space selections evenly through the folder for visual variety.
    for (let i = 0; i < want; i++) {
      const idx = want === 1 ? 0 : Math.floor((i * (pool.length - 1)) / (want - 1));
      const candidate = pool[idx];
      if (!candidate || seenFiles.has(candidate.filename)) continue;
      seenFiles.add(candidate.filename);
      selected.push(candidate);
    }
  }

  return selected;
}
