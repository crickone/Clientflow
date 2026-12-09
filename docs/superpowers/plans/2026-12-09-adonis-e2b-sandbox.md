# Adonis E2B Studio Sandbox Implementation Plan

> **For agentic workers:** Execute task-by-task using TDD, small commits, and exact verification commands. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Adonis an isolated, E2B Firecracker microVM sandbox (`list_sandbox_skills` + `run_sandbox_task`) with terminal, filesystem, Node/TypeScript, Python, FFmpeg, Playwright Chromium, HyperFrames, Remotion, and pre-installed `skills.sh` video skills, gated behind `adonis_sandbox` and `E2B_API_KEY`.

**Architecture:** Adonis runs an outer turn in `conversation.ts` and proposes a single `run_sandbox_task` Approve card (`write`, `chatOnly: true`). Upon approval, the server boots an E2B microVM from template `adonis-studio`, stages only the current tenant's selected inputs and brand snapshot, runs a server-driven inner agent loop (`getProvider(model)` + `meterAndCharge`) with 6 sandbox-local tools (so zero secrets enter the microVM), exports validated deliverables into the tenant's Media Library + chat download cards, and unconditionally calls `sandbox.kill()` in `finally`.

**Tech Stack:** Next.js 15 / TypeScript, `e2b` JS SDK, existing `ModelProvider` + `meterAndCharge`, Drizzle SQLite per-tenant DB, `saveDownload` (`downloadStore.ts`), `image_library` (`library.ts`), Docker (`sandbox/e2b/e2b.Dockerfile`).

## Global Constraints

- Zero API keys or production credentials inside the E2B microVM.
- Zero emojis in code, UI copy, prompts, or commit messages.
- Fail closed when `E2B_API_KEY` is unset (`sandboxEnabled(tenantId)` returns `false`, hiding sandbox tools cleanly).
- Hard caps: command timeout clamped `5..300s` (default `120s`), overall deadline `10 minutes`, max `25` inner turns, max `12` staged input assets (`500 MB` total), max `10` exported files (`150 MB` each), stdout/stderr truncated cleanly.
- All unit tests run deterministically with `npm test` without calling E2B live.

---

## File Map

- Modify: `app/package.json` — add `e2b` dependency.
- Modify: `app/src/lib/features.ts` — add `adonis_sandbox` zero-page module to `MODULE_CATALOG`.
- Modify: `app/src/lib/features.test.ts` — allow `adonis_sandbox` as zero-page module.
- Create: `app/src/lib/sandbox/names.ts` — `SANDBOX_TOOL_NAMES`, `SANDBOX_TOOL_SET`.
- Create: `app/src/lib/sandbox/skillsCatalog.ts` — canonical pre-baked `/skills/` catalog & formatting.
- Create: `app/src/lib/sandbox/types.ts` — `SandboxHandle`, `SandboxFactory`, task input/output types.
- Create: `app/src/lib/sandbox/access.ts` + `app/src/lib/sandbox/access.test.ts` — `sandboxConfigured()`, `sandboxEnabled(tenantId)`.
- Modify: `app/src/lib/agents/chatAgent.ts` — filter `SANDBOX_TOOL_SET` via `sandboxEnabled(tenantId)`.
- Create: `app/src/lib/sandbox/e2bClient.ts` — production `SandboxFactory` using `e2b` SDK.
- Create: `app/src/lib/sandbox/staging.ts` — tenant-scoped brand + Media Library + video project staging into `/workspace/`.
- Create: `app/src/lib/sandbox/export.ts` + `app/src/lib/sandbox/export.test.ts` — validated sandbox export to `saveDownload` + tenant Media Library.
- Create: `app/src/lib/sandbox/runner.ts` + `app/src/lib/sandbox/runner.test.ts` — inner autonomous agent loop, 6 sandbox tools, vision inspection, guaranteed `sandbox.kill()`.
- Create: `app/src/lib/agents/tools.sandbox.ts` + `app/src/lib/agents/tools.sandbox.test.ts` — `list_sandbox_skills` (READ) and `run_sandbox_task` (WRITE, `chatOnly: true`).
- Modify: `app/src/lib/agents/conversation.ts` — pass `callerModel` + `agentKey` into approved write execution and fold `r.artifacts` onto chat messages.
- Modify: `app/src/lib/assistant/tools.ts` + `app/src/lib/assistant/toolsRegistry.golden.json` — register `...SANDBOX_TOOLS`.
- Modify: `app/src/lib/agents/defaultSkills.ts` — add on-demand `Sandbox Studio (Motion Graphics, Browser & Code)` skill.
- Modify: `app/src/lib/agents/specialists/orchestrator.ts` — add sandbox routing paragraph to `basePlaybook`.
- Create: `sandbox/e2b/e2b.Dockerfile`, `sandbox/e2b/sync-skills.mjs`, `sandbox/e2b/build-template.mjs`, `sandbox/e2b/smoke-test.mjs`, `sandbox/e2b/README.md`.

