import "server-only";

import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { getProvider, type ModelProvider, type NeutralMessage } from "@/lib/ai/providers";
import { assertAiAllowed, meterAndCharge, meterAndChargeFlat } from "@/lib/ai/usage";

import { createE2bSandboxFactory } from "./e2bClient";
import { exportSandboxFile } from "./export";
import { normalizeSandboxPath } from "./paths";
import { SANDBOX_SKILLS } from "./skillsCatalog";
import { stageTenantWorkspace } from "./staging";
import type {
  SandboxExportedFile,
  SandboxFactory,
  SandboxHandle,
  SandboxTaskInput,
  SandboxTaskOutcome,
  StagedFileRecord,
} from "./types";

const DEFAULT_MAX_TURNS = 45;
const DEFAULT_DEADLINE_MS = 12 * 60 * 1000; // 12 minutes
const DEFAULT_CMD_TIMEOUT_SEC = 120;
const MIN_CMD_TIMEOUT_SEC = 5;
const MAX_CMD_TIMEOUT_SEC = 300;
const MAX_CMD_OUTPUT_CHARS = 16_000;
const MAX_READ_FILE_CHARS = 32_000;
const MAX_VISION_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

const READ_ALLOWED_ROOTS = ["/workspace", "/skills", "/opt/templates"] as const;
const WRITE_ALLOWED_ROOTS = ["/workspace"] as const;

const VISION_MIMES: Record<string, "image/png" | "image/jpeg" | "image/webp" | "image/gif"> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export type ImageInspector = (args: {
  tenantId: number;
  agentKey: string;
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  question: string;
}) => Promise<string>;

export interface RunSandboxTaskDeps {
  sandboxFactory?: SandboxFactory;
  provider?: ModelProvider;
  inspectImage?: ImageInspector;
  maxTurns?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  /** Optional plain-English live progress callback for the Adonis chat steps panel. */
  onProgress?: (label: string) => void;
  /** Testing seam: skip DB staging when a test only verifies the inner loop. */
  stageWorkspace?: typeof stageTenantWorkspace;
  /** Testing seam: skip billing/metering in pure unit tests if desired. */
  skipBilling?: boolean;
}

export function truncateOutput(raw: string, limit = MAX_CMD_OUTPUT_CHARS): string {
  if (raw.length <= limit) return raw;
  const headLen = Math.floor(limit * 0.35);
  const tailLen = limit - headLen - 64;
  const omitted = raw.length - headLen - tailLen;
  return `${raw.slice(0, headLen)}\n\n... [${omitted} chars truncated] ...\n\n${raw.slice(-tailLen)}`;
}

async function defaultInspectImage(args: {
  tenantId: number;
  agentKey: string;
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  question: string;
}): Promise<string> {
  const visionModel = MODELS.sonnet;
  const res = await meteredCreate(
    { tenantId: args.tenantId, agentKey: args.agentKey },
    () => ({
      model: visionModel,
      max_tokens: 900,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: args.mimeType,
                data: Buffer.from(args.bytes).toString("base64"),
              },
            },
            {
              type: "text",
              text:
                args.question.trim() ||
                "Inspect this rendered frame or screenshot critically. Report layout, typography readability, contrast, clipping/overlap issues, brand alignment, and any concrete defects to fix.",
            },
          ],
        },
      ],
    }),
  );

  const text = res.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  return text || "(Vision check returned no text.)";
}

