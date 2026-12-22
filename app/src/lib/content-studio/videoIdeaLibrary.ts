import "server-only";

import { getCurrentTenantDb, type TenantDb } from "@/lib/db/tenant";
import type { VideoIdea, VideoReelStyle } from "@/lib/ai/video/videoIdeas.model";

/**
 * Persistent store for Content Studio Video Ideas — identical UX contract to
 * `ideaLibrary.ts` (Latest / History / Saved + avoid-list ledger), stored in
 * dedicated `video_idea_*` tables lazily ensured per tenant DB.
 */

export type VideoIdeaStatus = "saved" | "used";

export interface SavedVideoIdea extends VideoIdea {
  id: number;
  status: VideoIdeaStatus;
  createdAt: number;
  usedAt: number | null;
}

export interface VideoIdeaBatch {
  id: number;
  ideas: VideoIdea[];
  createdAt: number;
}

type RawSaved = {
  id: number;
  pillar: string;
  hook: string;
  teaches: string;
  visual_plan: string;
  basis: string;
  style: string;
  target_seconds: number;
  needs_source: string | null;
  status: string;
  created_at: number;
  used_at: number | null;
};

const toSaved = (r: RawSaved): SavedVideoIdea => ({
  id: r.id,
  pillar: r.pillar,
  hook: r.hook,
  teaches: r.teaches,
  visualPlan: r.visual_plan,
  basis: r.basis,
  style: (r.style === "voiceover" ? "voiceover" : "text_music") as VideoReelStyle,
  targetSeconds: r.target_seconds || 25,
  needsSource: r.needs_source ?? undefined,
  status: (r.status === "used" ? "used" : "saved") as VideoIdeaStatus,
  createdAt: r.created_at,
  usedAt: r.used_at,
});

function conn(tdb?: TenantDb) {
  return (
    (tdb ?? getCurrentTenantDb()) as unknown as {
      $client: import("better-sqlite3").Database;
    }
  ).$client;
}

const booted = new WeakSet<import("better-sqlite3").Database>();

export function ensureVideoIdeaTables(c: import("better-sqlite3").Database): void {
  if (booted.has(c)) return;
  c.exec(`
    CREATE TABLE IF NOT EXISTS video_ideas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pillar TEXT NOT NULL DEFAULT '',
      hook TEXT NOT NULL UNIQUE,
      teaches TEXT NOT NULL DEFAULT '',
      visual_plan TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT '',
      style TEXT NOT NULL DEFAULT 'text_music',
      target_seconds INTEGER NOT NULL DEFAULT 25,
      needs_source TEXT,
      status TEXT NOT NULL DEFAULT 'saved',
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      used_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_video_ideas_status ON video_ideas(status, id);

    CREATE TABLE IF NOT EXISTS video_idea_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ideas_json TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS video_idea_used (
      hook TEXT PRIMARY KEY,
      used_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS video_idea_seen (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hook TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );
  `);
  booted.add(c);
}

const BATCH_HISTORY_LIMIT = 25;
const SEEN_LIMIT = 400;

export function saveVideoIdea(idea: VideoIdea, tdb?: TenantDb): SavedVideoIdea | null {
  const hook = idea.hook?.trim();
  if (!hook) return null;
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  c.prepare(
    `INSERT INTO video_ideas (pillar, hook, teaches, visual_plan, basis, style, target_seconds, needs_source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(hook) DO NOTHING`,
  ).run(
    (idea.pillar ?? "").trim(),
    hook,
    (idea.teaches ?? "").trim(),
    (idea.visualPlan ?? "").trim(),
    (idea.basis ?? "").trim(),
    idea.style === "voiceover" ? "voiceover" : "text_music",
    Math.max(15, Math.min(60, Math.round(Number(idea.targetSeconds) || 25))),
    idea.needsSource?.trim() || null,
  );
  const row = c
    .prepare("SELECT * FROM video_ideas WHERE hook = ?")
    .get(hook) as RawSaved | undefined;
  return row ? toSaved(row) : null;
}

export function listVideoIdeas(tdb?: TenantDb, limit = 100): SavedVideoIdea[] {
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const rows = c
    .prepare(
      `SELECT * FROM video_ideas ORDER BY (status = 'used') ASC, id DESC LIMIT ?`,
    )
    .all(limit) as RawSaved[];
  return rows.map(toSaved);
}

