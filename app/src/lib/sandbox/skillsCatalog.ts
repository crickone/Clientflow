/**
 * Metadata for the skills and runtimes pre-baked into the `adonis-studio` E2B
 * microVM template (/skills/ + pre-installed toolchains).
 *
 * Pure module (zero runtime imports) so both list_sandbox_skills and the inner
 * sandbox runner share the exact same catalog without booting a microVM.
 */

export interface SandboxSkillEntry {
  name: string;
  path: string;
  category: "video" | "browser" | "data";
  summary: string;
  whenToUse: string;
}

export const SANDBOX_SKILLS: readonly SandboxSkillEntry[] = [
  {
    name: "hyperframes",
    path: "/skills/hyperframes/SKILL.md",
    category: "video",
    summary: "HTML, CSS, SVG, and GSAP rendered frame-by-frame to deterministic 1080p MP4 video.",
    whenToUse: "Custom animated promo reels, kinetic typography, launch films, animated offer cards, charts, or explainers built from scratch.",
  },
  {
    name: "remotion-best-practices",
    path: "/skills/remotion-best-practices/SKILL.md",
    category: "video",
    summary: "React/TypeScript programmatic video composition patterns, sequencing, timing, and transitions.",
    whenToUse: "Structured React video compositions, reusable motion templates, or complex data-driven Remotion scenes.",
  },
  {
    name: "remotion-render",
    path: "/skills/remotion-render/SKILL.md",
    category: "video",
    summary: "Rendering Remotion compositions to MP4, still PNGs, transparent overlays, or OpenTimelineIO.",
    whenToUse: "Exporting Remotion projects into production MP4 files or stills.",
  },
  {
    name: "remotion-captions",
    path: "/skills/remotion-captions/SKILL.md",
    category: "video",
    summary: "Formatting and animating word-level captions in Remotion compositions.",
    whenToUse: "Building custom animated subtitle styles inside Remotion videos.",
  },
  {
    name: "video-editing",
    path: "/skills/video-editing/SKILL.md",
    category: "video",
    summary: "Compression-first editorial workflows for cutting, pacing, and structuring real footage.",
    whenToUse: "Turning long raw recordings into multiple tight reels, structuring vlogs, or multi-platform edits.",
  },
  {
    name: "ffmpeg",
    path: "/skills/ffmpeg/SKILL.md",
    category: "video",
    summary: "FFmpeg recipes for trimming, splitting, reframing (9:16, 1:1, 16:9), audio extraction, and web-optimised MP4 encoding.",
    whenToUse: "Batch clip splitting, aspect-ratio conversion, GIF/MP4 conversion, audio stripping/normalising, or custom filtergraphs.",
  },
  {
    name: "ffmpeg-analyse-video",
    path: "/skills/ffmpeg-analyse-video/SKILL.md",
    category: "video",
    summary: "Extracting timestamped keyframes with FFmpeg and inspecting them visually for shot-by-shot analysis.",
    whenToUse: "Seeing what is actually happening inside raw footage, B-roll clips, or screen recordings before editing.",
  },
];

export const SANDBOX_RUNTIMES: readonly string[] = [
  "Linux bash terminal with isolated /workspace filesystem",
  "Node.js 22 + TypeScript compiler (tsc / tsx)",
  "Python 3 with pandas, pillow, matplotlib, pypdf, openpyxl, reportlab",
  "FFmpeg + ffprobe for audio/video processing",
  "Headless Chromium + Playwright for live webpage audits, screenshots, and PDF rendering",
  "Pre-installed HyperFrames CLI + starter workspace (/opt/templates/hyperframes)",
  "Pre-installed Remotion starter workspace (/opt/templates/remotion)",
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
    "- Use run_sandbox_task for custom animated motion graphics from scratch (HyperFrames / Remotion), visual video frame analysis, batch FFmpeg splitting/reframing, live Playwright website screenshots/audits, or Python data/chart/PDF generation.",
  ].join("\n");
}
