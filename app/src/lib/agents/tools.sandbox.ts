import "server-only";

import { MODELS } from "@/lib/ai/client";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import type { ToolContext, ToolResult } from "@/lib/agents/toolKit";
import { sandboxConfigured, sandboxEnabled } from "@/lib/sandbox/access";
import { runSandboxTask, type RunSandboxTaskDeps } from "@/lib/sandbox/runner";
import { formatSandboxCapabilities, SANDBOX_SKILLS } from "@/lib/sandbox/skillsCatalog";

const VALID_SKILL_NAMES = new Set(SANDBOX_SKILLS.map((s) => s.name));

function cleanIntIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const x of raw) {
    const n = Number(x);
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) {
      out.push(n);
    }
    if (out.length >= 12) break;
  }
  return out;
}

function cleanFilenames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    const trimmed = x.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    if (out.length >= 12) break;
  }
  return out;
}

function cleanSkillList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed && VALID_SKILL_NAMES.has(trimmed) && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
}

export async function listSandboxSkillsTool(): Promise<ToolResult> {
  return { text: formatSandboxCapabilities() };
}

export async function runSandboxTaskTool(
  ctx: ToolContext,
  input: Record<string, unknown>,
  deps: RunSandboxTaskDeps = {},
): Promise<ToolResult> {
  if (!deps.sandboxFactory) {
    if (!sandboxConfigured()) {
      return {
        text: "Adonis Sandbox Studio is not configured yet (E2B_API_KEY is missing in deployment environment variables).",
      };
    }
    if (!sandboxEnabled(ctx.tenantId)) {
      return {
        text: "Adonis Sandbox Studio is switched off for this account.",
      };
    }
  }

  const title = typeof input.title === "string" ? input.title.trim().slice(0, 120) : "";
  const goal = typeof input.goal === "string" ? input.goal.trim().slice(0, 4000) : "";
  if (!title || !goal) {
    return { text: "Both title and goal are required to run a sandbox job." };
  }

  const skills = cleanSkillList(input.skills);
  const libraryAssetIds = cleanIntIds(input.libraryAssetIds);
  const sourceFolder =
    typeof input.sourceFolder === "string" && input.sourceFolder.trim()
      ? input.sourceFolder.trim().slice(0, 80)
      : undefined;
  const libraryFilenames = cleanFilenames(input.libraryFilenames);
  const projectIdRaw = Number(input.projectId);
  const projectId =
    Number.isInteger(projectIdRaw) && projectIdRaw > 0 ? projectIdRaw : undefined;
  const saveToLibrary = input.saveToLibrary !== false;
  const libraryFolder =
    typeof input.libraryFolder === "string" && input.libraryFolder.trim()
      ? input.libraryFolder.trim().slice(0, 80)
      : "Adonis Exports";

  const outcome = await runSandboxTask(
    {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      agentKey: ctx.agentKey ?? "orchestrator",
      model: ctx.callerModel || MODELS.sonnet,
      title,
      goal,
      skills,
      libraryAssetIds,
      sourceFolder,
      libraryFilenames,
      projectId,
      saveToLibrary,
      libraryFolder,
    },
    { ...deps, onProgress: deps.onProgress ?? ctx.onProgress },
  );

  const lines: string[] = [];
  if (outcome.ok) {
    lines.push(outcome.summary);
  } else {
    lines.push(`Could not finish "${title}": ${outcome.error ?? outcome.summary}`);
  }

  if (outcome.exportedFiles.length > 0) {
    lines.push("");
    lines.push("Ready to download:");
    for (const f of outcome.exportedFiles) {
      const sizeMb = f.sizeBytes >= 1024 * 1024
        ? `${(f.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
        : `${(f.sizeBytes / 1024).toFixed(1)} KB`;
      const libPart = f.libraryAssetId
        ? ` — saved to Media Library (${f.libraryFolderName})`
        : "";
      lines.push(`- ${f.label} (${sizeMb})${libPart}`);
    }
  }

  return {
    text: lines.join("\n"),
    ...(outcome.artifacts.length === 1 ? { artifact: outcome.artifacts[0] } : {}),
    ...(outcome.artifacts.length > 0 ? { artifacts: outcome.artifacts } : {}),
  };
}

export const SANDBOX_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "list_sandbox_skills",
    description:
      "List the tools, runtimes, and pre-installed skills available inside Adonis's isolated E2B cloud microVM sandbox (HyperFrames HTML/GSAP video rendering, Remotion, FFmpeg, FFmpeg keyframe video analysis, Playwright headless Chromium browser, Node/TypeScript, and Python). Call this before proposing a sandbox job when you need to confirm capabilities.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    category: "general",
    stepLabel: "Checking sandbox capabilities",
    run: () => listSandboxSkillsTool(),
  }),

  defineTool({
    name: "run_sandbox_task",
    description:
      "Run an autonomous job inside an isolated, ephemeral E2B Linux microVM (terminal, filesystem, Node/TypeScript, Python, FFmpeg, Playwright Chromium, HyperFrames, Remotion, and pre-installed video skills). Stages this business's brand kit and any requested Media Library assets or video project clips into /workspace/input/, executes the brief end to end, visually inspects rendered frames/screenshots, saves finished files into the studio's Media Library + chat downloads, and destroys the VM. Use for custom animated motion graphics from scratch (HyperFrames/Remotion), visual video analysis, batch FFmpeg splitting/reframing, live Playwright website screenshots/audits, or Python charts/PDFs. Requires one Approve click.",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "Short human title for the Approve card (e.g. 'Render 15s Christmas voucher motion reel').",
        },
        goal: {
          type: "string",
          description:
            "Detailed creative or technical brief: exact dimensions/aspect ratio, target length, copy/messaging, URLs to inspect, or analysis questions.",
        },
        skills: {
          type: "array",
          items: {
            type: "string",
            enum: SANDBOX_SKILLS.map((s) => s.name),
          },
          description: "Optional sandbox skills to load first from /skills/ (e.g. ['hyperframes'] or ['ffmpeg-analyse-video']).",
        },
        libraryAssetIds: {
          type: "array",
          items: { type: "integer" },
          description: "Optional Media Library asset IDs (max 12, returned by list_video_library_clips or chat attachments) to stage into /workspace/input/.",
        },
        sourceFolder: {
          type: "string",
          description: "Optional Media Library folder/category name (e.g. 'Infrared', 'HBOT', 'Massage') to automatically stage up to 12 studio clips into /workspace/input/ — easiest way to stage a whole B-roll folder.",
        },
        libraryFilenames: {
          type: "array",
          items: { type: "string" },
          description: "Optional explicit Media Library filenames (from list_video_library_clips) to stage into /workspace/input/.",
        },
        projectId: {
          type: "integer",
          description: "Optional Content Studio video project ID to stage its main clip, B-roll clips, and transcript into /workspace/input/project/.",
        },
        saveToLibrary: {
          type: "boolean",
          description: "Whether to also save exported media/documents into this business's Media Library (default true).",
        },
        libraryFolder: {
          type: "string",
          description: "Target Media Library folder name for exported files (default 'Adonis Exports').",
        },
      },
      required: ["title", "goal"],
    },
    category: "content",
    stepLabel: "Building video & media",
    write: {
      label: "Create video or media",
      chatOnly: true,
      summarize: ({ v, input }) => {
        const title = v("title") || "Create custom media";
        const skills = cleanSkillList(input.skills);
        const ids = cleanIntIds(input.libraryAssetIds);
        const files = cleanFilenames(input.libraryFilenames);
        const folder = v("sourceFolder");
        const proj = Number(input.projectId);
        const extras: string[] = [];
        if (folder) extras.push(`folder: ${folder}`);
        if (skills.length > 0) extras.push(`skills: ${skills.join(", ")}`);
        if (ids.length > 0) extras.push(`${ids.length} library file${ids.length === 1 ? "" : "s"}`);
        else if (files.length > 0) extras.push(`${files.length} library file${files.length === 1 ? "" : "s"}`);
        if (Number.isInteger(proj) && proj > 0) extras.push(`video project #${proj}`);
        return extras.length > 0 ? `${title} (${extras.join("; ")})` : title;
      },
    },
    run: (ctx, input) => runSandboxTaskTool(ctx, input),
  }),
];