---

### Task 1: Dependencies, Feature Flag, Access Gating, and Sandbox Core Types

**Files:**
- Modify: `app/package.json` (install `e2b`)
- Modify: `app/src/lib/features.ts`
- Modify: `app/src/lib/features.test.ts`
- Modify: `app/src/lib/agents/chatAgent.ts`
- Create: `app/src/lib/sandbox/names.ts`
- Create: `app/src/lib/sandbox/skillsCatalog.ts`
- Create: `app/src/lib/sandbox/types.ts`
- Create: `app/src/lib/sandbox/access.ts`
- Test: `app/src/lib/sandbox/access.test.ts`

**Interfaces:**
- Produces: `SANDBOX_TOOL_NAMES`, `SANDBOX_TOOL_SET`, `SANDBOX_SKILLS`, `formatSandboxCapabilities()`, `sandboxConfigured()`, `sandboxEnabled(tenantId)`, `SandboxHandle`, `SandboxFactory`, `SandboxTaskInput`, `SandboxExportedFile`, `SandboxTaskOutcome`.

- [ ] Install `e2b` in `app/` (`npm install e2b`).
- [ ] Add `adonis_sandbox` to `MODULE_CATALOG` in `app/src/lib/features.ts` and update `app/src/lib/features.test.ts`.
- [ ] Create `names.ts`, `skillsCatalog.ts`, `types.ts`, `access.ts`.
- [ ] Update `chatAgent.ts` to gate `SANDBOX_TOOL_SET` with `sandboxEnabled(tenantId)`.
- [ ] Write and run `access.test.ts` + `features.test.ts` to verify pass.

---

### Task 2: E2B Client Wrapper, Tenant Staging, and Validated Export

**Files:**
- Create: `app/src/lib/sandbox/e2bClient.ts`
- Create: `app/src/lib/sandbox/staging.ts`
- Create: `app/src/lib/sandbox/export.ts`
- Test: `app/src/lib/sandbox/export.test.ts`

**Interfaces:**
- Consumes: `SandboxHandle`, `SandboxFactory` from `types.ts`; `getLibraryAsset`, `libraryFilePath`, `addLibraryAsset`, `listLibraryFolders`, `createLibraryFolder` from `@/lib/image/library`; `saveDownload` from `@/lib/assistant/downloadStore`; `getBusinessProfileForTenant` from `@/lib/businessProfile`; `getThemeForTenant`, `getBrandFontIds`, `getBrandImageStyle`, `getVenueType` from `@/lib/settings`; `resolveLogoPathForTenant` from `@/lib/branding`; `getProject`, `getAssets` from `@/lib/video/projects`.
- Produces: `createE2bSandboxFactory()`, `stageTenantWorkspace(sandbox, args)`, `exportSandboxFile(sandbox, args)`, `normalizeSandboxPath(raw, allowedRoots)`.

- [ ] Write `e2bClient.ts` adapting `e2b` `Sandbox.create()` to `SandboxHandle`.
- [ ] Write `staging.ts` staging `/workspace/brand/brand.json`, logo, tenant-owned `libraryAssetIds` (<= 12 files, <= 500 MB), optional `projectId` clips + `transcript.json`, and `/workspace/input/MANIFEST.json`.
- [ ] Write `export.ts` validating paths inside `/workspace/`, enforcing <= 150 MB & <= 10 exports, persisting via `saveDownload` and optionally into tenant Media Library folder.
- [ ] Write and run `export.test.ts` verifying path traversal rejection, size/count caps, download creation, and Media Library folder creation + saving.

---

### Task 3: Inner Autonomous Sandbox Runner & Vision Inspection

**Files:**
- Create: `app/src/lib/sandbox/runner.ts`
- Test: `app/src/lib/sandbox/runner.test.ts`

