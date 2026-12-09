# Adonis E2B Studio Sandbox — Design Spec

Date: 2026-12-09
Status: Draft for review

## 1. Goal

Give Adonis (the single operator-facing agent at `/adonis`) a real, isolated Linux execution environment — terminal (`bash`), writable filesystem, Node 22 + TypeScript compiler, Python 3, `ffmpeg`/`ffprobe`, headless Chromium + Playwright, HyperFrames, Remotion, and pre-installed `skills.sh` skills — powered by **E2B Firecracker microVMs**, without putting shell execution, compilers, or Chromium inside the production `clientflow` Railway container.

## 2. Non-Goals

- Never execute shell commands, compilers, or headless Chromium inside the live `clientflow` production container.
- Never pass production secrets (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `STRIPE_SECRET_KEY`, `E2B_API_KEY`, database credentials) or other tenants' files into an E2B microVM.
- Never replace Content Studio's fast talking-head + B-roll editor (`/content-studio/videos`); the sandbox complements it for custom motion graphics from scratch, deep visual video analysis, FFmpeg batch utilities, Playwright browser audits/screenshots, and Python/Node data & document generation.
- Never build a raw terminal UI for end-users in this phase; the operator interacts through Adonis Chat with a single Approve card per sandbox job.

## 3. Architecture Overview

```
Operator (/adonis chat)
  |
  | 1. Asks Adonis to build motion-graphics reel, analyse video,
  |    audit a site, split clips, or generate a report/PDF
  v
Adonis outer turn (runAgentTurn in conversation.ts)
  |  - Reads studio context, library clips, or list_sandbox_skills
  |  - Proposes ONE Approve card: run_sandbox_task (write, chatOnly: true)
  v
Operator clicks Approve
  |
  v
Detached server execution (tools.sandbox.ts -> runSandboxTask)
  |  1. Verifies sandboxEnabled(tenantId) + E2B_API_KEY
  |  2. Boots E2B Firecracker microVM from template `adonis-studio`
  |  3. Stages ONLY this tenant's requested inputs into /workspace/input/
  |     and tenant brand snapshot into /workspace/brand/
  |  4. Runs inner autonomous agent loop (sandboxRunner.ts, max 25 turns)
  |     - Model runs on Adonis server via getProvider(model) + meterAndCharge
  |     - Calls 6 sandbox-local tools over E2B SDK:
  |         sandbox_bash, sandbox_read_file, sandbox_write_file,
  |         sandbox_list_files, sandbox_inspect_image, sandbox_export_file
  |     - Reads /skills/<name>/SKILL.md verbatim as needed
  |  5. Exported files (<= 150 MB each, <= 10 files) saved to:
  |     - Studio Media Library (images/videos/PDFs/docs -> target folder)
  |     - Temporary chat download cards (saveDownload -> ToolArtifact[])
  |  6. `finally`: always calls sandbox.kill()
  v
Adonis replies in chat with summary, Media Library links, and download cards
```

### Why Server-Driven Inner Loop (Zero Keys in VM)

The LLM calls happen on the Adonis server using the studio's existing `getProvider(model)` and `meterAndCharge` usage billing, and only tool invocations cross into the E2B microVM over E2B's control API. As a result:

- Zero API keys or production credentials exist inside the microVM.
- Even if a scraped webpage attempts prompt injection, the microVM cannot read Railway env vars, other tenants' SQLite databases, or send emails/charges.
- Token usage is metered accurately under the tenant's existing AI allowance/credits.
- Multi-provider model choices (`claude-*` or `openrouter:*`) work automatically.

## 4. Custom E2B Template (`sandbox/e2b/`)

Version-controlled in this repository under `sandbox/e2b/`:

