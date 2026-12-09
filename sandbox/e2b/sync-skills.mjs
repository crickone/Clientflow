#!/usr/bin/env node
/**
 * Sync installed skills.sh playbooks from ~/.agents/skills into sandbox/e2b/skills/
 * and regenerate sandbox/e2b/skills/INDEX.md before building the E2B template.
 *
 * Usage: node sandbox/e2b/sync-skills.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SKILLS_DEST = path.join(__dirname, "skills");

const SKILL_NAMES = [
  // Video & media
  "hyperframes",
  "remotion-best-practices",
  "remotion-render",
  "remotion-captions",
  "video-editing",
  "ffmpeg",
  "ffmpeg-analyse-video",
  // Strategy & thinking
  "brainstorming",
  "grilling",
  // Copy, brand & CRO
  "copywriting",
  "landing-page-conversion-audit",
  "brand-positioning",
  "brand-guidelines",
  "brand-discovery",
  // SEO, schema & AI visibility
  "seo-local",
  "seo-audit",
  "ai-seo",
  "schema",
  // Design, typography, colour, editorial & logo craft
  "frontend-design-deslop",
  "impeccable",
  "better-typography",
  "color-system",
  "editorial",
  "logo-design",
];

const SEARCH_ROOTS = [
  process.env.SKILLS_SOURCE_DIR,
  path.join(REPO_ROOT, ".agents", "skills"),
  path.join(os.homedir(), ".agents", "skills"),
  path.join(os.homedir(), ".gemini", "config", "skills"),
].filter(Boolean);

function findSkillSource(name) {
  for (const root of SEARCH_ROOTS) {
    const candidate = path.join(root, name);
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
  return match[1].trim().replace(/^["']|["']$/g, "");
}

fs.mkdirSync(SKILLS_DEST, { recursive: true });

// Remove stale skill folders while keeping INDEX.md regeneration clean
for (const entry of fs.readdirSync(SKILLS_DEST)) {
  if (entry === "INDEX.md") continue;
  fs.rmSync(path.join(SKILLS_DEST, entry), { recursive: true, force: true });
}

const synced = [];
const missing = [];

for (const name of SKILL_NAMES) {
  const src = findSkillSource(name);
  if (!src) {
    missing.push(name);
    continue;
  }
  const dest = path.join(SKILLS_DEST, name);
  copyDirClean(src, dest);
  const md = fs.readFileSync(path.join(dest, "SKILL.md"), "utf8");
  synced.push({
    name,
    path: `/skills/${name}/SKILL.md`,
    description: extractDescription(md),
  });
}

const indexLines = [
  "# Pre-installed Sandbox Skills",
  "",
  "Read the matching `SKILL.md` before building or rendering.",
  "",
  ...synced.map((s) => `- **${s.name}** (\`${s.path}\`): ${s.description || "See SKILL.md"}`),
  "",
];
fs.writeFileSync(path.join(SKILLS_DEST, "INDEX.md"), indexLines.join("\n"), "utf8");

console.log(`Synced ${synced.length}/${SKILL_NAMES.length} skills into ${SKILLS_DEST}`);
for (const s of synced) console.log(`  + ${s.name}`);
if (missing.length > 0) {
  console.warn(`Missing skills (not found in ~/.agents/skills): ${missing.join(", ")}`);
}
