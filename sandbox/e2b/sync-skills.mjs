#!/usr/bin/env node
/**
 * Sync installed skills.sh playbooks into sandbox/e2b/skills/ and regenerate
 * sandbox/e2b/skills/INDEX.md before building the E2B template.
 *
 * Reads the single source-of-truth manifest at:
 *   app/src/lib/sandbox/skills-manifest.json
 * (the exact same manifest imported by app/src/lib/sandbox/skillsCatalog.ts).
 *
 * Usage:
 *   node sandbox/e2b/sync-skills.mjs          # sync skills + regenerate INDEX.md
 *   node sandbox/e2b/sync-skills.mjs --check  # validate manifest and verify all sources resolve (no writes)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const MANIFEST_PATH = path.join(REPO_ROOT, "app", "src", "lib", "sandbox", "skills-manifest.json");
const SKILLS_DEST = path.join(__dirname, "skills");

const CHECK_ONLY = process.argv.includes("--check") || process.argv.includes("--dry-run");

function expandRoot(rawRoot) {
  if (rawRoot.startsWith("~/")) {
    return path.join(os.homedir(), rawRoot.slice(2));
  }
  return path.isAbsolute(rawRoot) ? rawRoot : path.join(REPO_ROOT, rawRoot);
}

function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Missing sandbox skills manifest at ${MANIFEST_PATH}`);
  }
  const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  if (!parsed || !Array.isArray(parsed.skills) || parsed.skills.length === 0) {
    throw new Error(`Invalid sandbox skills manifest at ${MANIFEST_PATH}: expected non-empty skills array`);
  }
  return parsed;
}

const manifest = loadManifest();
const manifestRoots = Array.isArray(manifest.searchRoots)
  ? manifest.searchRoots.map(expandRoot)
  : [
      path.join(REPO_ROOT, ".agents", "skills"),
      path.join(os.homedir(), ".agents", "skills"),
      path.join(os.homedir(), ".gemini", "config", "skills"),
    ];

const SEARCH_ROOTS = [
  process.env.SKILLS_SOURCE_DIR ? expandRoot(process.env.SKILLS_SOURCE_DIR) : null,
  ...manifestRoots,
].filter(Boolean);

function findSkillSource(entry) {
  const sourceSpec = typeof entry.source === "string" && entry.source.trim()
    ? entry.source.trim()
    : entry.name;

  // Support explicit home/repo/absolute paths in entry.source as well as bare folder names
  if (sourceSpec.startsWith("~/") || sourceSpec.startsWith("./") || sourceSpec.startsWith("../") || path.isAbsolute(sourceSpec)) {
    const direct = expandRoot(sourceSpec);
    if (fs.existsSync(direct) && fs.existsSync(path.join(direct, "SKILL.md"))) {
      return fs.realpathSync(direct);
    }
  }

  for (const root of SEARCH_ROOTS) {
    const candidate = path.join(root, sourceSpec);
    if (fs.existsSync(candidate) && fs.existsSync(path.join(candidate, "SKILL.md"))) {
      return fs.realpathSync(candidate);
    }
  }
  return null;
}

function copyDirClean(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules" || entry.name === ".DS_Store") {
      continue;
    }
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    const stat = fs.statSync(srcPath);
    if (stat.isDirectory()) {
      copyDirClean(srcPath, destPath);
    } else if (stat.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function extractDescription(skillMd) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillMd);
  if (!fm) return "";
  const match = /^description:\s*(.+)$/m.exec(fm[1]);
  if (!match) return "";
  const raw = match[1].trim().replace(/^["']|["']$/g, "");
  // Treat YAML folded/literal block scalar indicators as empty so callers fall back to manifest summary
  if (raw === ">" || raw === "|" || raw === ">-" || raw === "|-") return "";
  return raw;
}

const resolved = [];
const missing = [];

for (const entry of manifest.skills) {
  const expectedPath = `/skills/${entry.name}/SKILL.md`;
  if (entry.path !== expectedPath) {
    throw new Error(
      `Manifest path mismatch for "${entry.name}": expected "${expectedPath}", got "${entry.path}"`,
    );
  }
  const src = findSkillSource(entry);
  if (!src) {
    missing.push(entry.name);
    continue;
  }
  resolved.push({ entry, src });
}

if (CHECK_ONLY) {
  console.log(
    `Checked ${resolved.length}/${manifest.skills.length} skills from ${path.relative(REPO_ROOT, MANIFEST_PATH)}`,
  );
  for (const { entry, src } of resolved) {
    console.log(`  + ${entry.name} (${entry.path}) <- ${src}`);
  }
  if (missing.length > 0) {
    console.error(`Missing skills: ${missing.join(", ")}`);
    process.exit(1);
  }
  process.exit(0);
}

fs.mkdirSync(SKILLS_DEST, { recursive: true });

// Remove stale skill folders while keeping INDEX.md regeneration clean
for (const entry of fs.readdirSync(SKILLS_DEST)) {
  if (entry === "INDEX.md") continue;
  fs.rmSync(path.join(SKILLS_DEST, entry), { recursive: true, force: true });
}

const synced = [];
for (const { entry, src } of resolved) {
  const dest = path.join(SKILLS_DEST, entry.name);
  copyDirClean(src, dest);
  const md = fs.readFileSync(path.join(dest, "SKILL.md"), "utf8");
  synced.push({
    name: entry.name,
    path: entry.path,
    description: extractDescription(md) || entry.summary || "See SKILL.md",
  });
}

const indexLines = [
  "# Pre-installed Sandbox Skills",
  "",
  "Read the matching `SKILL.md` before building or rendering.",
  "",
  ...synced.map((s) => `- **${s.name}** (\`${s.path}\`): ${s.description}`),
  "",
];
fs.writeFileSync(path.join(SKILLS_DEST, "INDEX.md"), indexLines.join("\n"), "utf8");

console.log(
  `Synced ${synced.length}/${manifest.skills.length} skills from ${path.relative(REPO_ROOT, MANIFEST_PATH)} into ${SKILLS_DEST}`,
);
for (const s of synced) console.log(`  + ${s.name}`);
if (missing.length > 0) {
  console.warn(`Missing skills: ${missing.join(", ")}`);
}
