/**
 * Metadata for the skills and runtimes pre-baked into the `adonis-studio` E2B
 * microVM template (/skills/ + pre-installed toolchains).
 *
 * Pure module (static JSON import only, zero Node/DB runtime imports) so
 * `list_sandbox_skills`, `run_sandbox_task`, the inner sandbox runner, and
 * `sandbox/e2b/sync-skills.mjs` all consume the single source-of-truth
 * `skills-manifest.json` without drift or booting a microVM.
 *
 * Placed inside `app/src/lib/sandbox/` rather than `sandbox/e2b/` because the
 * Railway Docker build (`app/Dockerfile`) runs with `app/` as its build root.
 */

import skillsManifest from "./skills-manifest.json";

export type SandboxSkillCategory = "video" | "design" | "seo" | "brand" | "strategy";

export interface SandboxSkillEntry {
  name: string;
  path: string;
  category: SandboxSkillCategory;
  summary: string;
  whenToUse: string;
}

const VALID_CATEGORIES = new Set<SandboxSkillCategory>([
  "video",
  "design",
  "seo",
  "brand",
  "strategy",
]);

function parseSandboxSkills(): readonly SandboxSkillEntry[] {
  return skillsManifest.skills.map((entry) => {
    if (!VALID_CATEGORIES.has(entry.category as SandboxSkillCategory)) {
      throw new Error(
        `Invalid sandbox skill category "${entry.category}" for "${entry.name}" in skills-manifest.json`,
      );
    }
    return {
      name: entry.name,
      path: entry.path,
      category: entry.category as SandboxSkillCategory,
      summary: entry.summary,
      whenToUse: entry.whenToUse,
    };
  });
}

export const SANDBOX_SKILLS: readonly SandboxSkillEntry[] = parseSandboxSkills();

export const SANDBOX_RUNTIMES: readonly string[] = [
  "Linux bash terminal with isolated /workspace filesystem",
  "Node.js 22 + TypeScript compiler (tsc / tsx)",
  "Python 3 with pandas, pillow, matplotlib, pypdf, openpyxl, reportlab",
  "FFmpeg + ffprobe for audio/video processing",
  "Headless Chromium + Playwright for live webpage audits, screenshots, and PDF rendering",
  "Pre-installed HyperFrames CLI + starter workspace (/opt/templates/hyperframes)",
  "Pre-installed Remotion starter workspace (/opt/templates/remotion)",
  `${SANDBOX_SKILLS.length} pre-baked skills at /skills/ (video, motion graphics, design, logo-design Python toolkit + 1,400+ SVGs, CRO, SEO, brand)`,
];

export function formatSandboxCapabilities(): string {
  const runtimeLines = SANDBOX_RUNTIMES.map((r) => `- ${r}`).join("\n");
  const skillLines = SANDBOX_SKILLS.map(
    (s) => `- ${s.name} (${s.path}): ${s.summary} Use when: ${s.whenToUse}`,
  ).join("\n");

  return [
    "Adonis Studio Sandbox (isolated E2B microVM) capabilities:",
    "",
    "Pre-installed runtimes:",
    runtimeLines,
    "",
    "Pre-installed skills (/skills/):",
    skillLines,
    "",
    "When to choose Content Studio Videos vs run_sandbox_task:",
    "- Use create_video_project / edit_video_project for fast talking-head + B-roll reels with ElevenLabs Scribe captions.",
    "- Use run_sandbox_task for custom animated motion graphics from scratch (HyperFrames / Remotion), visual video frame analysis, batch FFmpeg splitting/reframing, live Playwright website/CRO/SEO audits & screenshots, SVG logo design/exports, or Python charts/PDFs.",
  ].join("\n");
}