export function deleteVideoIdea(id: number, tdb?: TenantDb): void {
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  c.prepare("DELETE FROM video_ideas WHERE id = ?").run(id);
}

export function recordSuggestedVideoHooks(
  hooks: readonly string[],
  tdb?: TenantDb,
): void {
  const clean = hooks
    .map((h) => h?.trim())
    .filter((h): h is string => Boolean(h));
  if (clean.length === 0) return;
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const ins = c.prepare(
    "INSERT INTO video_idea_seen (hook) VALUES (?) ON CONFLICT(hook) DO NOTHING",
  );
  c.transaction(() => {
    for (const h of clean) ins.run(h);
    c.prepare(
      `DELETE FROM video_idea_seen WHERE id NOT IN (
         SELECT id FROM video_idea_seen ORDER BY id DESC LIMIT ?
       )`,
    ).run(SEEN_LIMIT);
  })();
}

export function recordVideoIdeaBatch(
  ideas: VideoIdea[],
  tdb?: TenantDb,
): VideoIdeaBatch | null {
  const clean = ideas.filter(
    (i) => i && typeof i.hook === "string" && i.hook.trim().length > 0,
  );
  if (clean.length === 0) return null;
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const now = Date.now();
  let insertedId = 0;
  c.transaction(() => {
    const info = c
      .prepare("INSERT INTO video_idea_batches (ideas_json, created_at) VALUES (?, ?)")
      .run(JSON.stringify(clean), now);
    insertedId = Number(info.lastInsertRowid);
    c.prepare(
      `DELETE FROM video_idea_batches WHERE id NOT IN (
         SELECT id FROM video_idea_batches ORDER BY id DESC LIMIT ?
       )`,
    ).run(BATCH_HISTORY_LIMIT);
  })();
  recordSuggestedVideoHooks(
    clean.map((i) => i.hook),
    tdb,
  );
  return { id: insertedId, ideas: clean, createdAt: now };
}

export function listVideoIdeaBatches(
  tdb?: TenantDb,
  limit = BATCH_HISTORY_LIMIT,
): VideoIdeaBatch[] {
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const rows = c
    .prepare(
      "SELECT id, ideas_json, created_at FROM video_idea_batches ORDER BY id DESC LIMIT ?",
    )
    .all(limit) as Array<{ id: number; ideas_json: string; created_at: number }>;

  const out: VideoIdeaBatch[] = [];
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.ideas_json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        out.push({
          id: r.id,
          ideas: parsed as VideoIdea[],
          createdAt: r.created_at,
        });
      }
    } catch {
      // Ignore malformed row
    }
  }
  return out;
}

export function deleteVideoIdeaBatch(id: number, tdb?: TenantDb): void {
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  c.prepare("DELETE FROM video_idea_batches WHERE id = ?").run(id);
}

export function listUsedVideoHooks(tdb?: TenantDb): string[] {
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const rows = c
    .prepare(
      `SELECT hook FROM video_idea_used
       UNION
       SELECT hook FROM video_ideas WHERE status = 'used'`,
    )
    .all() as Array<{ hook: string }>;
  return rows.map((r) => r.hook);
}

export function markVideoIdeaUsed(hook: string, tdb?: TenantDb): void {
  const clean = hook.trim();
  if (!clean) return;
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const now = Date.now();
  c.prepare(
    "UPDATE video_ideas SET status = 'used', used_at = ? WHERE hook = ? AND status != 'used'",
  ).run(now, clean);
  c.prepare(
    "INSERT INTO video_idea_used (hook, used_at) VALUES (?, ?) ON CONFLICT(hook) DO NOTHING",
  ).run(clean, now);
}

export function videoHooksToAvoid(limit = 60, tdb?: TenantDb): string[] {
  const c = conn(tdb);
  ensureVideoIdeaTables(c);
  const rows = c
    .prepare(
      `SELECT hook, MAX(created_at) AS seen_at FROM (
         SELECT hook, created_at FROM video_idea_seen
         UNION ALL
         SELECT hook, created_at FROM video_ideas
       )
       GROUP BY hook
       ORDER BY seen_at DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{ hook: string }>;
  return rows.map((r) => r.hook);
}