const INNER_TOOLS: Anthropic.Tool[] = [
  {
    name: "sandbox_bash",
    description:
      "Execute a shell command inside the isolated Linux microVM (default cwd /workspace). Use for ffmpeg, HyperFrames, Remotion, Playwright/Chromium, Node/TypeScript, Python, and file processing.",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run via bash." },
        cwd: {
          type: "string",
          description: "Working directory inside /workspace (defaults to /workspace).",
        },
        timeoutSec: {
          type: "integer",
          description: "Command timeout in seconds (5-300, default 120).",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "sandbox_read_file",
    description:
      "Read a UTF-8 text file under /workspace, /skills, or /opt/templates. Use this to read /skills/<name>/SKILL.md, /workspace/brand/brand.json, /workspace/input/MANIFEST.json, or generated code.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path inside /workspace, /skills, or /opt/templates." },
        startLine: { type: "integer", description: "Optional 1-based start line." },
        endLine: { type: "integer", description: "Optional 1-based inclusive end line." },
      },
      required: ["path"],
    },
  },
  {
    name: "sandbox_write_file",
    description:
      "Create or overwrite a UTF-8 text file strictly inside /workspace (parent directories are created automatically).",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Destination path inside /workspace." },
        content: { type: "string", description: "Full file contents to write." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "sandbox_list_files",
    description:
      "List files and directories under /workspace, /skills, or /opt/templates.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path (defaults to /workspace)." },
      },
    },
  },
  {
    name: "sandbox_inspect_image",
    description:
      "Inspect a PNG, JPG, WebP, or GIF image inside /workspace using vision (e.g. rendered video frames, Playwright screenshots, charts, or thumbnails) to visually verify quality before exporting.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Image path inside /workspace." },
        question: {
          type: "string",
          description: "Optional specific visual QA question to evaluate on this image.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "sandbox_export_file",
    description:
      "Export a finished deliverable from /workspace (such as /workspace/out/reel.mp4, .png, .pdf, .csv, .xlsx, .html, .zip) back to the studio's Media Library and attach a download card in Adonis Chat.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Source file path inside /workspace." },
        filename: {
          type: "string",
          description: "Optional clean output filename (defaults to source basename).",
        },
        label: {
          type: "string",
          description: "Short human label shown on the chat download card and Media Library item.",
        },
      },
      required: ["path"],
    },
  },
];

function buildInnerSystemPrompt(input: SandboxTaskInput, staged: StagedFileRecord[]): string {
  const skillHints = (input.skills ?? []).filter(Boolean);
  const skillList = SANDBOX_SKILLS.map((s) => `- ${s.name}: ${s.path}`).join("\n");

  return [
    "You are Adonis Sandbox Studio running inside an isolated, ephemeral E2B Linux microVM.",
    "Complete the requested job thoroughly, verify outputs visually or programmatically, export every finished deliverable with sandbox_export_file, and finish with a crisp summary.",
    "",
    "Workspace layout:",
    "- /workspace/brand/brand.json: this business's name, tagline, website, venue type, hex colours, fonts, and logo path (if present).",
    "- /workspace/input/MANIFEST.json: exact list of staged input files from the studio's Media Library or video project.",
    "- /workspace/out/: write final deliverables here before calling sandbox_export_file.",
    "- /opt/templates/hyperframes & /opt/templates/remotion: pre-installed project templates (copy into /workspace/work/ rather than reinstalling node_modules from scratch).",
    "- /skills/: pre-baked playbooks (read-only):",
    skillList,
    "",
    "Strict engineering & speed rules:",
    "1. Brand details and staged files are listed in the initial prompt (and also saved in /workspace/brand/brand.json and /workspace/input/MANIFEST.json) — do NOT waste turns re-reading them unless you need extra fields.",
    skillHints.length > 0
      ? `2. Read these requested skills FIRST before building: ${skillHints.map((s) => `/skills/${s}/SKILL.md`).join(", ")} (batch ALL reads in parallel in a single turn).`
      : "2. If a task involves HyperFrames, Remotion, FFmpeg, or video analysis, read the matching /skills/<name>/SKILL.md first.",
    "3. Source footage review in ONE pass: in ONE bash command, probe all staged clips AND extract 1 mid-frame thumbnail per clip into ONE combined contact sheet (/workspace/work/source_sheet.jpg, tiled grid with clip filenames drawn on each tile). Call sandbox_inspect_image ONCE on that sheet to pick the strongest shots and reject blurry/blocked ones — never inspect raw clips one by one.",
    "4. Fast parallel clip prep: when trimming, cropping, or grading multiple B-roll clips with ffmpeg, run them in parallel (e.g. `xargs -P 4` or background subshells + `wait`) using `-preset veryfast` into short 3–5s segments rather than encoding 9 clips sequentially.",
    "5. Pre-render visual QA BEFORE full MP4 encode (avoid rendering twice!): for HyperFrames / Remotion / HTML videos, first run `node /skills/hyperframes/scripts/plugin-cli.mjs check --json` (or `hyperframes check --json`) and fix any errors. Then capture 4–6 keyframe still PNGs (hook, middle lines, end card) directly from the HTML/composition via `hyperframes snapshot` or headless Playwright, stitch them into ONE contact sheet (/workspace/work/preview_sheet.png), and call sandbox_inspect_image ONCE to catch contrast, safe-zone, or clipping issues BEFORE running the slow full-res MP4 render.",
    "6. Render the final 1080×1920 MP4 ONCE: after preview stills pass, run the final render ONCE, verify duration/resolution/audio with a 1-second `ffprobe`, and immediately call sandbox_export_file. Do NOT re-render the entire MP4 for minor polish tweaks — only re-render if `ffprobe` fails or there is a critical visual defect.",
    "7. Never invent prices, medical claims, cures, or fake testimonials. Use real brand identity and real staged assets.",
    "8. MANDATORY: Always call sandbox_export_file for every finished deliverable (e.g. /workspace/out/reel.mp4) BEFORE ending. Anything left only in /workspace is deleted when the workspace closes.",
    "9. Keep your final summary concise, plain-English, and factual (no internal /workspace paths or technical jargon): describe what was built, resolution/duration, and any caveats.",
    "",
    `Staged files count: ${staged.length}.`,
  ].join("\n");
}

