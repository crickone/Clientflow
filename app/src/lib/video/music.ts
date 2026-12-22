import "server-only";

import fs from "node:fs";
import path from "node:path";

export interface MusicTrack {
  filename: string;
  label: string;
  sizeBytes: number;
}

/** Persistent operator-managed music directory (Railway volume). */
const DATA_MUSIC_DIR = path.join(process.cwd(), "data", "music");
/** Bundled royalty-free music directory baked into the Docker image. */
const BUNDLED_MUSIC_DIR = path.join(process.cwd(), "assets", "music");
const ALLOWED_EXT = new Set([".mp3", ".m4a", ".wav"]);

export function musicDir(): string {
  return fs.existsSync(DATA_MUSIC_DIR) ? DATA_MUSIC_DIR : BUNDLED_MUSIC_DIR;
}

function searchDirs(): string[] {
  return [DATA_MUSIC_DIR, BUNDLED_MUSIC_DIR];
}

/**
 * Resolve a track filename to its on-disk path, guarding against path
 * traversal. Checks operator `data/music/` first, then bundled `assets/music/`.
 */
export function resolveTrackPath(filename: string): string | null {
  if (!filename) return null;
  const safeName = path.basename(filename);
  if (safeName !== filename) return null;
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) return null;
  for (const dir of searchDirs()) {
    const full = path.join(dir, safeName);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

export function listTracks(): MusicTrack[] {
  const byFile = new Map<string, MusicTrack>();
  for (const dir of searchDirs()) {
    if (!fs.existsSync(dir)) continue;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXT.has(ext)) continue;
      if (byFile.has(entry.name)) continue;
      const stat = fs.statSync(path.join(dir, entry.name));
      byFile.set(entry.name, {
        filename: entry.name,
        label: entry.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "),
        sizeBytes: stat.size,
      });
    }
  }
  return [...byFile.values()].sort((a, b) => a.label.localeCompare(b.label));
}