- `sandbox/e2b/e2b.Dockerfile` — Container definition for template `adonis-studio` (4 vCPU, 4096 MB RAM):
  - Base: `node:22-bookworm`
  - System packages: `ffmpeg`, `git`, `curl`, `jq`, `ca-certificates`, `python3`, `python3-pip`, `python3-venv`, `fonts-liberation`, `fonts-dejavu-core`, `fonts-noto-color-emoji`, and Playwright Chromium runtime libraries.
  - Python venv (`/opt/venv`): `pandas`, `pillow`, `matplotlib`, `pypdf`, `openpyxl`, `reportlab`.
  - Global / pre-cached Node tools: `typescript`, `tsx`, `playwright` + Chromium browser binary (`npx playwright install chromium --with-deps`), `hyperframes` (installed globally `npm i -g hyperframes` + pre-warmed launcher via `/skills/hyperframes/scripts/plugin-cli.mjs`), and a pre-installed starter workspace at `/opt/templates/remotion` (with `remotion`, `@remotion/cli`, `@remotion/captions`, `react`, `react-dom`, `tailwindcss`) and `/opt/templates/hyperframes` so renders execute immediately without per-job `npm install` latency.
  - Pre-baked skills at `/skills/`:
    - `hyperframes`
    - `remotion-best-practices`
    - `remotion-render`
    - `remotion-captions`
    - `video-editing`
    - `ffmpeg`
    - `ffmpeg-analyse-video`
    - Generated `/skills/INDEX.md` catalog listing each skill's name, path, and trigger summary.
- `sandbox/e2b/sync-skills.mjs` — Copies/updates `skills.sh` skill folders into `sandbox/e2b/skills/` and regenerates `INDEX.md` so adding any future `skills.sh` skill is a single command before rebuilding the template.
- `sandbox/e2b/build-template.mjs` — Builds and publishes the template to E2B using `E2B_API_KEY` (alias `adonis-studio`, configurable via `E2B_TEMPLATE_ID` env var).

## 5. Feature Flag & Access Control

- Add `{ key: "adonis_sandbox", label: "Adonis Sandbox Studio", blurb: "Isolated cloud microVM with terminal, browser, FFmpeg, HyperFrames, Remotion, and Python for custom motion graphics and automation.", paths: [] }` to `MODULE_CATALOG` in `app/src/lib/features.ts` (absent `defaultRollout` -> ON for all studios by default, toggleable off per studio in Admin console, matching `adonis_map`).
- Add `app/src/lib/features.test.ts` allowance for `adonis_sandbox` as a zero-page module alongside `adonis_map`.
- Create `app/src/lib/sandbox/access.ts`:
  - `sandboxConfigured()`: returns `Boolean(process.env.E2B_API_KEY?.trim())`.
  - `sandboxEnabled(tenantId)`: fails closed; returns `sandboxConfigured() && isModuleOn(getFeatureFlagsForTenant(tenantId), "adonis_sandbox")`.
- Update `app/src/lib/agents/chatAgent.ts`: filter out `SANDBOX_TOOL_SET` tools when `!sandboxEnabled(tenantId)`, mirroring `mapEnabled` / `MAP_TOOL_SET`.
- Operators can still switch sandbox tools off per agent under `/agents/[key]` via existing `disabledTools`.

## 6. Outer Adonis Chat Tools (`app/src/lib/agents/tools.sandbox.ts`)

Registered in `TOOL_DEFINITIONS` (`app/src/lib/assistant/tools.ts`, golden fixture updated in `toolsRegistry.golden.json`):

### 6.1 `list_sandbox_skills` (READ)
- Category: `general`
- Step label: `"Checking sandbox capabilities"`
- Returns the catalog of pre-installed sandbox skills and runtimes (HyperFrames, Remotion, FFmpeg, FFmpeg video analysis, Playwright Chromium, Node/TypeScript, Python data/PDF tools) plus when to use `run_sandbox_task` vs Content Studio Videos.

### 6.2 `run_sandbox_task` (WRITE, `chatOnly: true`)
- Category: `content`
- Step label: `"Running sandbox job"`
- Write card label: `"Run sandbox task"`
- `chatOnly: true` so it always runs detached via `conversation.ts` (never truncated by an HTTP route timeout).
- Input schema:
  - `title` (required string, max 120 chars): short human title shown on the Approve card (e.g. `"Render 15s Christmas voucher motion reel"`).
  - `goal` (required string, max 4000 chars): exact creative/technical brief, dimensions, duration, copy, URLs, or analysis instructions.
  - `skills` (optional string[]): names of `/skills/` playbooks the inner agent should read first (e.g. `["hyperframes"]`, `["ffmpeg-analyse-video"]`, `["remotion-best-practices", "remotion-render"]`).
  - `libraryAssetIds` (optional integer[], max 12): Media Library asset IDs belonging to the current tenant to stage into `/workspace/input/`.
  - `projectId` (optional integer): Content Studio video project ID belonging to the current tenant; stages its main clip, B-roll clips, and `transcript.json` into `/workspace/input/project/`.
  - `saveToLibrary` (optional boolean, default `true`): save exported video/image/document files into the tenant's Media Library.
  - `libraryFolder` (optional string, default `"Sandbox Exports"`): target Media Library folder name (created automatically if absent when `saveToLibrary` is true).