**Interfaces:**
- Consumes: `SandboxFactory`, `SandboxHandle`, `SandboxTaskInput`, `SandboxTaskOutcome`, `stageTenantWorkspace`, `exportSandboxFile`, `normalizeSandboxPath`, `getProvider`, `meterAndCharge`, `assertAiAllowed`, `getAnthropic`, `MODELS`.
- Produces: `runSandboxTask(args)` returning `Promise<SandboxTaskOutcome>`.

- [ ] Implement `runner.ts` with 6 sandbox-local tools (`sandbox_bash`, `sandbox_read_file`, `sandbox_write_file`, `sandbox_list_files`, `sandbox_inspect_image`, `sandbox_export_file`), strict `/workspace/` write jail, 16 KB output truncation, `maxTurns = 25`, 10-minute timeout, vision inspection seam, and guaranteed `sandbox.kill()` in `finally`.
- [ ] Write and run `runner.test.ts` with fake `SandboxHandle` + fake `ModelProvider` proving tool dispatch, skill reading, write jail, export accumulation, error handling, and guaranteed teardown.

---

### Task 4: Adonis Chat Tools, `conversation.ts` Plumb-Through, Built-In Skill, and Playbook

**Files:**
- Create: `app/src/lib/agents/tools.sandbox.ts`
- Test: `app/src/lib/agents/tools.sandbox.test.ts`
- Modify: `app/src/lib/agents/conversation.ts`
- Modify: `app/src/lib/assistant/tools.ts`
- Modify: `app/src/lib/assistant/toolsRegistry.golden.json`
- Modify: `app/src/lib/agents/defaultSkills.ts`
- Modify: `app/src/lib/agents/specialists/orchestrator.ts`

- [ ] Update `conversation.ts` so `execute()` receives `callerModel: resolved.model`, `agentKey: c.agentKey` and `record()` folds both `r.artifact` and `r.artifacts`.
- [ ] Implement `tools.sandbox.ts` (`list_sandbox_skills` READ + `run_sandbox_task` WRITE `chatOnly: true`, returning `artifacts` + `text`).
- [ ] Register `...SANDBOX_TOOLS` in `tools.ts` and update `toolsRegistry.golden.json`.
- [ ] Add `Sandbox Studio (Motion Graphics, Browser & Code)` to `defaultSkills.ts` and sandbox routing paragraph to `orchestrator.ts`.
- [ ] Write and run `tools.sandbox.test.ts`, `toolsRegistry.test.ts`, `specialistToolSlice.test.ts`, `toolDefinition.test.ts`, `skills.test.ts`.

---

### Task 5: E2B Custom Template & Skill Sync / Build / Smoke-Test Scripts

**Files:**
- Create: `sandbox/e2b/e2b.Dockerfile`
- Create: `sandbox/e2b/sync-skills.mjs`
- Create: `sandbox/e2b/build-template.mjs`
- Create: `sandbox/e2b/smoke-test.mjs`
- Create: `sandbox/e2b/README.md`

- [ ] Write `e2b.Dockerfile` with Node 22, TypeScript/tsx, Python 3 + data/PDF libs, FFmpeg, Playwright + Chromium, `hyperframes`, pre-installed `/opt/templates/remotion` + `/opt/templates/hyperframes`, and `COPY ./skills /skills`.
- [ ] Write `sync-skills.mjs` copying all installed `skills.sh` video skills into `sandbox/e2b/skills/` (gitignored except `INDEX.md`, or self-regeneratable) and generating `INDEX.md`.
- [ ] Write `build-template.mjs` (uses `e2b` SDK/CLI + `E2B_API_KEY` to build & publish alias `adonis-studio`) and `smoke-test.mjs` (runs real verification inside E2B once key is provided).
- [ ] Run `node sandbox/e2b/sync-skills.mjs` to verify skill sync and `INDEX.md` generation locally.

---

### Task 6: Verification, Build, Commit, Merge, Railway Deploy & Health Check

- [ ] Run all new + existing sandbox/agent/feature tests (`npm test`).
- [ ] Run `npx next typegen && npx tsc --noEmit && git checkout -- next-env.d.ts`.
- [ ] Run `cd app && npm run build && git checkout -- next-env.d.ts`.
- [ ] Commit cleanly on `feat/adonis-e2b-sandbox`, fast-forward merge to `main`, push, delete feature branch.
- [ ] Deploy to Railway (`cd app && railway up --detach`) and verify `SUCCESS` + `/api/health` 200.
