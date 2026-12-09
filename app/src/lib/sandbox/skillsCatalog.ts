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
  category: "video" | "design" | "seo" | "brand" | "strategy";
  summary: string;
  whenToUse: string;
}

export const SANDBOX_SKILLS: readonly SandboxSkillEntry[] = [
  // Video & Motion Graphics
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
  // Design, Craft & Identity
  {
    name: "frontend-design-deslop",
    path: "/skills/frontend-design-deslop/SKILL.md",
    category: "design",
    summary: "Anti-slop UI, landing page, deck, and visual system design with strict typography, OKLCH colour, and craft bans.",
    whenToUse: "Designing custom HTML pages, vouchers, PDFs, presentation decks, or HyperFrames layouts without AI boilerplate.",
  },
  {
    name: "impeccable",
    path: "/skills/impeccable/SKILL.md",
    category: "design",
    summary: "Senior design direction, surface modes, visual critique rubrics, and polish passes.",
    whenToUse: "Auditing rendered screenshots, sharpening visual hierarchy, or polishing bespoke HTML/video designs.",
  },
  {
    name: "better-typography",
    path: "/skills/better-typography/SKILL.md",
    category: "design",
    summary: "Exact typographic scale, unitless line-height, tracking, measure, wrapping, and tabular numeral standards.",
    whenToUse: "Setting or auditing typography on pages, vouchers, PDFs, carousels, and HyperFrames motion graphics.",
  },
  {
    name: "color-system",
    path: "/skills/color-system/SKILL.md",
    category: "design",
    summary: "Tonal colour scales, semantic roles, dark-mode mapping, and WCAG AA contrast compliance.",
    whenToUse: "Building or auditing brand palettes and accessible colour combinations.",
  },
  {
    name: "editorial",
    path: "/skills/editorial/SKILL.md",
    category: "design",
    summary: "Magazine-inspired editorial layouts with refined serif hierarchy, 8pt rhythm, and calm reading systems.",
    whenToUse: "Premium clinic/wellness pages, gift vouchers, long-form PDFs, and editorial decks.",
  },
  {
    name: "logo-design",
    path: "/skills/logo-design/SKILL.md",
    category: "design",
    summary: "Geometric SVG logo design + dependency-free Python scripts (svg_audit, preview_sheet, concept_sheet, presentation_board, export_variants) and 1,400+ SVG reference library.",
    whenToUse: "Designing, auditing, rendering PNG previews, or exporting favicon/web-icon/lockup kits for a logo or monogram.",
  },
  // SEO, CRO & AI Visibility
  {
    name: "landing-page-conversion-audit",
    path: "/skills/landing-page-conversion-audit/SKILL.md",
    category: "seo",
    summary: "Revenue-ranked CRO audit checking mobile above-the-fold, message match, form friction, trust, and tracking.",
    whenToUse: "Capturing live mobile/desktop Playwright screenshots of a landing/voucher page and auditing conversion leaks.",
  },
  {
    name: "seo-local",
    path: "/skills/seo-local/SKILL.md",
    category: "seo",
    summary: "Local SEO and Google map-pack audit (GBP, reviews, NAP consistency, service pages, local schema).",
    whenToUse: "Auditing local rankings, location pages, NAP consistency, and local schema.",
  },
  {
    name: "seo-audit",
    path: "/skills/seo-audit/SKILL.md",
    category: "seo",
    summary: "Technical and on-page SEO audit using live rendered DOM checks, robots/sitemap, vitals, and metadata.",
    whenToUse: "Crawling and auditing live site HTML/DOM, meta tags, canonicals, and mobile structure with Playwright.",
  },
  {
    name: "ai-seo",
    path: "/skills/ai-seo/SKILL.md",
    category: "seo",
    summary: "AEO / GEO optimisation for citations across Google AI Overviews, ChatGPT, Perplexity, Claude, and Gemini.",
    whenToUse: "Auditing AI search visibility, extractable answer blocks, comparison tables, and crawler readiness.",
  },
  {
    name: "schema",
    path: "/skills/schema/SKILL.md",
    category: "seo",
    summary: "JSON-LD structured data generation and validation with current Google rich-result eligibility.",
    whenToUse: "Inspecting rendered JSON-LD scripts or generating valid LocalBusiness/Service/Product/Article schema.",
  },
  // Brand, Copy & Strategy
  {
    name: "copywriting",
    path: "/skills/copywriting/SKILL.md",
    category: "brand",
    summary: "Conversion copywriting with voice diagnosis, supportable claims, and strict no-AI-tells enforcement.",
    whenToUse: "Drafting or auditing high-converting copy inside HTML pages, decks, PDFs, or video scripts.",
  },
  {
    name: "brand-positioning",
    path: "/skills/brand-positioning/SKILL.md",
    category: "brand",
    summary: "Competitive differentiation, category framing, ownable territory, and positioning statements.",
    whenToUse: "Building competitor landscape analyses or brand strategy decks.",
  },
  {
    name: "brand-guidelines",
    path: "/skills/brand-guidelines/SKILL.md",
    category: "brand",
    summary: "Complete visual and verbal brand standards book structure.",
    whenToUse: "Generating polished HTML or PDF brand guidelines documents.",
  },
  {
    name: "brand-discovery",
    path: "/skills/brand-discovery/SKILL.md",
    category: "brand",
    summary: "Structured 8-module brand discovery synthesis framework.",
    whenToUse: "Synthesising founder interviews into a structured brandbook artifact.",
  },
  {
    name: "brainstorming",
    path: "/skills/brainstorming/SKILL.md",
    category: "strategy",
    summary: "Structured creative exploration and trade-off framing before execution.",
    whenToUse: "Structuring multi-option design proposals and specs.",
  },
  {
    name: "grilling",
    path: "/skills/grilling/SKILL.md",
    category: "strategy",
    summary: "Design-tree stress testing to eliminate hidden assumptions.",
    whenToUse: "Stress-testing complex specs or analytical assumptions.",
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
  "24 pre-baked skills at /skills/ (video, motion graphics, design, logo-design Python toolkit + 1,400+ SVGs, CRO, SEO, brand)",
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