- Approve card summary: concise 1-line description naming `title`, staged asset count (if any), skills requested, and target library folder.

## 7. Server Modules & Boundaries (`app/src/lib/sandbox/`)

Focused, independently testable modules:

1. `app/src/lib/sandbox/names.ts` (pure, zero runtime imports):
   - `SANDBOX_TOOL_NAMES` and `SANDBOX_TOOL_SET` for `chatAgent.ts` and registry tests.
2. `app/src/lib/sandbox/access.ts`:
   - `sandboxConfigured()`, `sandboxEnabled(tenantId)`.
3. `app/src/lib/sandbox/skillsCatalog.ts` (pure):
   - Canonical metadata list of pre-baked `/skills/` entries so `list_sandbox_skills` and the inner system prompt stay in sync without booting a microVM.
4. `app/src/lib/sandbox/types.ts`:
   - `SandboxHandle` interface (`sandboxId`, `runCommand`, `readFile`, `readFileBytes`, `writeFile`, `writeFileBytes`, `listFiles`, `kill`), `SandboxFactory`, `SandboxTaskInput`, `SandboxExportedFile`, `SandboxTaskOutcome`.
   - `SandboxHandle` is the dependency-injection seam: unit tests pass an in-memory fake sandbox without touching E2B.
5. `app/src/lib/sandbox/e2bClient.ts`:
   - Production `SandboxFactory` wrapping the official `e2b` JS SDK (`Sandbox.create(template, { apiKey, timeoutMs })`).
   - Configurable via `E2B_API_KEY` and optional `E2B_TEMPLATE_ID` (defaults to `"adonis-studio"`).