function clampTimeoutSec(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_CMD_TIMEOUT_SEC;
  return Math.max(MIN_CMD_TIMEOUT_SEC, Math.min(MAX_CMD_TIMEOUT_SEC, Math.floor(n)));
}

/**
 * Boot an isolated E2B microVM, stage tenant inputs, run the autonomous inner
 * agent loop, export finished deliverables, and unconditionally destroy the VM.
 */
export async function runSandboxTask(
  input: SandboxTaskInput,
  deps: RunSandboxTaskDeps = {},
): Promise<SandboxTaskOutcome> {
  const agentKey = input.agentKey ?? "orchestrator";
  const maxTurns = deps.maxTurns ?? DEFAULT_MAX_TURNS;
  const deadlineMs = deps.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const sandboxFactory = deps.sandboxFactory ?? createE2bSandboxFactory();
  const stageFn = deps.stageWorkspace ?? stageTenantWorkspace;
  const inspectImageFn = deps.inspectImage ?? defaultInspectImage;

  if (!deps.skipBilling) {
    assertAiAllowed(input.tenantId);
  }

  let sandbox: SandboxHandle | null = null;
  let sandboxStartedAt: number | null = null;
  let stagedFiles: StagedFileRecord[] = [];
  const exportedFiles: SandboxExportedFile[] = [];
  let turnsUsed = 0;

  let lastProgress = "";
  const emitProgress = (label: string) => {
    const clean = label.trim();
    if (!clean || clean === lastProgress) return;
    lastProgress = clean;
    try {
      deps.onProgress?.(clean);
    } catch {
      // Progress reporting is best-effort; never interrupt the build.
    }
  };

  try {
    emitProgress("Preparing workspace");
    sandbox = await sandboxFactory({ timeoutMs: deadlineMs });
    sandboxStartedAt = Date.now();
    await sandbox.runCommand("mkdir -p /workspace/out /workspace/work", {
      cwd: "/workspace",
      timeoutMs: 15_000,
    });

    const hasMediaInputs =
      Boolean(input.sourceFolder?.trim()) ||
      Boolean(input.libraryAssetIds?.length) ||
      Boolean(input.libraryFilenames?.length) ||
      Boolean(input.projectId);
    if (hasMediaInputs) {
      emitProgress("Loading your studio footage");
    }

    const staged = await stageFn(sandbox, {
      tenantId: input.tenantId,
      libraryAssetIds: input.libraryAssetIds,
      sourceFolder: input.sourceFolder,
      libraryFilenames: input.libraryFilenames,
      projectId: input.projectId,
    });
    stagedFiles = staged.stagedFiles;

    const provider = deps.provider ?? getProvider(input.model);
    const system = buildInnerSystemPrompt(input, stagedFiles);
    const stagedList = stagedFiles
      .filter((f) => f.source !== "brand")
      .map(
        (f) =>
          `- ${f.sandboxPath} (${f.label || f.originalName}, ${(f.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`,
      )
      .join("\n");
    const brandBlock = [
      "Staged brand summary (full details in /workspace/brand/brand.json):",
      `- Business: ${staged.brandSummary.businessName}`,
      `- Colours: background ${staged.brandSummary.bg}, accent ${staged.brandSummary.accent}`,
      `- Fonts: heading ${staged.brandSummary.headingFont}, body ${staged.brandSummary.bodyFont}`,
      `- Logo: ${staged.brandSummary.logoSandboxPath ?? "(none)"}`,
    ].join("\n");
    const mediaBlock = stagedList
      ? `Staged media files (ready to use immediately):\n${stagedList}`
      : "Staged media files: none.";
    const warningBlock =
      staged.warnings.length > 0
        ? `\n\nStaging notes:\n${staged.warnings.map((w) => `- ${w}`).join("\n")}`
        : "";
    const initialUserMsg = [
      `Task: ${input.title}`,
      "",
      input.goal,
      "",
      brandBlock,
      "",
      mediaBlock,
      warningBlock,
    ]
      .join("\n")
      .trim();

    const messages: NeutralMessage[] = [{ role: "user", content: initialUserMsg }];
    const deadlineAt = Date.now() + deadlineMs;
    let finalText = "";
    let timedOut = false;
    let endedNaturally = false;

    for (let turn = 0; turn < maxTurns; turn++) {
      if (deps.signal?.aborted) {
        finalText = finalText || "Sandbox task was stopped before finishing.";
        break;
      }
      if (Date.now() > deadlineAt) {
        timedOut = true;
        break;
      }
      if (!deps.skipBilling && turn > 0) {
        assertAiAllowed(input.tenantId);
      }

      turnsUsed = turn + 1;
      const r = await provider.streamTurn({
        model: input.model,
        system,
        tools: INNER_TOOLS,
        messages,
        maxTokens: 16_000,
      });

      if (!deps.skipBilling) {
        meterAndCharge(input.tenantId, agentKey, input.model, r.usage);
      }

      messages.push({
        role: "assistant",
        content: r.text,
        toolCalls: r.toolCalls,
        providerRaw: r.assistantRaw,
      });
      if (r.text.trim()) {
        finalText = r.text.trim();
      }

      if (r.stopReason !== "tool_use" || r.toolCalls.length === 0) {
        endedNaturally = true;
        break;
      }

      const toolResults: { toolCallId: string; content: string }[] = [];

      for (const call of r.toolCalls) {
        if (Date.now() > deadlineAt) {
          timedOut = true;
          toolResults.push({
            toolCallId: call.id,
            content: "Error: sandbox job deadline reached.",
          });
          continue;
        }

        const progressStep = progressLabelForInnerTool(call.name, call.input);
        if (progressStep) emitProgress(progressStep);

        const resultText = await executeInnerTool(call.name, call.input, {
          sandbox,
          input,
          agentKey,
          exportedFiles,
          inspectImageFn,
        });
        toolResults.push({ toolCallId: call.id, content: resultText });
      }

      const turnsLeft = maxTurns - turnsUsed;
      if (exportedFiles.length === 0 && toolResults.length > 0) {
        if (turnsLeft === 6) {
          toolResults[toolResults.length - 1]!.content +=
            "\n\n[Budget notice: 6 turns remaining. Finish rendering and call sandbox_export_file soon so your deliverable is saved.]";
        } else if (turnsLeft === 2) {
          toolResults[toolResults.length - 1]!.content +=
            "\n\n[FINAL WARNING: 2 turns left. Render immediately if needed and call sandbox_export_file RIGHT NOW before the session ends.]";
        }
      }

      messages.push({ role: "user", content: "", toolResults });
      if (timedOut) break;
    }

    if (timedOut) {
      return {
        ok: exportedFiles.length > 0,
        sandboxId: sandbox.sandboxId,
        summary:
          exportedFiles.length > 0
            ? `Exported ${exportedFiles.length} file(s) before reaching the time limit.`
            : `The video job reached the ${Math.round(deadlineMs / 60_000)}-minute time limit before exporting.`,
        turnsUsed,
        stagedFiles,
        exportedFiles,
        artifacts: exportedFiles.map((e) => e.artifact),
        error: "Sandbox job timed out.",
      };
    }

    if (!endedNaturally && exportedFiles.length === 0) {
      return {
        ok: false,
        sandboxId: sandbox.sandboxId,
        summary: "The job ran out of steps before exporting a final file.",
        turnsUsed,
        stagedFiles,
        exportedFiles,
        artifacts: [],
        error: `Reached the ${maxTurns}-step limit without exporting a file.`,
      };
    }

    return {
      ok: true,
      sandboxId: sandbox.sandboxId,
      summary:
        finalText ||
        (exportedFiles.length > 0
          ? `Finished and exported ${exportedFiles.length} file(s).`
          : "Finished."),
      turnsUsed,
      stagedFiles,
      exportedFiles,
      artifacts: exportedFiles.map((e) => e.artifact),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Task failed.";
    return {
      ok: false,
      sandboxId: sandbox?.sandboxId ?? null,
      summary: `Could not complete the task: ${message}`,
      turnsUsed,
      stagedFiles,
      exportedFiles,
      artifacts: exportedFiles.map((e) => e.artifact),
      error: message,
    };
  } finally {
    if (!deps.skipBilling && sandboxStartedAt !== null) {
      const elapsedMs = Math.max(0, Date.now() - sandboxStartedAt);
      const computeCents = Math.max(1, Math.ceil(elapsedMs / 60_000));
      try {
        meterAndChargeFlat(input.tenantId, agentKey, "e2b:sandbox", computeCents);
      } catch (meterErr) {
        console.error("[sandbox] failed to record E2B compute usage:", meterErr);
      }
    }
    if (sandbox) {
      try {
        await sandbox.kill();
      } catch (killErr) {
        console.error(`[sandbox] failed to kill sandbox ${sandbox.sandboxId}:`, killErr);
      }
    }
  }
}

/**
 * Map an internal workspace tool call to a crisp, plain-English milestone shown
 * live in the Adonis chat steps panel (never exposing shell/VM plumbing).
 */
export function progressLabelForInnerTool(
  name: string,
  rawInput: Record<string, unknown>,
): string | null {
  switch (name) {
    case "sandbox_read_file": {
      const target = typeof rawInput.path === "string" ? rawInput.path : "";
      if (target.startsWith("/skills/")) return "Reviewing design & video specs";
      return null;
    }
    case "sandbox_write_file":
      return "Designing scenes & motion";
    case "sandbox_inspect_image":
      return "Checking layout & visual quality";
    case "sandbox_export_file":
      return "Saving to Media Library";
    case "sandbox_bash": {
      const cmd = typeof rawInput.command === "string" ? rawInput.command : "";
      if (/\b(?:hyperframes|remotion)\b[\s\S]*\brender\b|\bplugin-cli\.mjs\s+render\b/i.test(cmd)) {
        return "Rendering final video";
      }
      if (/\b(?:snapshot|screenshot|playwright|check\s+--json)\b/i.test(cmd)) {
        return "Capturing preview frames";
      }
      if (/\b(?:ffprobe|montage|source_sheet|contact)\b/i.test(cmd)) {
        return "Reviewing your footage";
      }
      if (/\bffmpeg\b/i.test(cmd)) {
        return "Processing video & audio clips";
      }
      return null;
    }
    default:
      return null;
  }
}

async function executeInnerTool(
  name: string,
  rawInput: Record<string, unknown>,
  ctx: {
    sandbox: SandboxHandle;
    input: SandboxTaskInput;
    agentKey: string;
    exportedFiles: SandboxExportedFile[];
    inspectImageFn: ImageInspector;
  },
): Promise<string> {
  try {
    switch (name) {
      case "sandbox_bash": {
        const command = typeof rawInput.command === "string" ? rawInput.command.trim() : "";
        if (!command) return "Error: command is required.";
        const cwd =
          typeof rawInput.cwd === "string" && rawInput.cwd.trim()
            ? normalizeSandboxPath(rawInput.cwd, WRITE_ALLOWED_ROOTS)
            : "/workspace";
        const timeoutMs = clampTimeoutSec(rawInput.timeoutSec) * 1000;
        const res = await ctx.sandbox.runCommand(command, { cwd, timeoutMs });
        const stdout = truncateOutput(res.stdout);
        const stderr = truncateOutput(res.stderr);
        const parts = [`exit_code: ${res.exitCode}`];
        if (stdout) parts.push(`stdout:\n${stdout}`);
        if (stderr) parts.push(`stderr:\n${stderr}`);
        return parts.join("\n\n");
      }

      case "sandbox_read_file": {
        const target = normalizeSandboxPath(String(rawInput.path ?? ""), READ_ALLOWED_ROOTS);
        const text = await ctx.sandbox.readFile(target);
        const lines = text.split("\n");
        const start = Number.isInteger(Number(rawInput.startLine))
          ? Math.max(1, Number(rawInput.startLine))
          : 1;
        const end = Number.isInteger(Number(rawInput.endLine))
          ? Math.min(lines.length, Number(rawInput.endLine))
          : lines.length;
        const slice = lines.slice(start - 1, end).join("\n");
        if (slice.length > MAX_READ_FILE_CHARS) {
          return (
            slice.slice(0, MAX_READ_FILE_CHARS) +
            `\n\n[Truncated at ${MAX_READ_FILE_CHARS} chars; file has ${lines.length} total lines. Pass startLine/endLine to read further.]`
          );
        }
        return slice || "(empty file)";
      }

      case "sandbox_write_file": {
        const target = normalizeSandboxPath(String(rawInput.path ?? ""), WRITE_ALLOWED_ROOTS);
        const content = typeof rawInput.content === "string" ? rawInput.content : "";
        await ctx.sandbox.writeFile(target, content);
        return `Wrote ${Buffer.byteLength(content, "utf8")} bytes to ${target}.`;
      }

      case "sandbox_list_files": {
        const dir =
          typeof rawInput.path === "string" && rawInput.path.trim()
            ? normalizeSandboxPath(rawInput.path, READ_ALLOWED_ROOTS)
            : "/workspace";
        const entries = await ctx.sandbox.listFiles(dir);
        if (entries.length === 0) return `(empty directory: ${dir})`;
        return entries
          .slice(0, 200)
          .map((e) => `${e.type === "dir" ? "[dir]" : "[file]"} ${e.path}${e.size != null ? ` (${e.size} B)` : ""}`)
          .join("\n");
      }

      case "sandbox_inspect_image": {
        const target = normalizeSandboxPath(String(rawInput.path ?? ""), WRITE_ALLOWED_ROOTS);
        const ext = path.posix.extname(target).toLowerCase();
        const mimeType = VISION_MIMES[ext];
        if (!mimeType) {
          return `Error: unsupported image extension "${ext}". Supported: .png, .jpg, .jpeg, .webp, .gif.`;
        }
        const bytes = await ctx.sandbox.readFileBytes(target);
        if (bytes.byteLength === 0) return `Error: image "${target}" is empty.`;
        if (bytes.byteLength > MAX_VISION_IMAGE_BYTES) {
          return `Error: image "${target}" is ${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB (max 8 MB for inspection; resize with ffmpeg/pillow first).`;
        }
        const question = typeof rawInput.question === "string" ? rawInput.question : "";
        return await ctx.inspectImageFn({
          tenantId: ctx.input.tenantId,
          agentKey: ctx.agentKey,
          bytes,
          mimeType,
          question,
        });
      }

      case "sandbox_export_file": {
        const exported = await exportSandboxFile(ctx.sandbox, {
          tenantId: ctx.input.tenantId,
          sandboxPath: String(rawInput.path ?? ""),
          filename: typeof rawInput.filename === "string" ? rawInput.filename : undefined,
          label: typeof rawInput.label === "string" ? rawInput.label : undefined,
          saveToLibrary: ctx.input.saveToLibrary,
          libraryFolder: ctx.input.libraryFolder,
          existingExportCount: ctx.exportedFiles.length,
        });
        ctx.exportedFiles.push(exported);
        const libNote = exported.libraryAssetId
          ? ` Saved to Media Library folder "${exported.libraryFolderName}" as asset #${exported.libraryAssetId}.`
          : "";
        return `Exported "${exported.filename}" (${(exported.sizeBytes / 1024).toFixed(1)} KB, ${exported.mimeType}). Download URL: ${exported.artifact.url}.${libNote}`;
      }

      default:
        return `Error: unknown sandbox tool "${name}".`;
    }
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}