6. `app/src/lib/sandbox/staging.ts`:
   - Tenant-scoped staging helpers (called inside `runWithTenant(tenantId, ...)`):
     - Stages `/workspace/brand/brand.json` (business name, website URL, venue type, brand colours, font names) + logo file (if present on disk under tenant branding/library).
     - Stages validated `libraryAssetIds` (verified against current tenant's `image_library_assets` table) into `/workspace/input/<sanitized-name>` with total staged-input cap of 500 MB.
     - Stages validated `projectId` clips + `transcript.json` + `project.json` into `/workspace/input/project/`.
     - Writes `/workspace/input/MANIFEST.json` describing every staged file so the inner agent never guesses paths.
7. `app/src/lib/sandbox/export.ts`:
   - Validates exported sandbox path (must be inside `/workspace/`, rejects `..` traversal, enforces <= 150 MB per file and <= 10 exported files per task).
   - Reads bytes from sandbox, saves a chat download via `saveDownload(tenantId, filename, bytes)` (`ToolArtifact`).
   - When `saveToLibrary` is true and extension is a supported media/document type (`.mp4`, `.mov`, `.webm`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.pdf`, `.csv`, `.xlsx`, `.html`, `.zip`), persists into the tenant's Media Library under `libraryFolder` (finding or creating the folder via `library.ts` helpers) and returns the new `libraryAssetId`.
8. `app/src/lib/sandbox/runner.ts`:
   - Core inner autonomous loop (`runSandboxTask`):
     - Boots sandbox via `SandboxFactory`, stages inputs, runs inner LLM loop (`maxTurns = 25`, `maxTokens = 16000`, total deadline `10 minutes`) using `getProvider(model)` + `meterAndCharge`.
     - Exposes 6 sandbox-local tools to the inner model:
       - `sandbox_bash({ command, cwd?, timeoutSec? })` — runs shell command (default 120s, clamped to 300s), caps stdout/stderr returned to model (16 KB tail + head summary) to keep context clean.
       - `sandbox_read_file({ path, startLine?, endLine? })` — reads UTF-8 files under `/workspace/` or `/skills/` (read-only on `/skills/`).
       - `sandbox_write_file({ path, content })` — creates/overwrites text files under `/workspace/` only (blocks writes outside `/workspace/`).
       - `sandbox_list_files({ path? })` — lists files/sizes under `/workspace/` or `/skills/`.
       - `sandbox_inspect_image({ path, question? })` — reads a PNG/JPG/WebP screenshot or rendered video frame (<= 8 MB) from `/workspace/` and runs a metered vision check (via Anthropic Vision) so the agent visually verifies motion-graphics frames, captions, or browser screenshots before exporting.
       - `sandbox_export_file({ path, filename?, label? })` — exports finished artifact to Media Library + chat download card.
     - `finally`: unconditionally calls `sandbox.kill()` (swallowing secondary teardown errors and logging them) so no microVM ever leaks.

## 8. Built-In Adonis Skill & Playbook Wiring

- Add an on-demand built-in skill **`Sandbox Studio (Motion Graphics, Browser & Code)`** to `DEFAULT_SKILLS` in `app/src/lib/agents/defaultSkills.ts` explaining:
  - When to use Content Studio Videos (`create_video_project` / `edit_video_project`) vs `run_sandbox_task` (custom HTML/GSAP HyperFrames motion graphics, Remotion templates, visual keyframe analysis via `ffmpeg-analyse-video`, multi-clip FFmpeg splitting/reframing, Playwright website screenshots/audits, Python charts/PDFs/spreadsheets).
  - How to stage relevant studio library clips and brand assets via `libraryAssetIds` / `projectId`.
  - Quality rules: always inspect rendered frames/screenshots with `sandbox_inspect_image` before exporting; export finished deliverables with `sandbox_export_file`.
- Add one concise routing paragraph for `list_sandbox_skills` and `run_sandbox_task` to `ORCHESTRATOR_SPECIALIST.basePlaybook` in `app/src/lib/agents/specialists/orchestrator.ts`.

## 9. Guardrails, Cost & Error Handling

- **Timeouts:** Command timeout clamped to `5..300s` (default `120s`); sandbox lifetime `10 minutes` (auto-killed by both server `AbortController` and E2B's `timeoutMs`).
- **Turn & file caps:** Max `25` inner turns; max `12` staged input assets (500 MB total); max `10` exported files (`150 MB` each); stdout/stderr truncated cleanly so noisy FFmpeg/Chromium logs never blow out context.
- **Zero-key / offline safety:** If `E2B_API_KEY` is missing, `sandboxEnabled()` returns `false` so sandbox tools do not appear; if `run_sandbox_task` is invoked directly without a key, it returns a clear configuration error.
- **Error reporting:** Failed commands return exit code + last stderr lines to the inner agent so it can self-correct; unrecoverable sandbox failures return a clean summary of what succeeded and what failed rather than throwing uncaught errors into the chat thread.

## 10. Testing Strategy

All unit tests run deterministically with `npm test` (no live E2B calls required):

1. `app/src/lib/sandbox/access.test.ts` — Verifies fail-closed behaviour when `E2B_API_KEY` is unset, `adonis_sandbox` flag on/off per tenant, and `resolveChatAgent` tool filtering.
2. `app/src/lib/sandbox/export.test.ts` — Verifies path traversal rejection, file size cap, max export count cap, download store creation, and tenant-scoped Media Library saving into auto-created folders.
3. `app/src/lib/sandbox/runner.test.ts` — Uses an in-memory `SandboxHandle` fake + fake `ModelProvider` to verify:
   - End-to-end inner loop (`read_file` on `/skills/`, `write_file`, `bash`, `inspect_image`, `export_file`).
   - Tenant brand + input manifest staging.
   - Write restriction outside `/workspace/`.
   - Turn limit enforcement and command output truncation.
   - `sandbox.kill()` called unconditionally on success, tool failure, provider throw, and timeout/abort.
4. `app/src/lib/agents/tools.sandbox.test.ts` — Verifies read/write boundaries (`list_sandbox_skills` is read; `run_sandbox_task` is write + `chatOnly: true`), Approve card summary formatting, and cross-tenant isolation of `libraryAssetIds` and `projectId`.
5. Existing suites: `toolsRegistry.test.ts`, `specialistToolSlice.test.ts`, `toolDefinition.test.ts`, `skills.test.ts`, `features.test.ts`, `tsc --noEmit`, and `npm run build`.
6. **Live E2B verification (once `E2B_API_KEY` is provided):**
   - Build and publish `adonis-studio` template via `sandbox/e2b/build-template.mjs`.
   - Set `E2B_API_KEY` and `E2B_TEMPLATE_ID=adonis-studio` on Railway `clientflow`.
   - Run a real smoke test inside E2B verifying `node`, `tsc`, `python3`, `ffmpeg`, Playwright Chromium screenshot, HyperFrames check/render, and `/skills/INDEX.md`.
