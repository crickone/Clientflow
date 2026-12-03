# Adonis AI Agent — Phase C: 100x Smarter Core

**Date:** 2026-12-03
**Status:** Approved by user, ready for implementation

## Goal

Upgrade Adonis's reasoning core so complex multi-step questions finish faster, reach deeper without hitting turn limits, read every file format an owner drops into chat, pull live web and local competitor intelligence on demand, and automatically adapt future outreach from verified real-world booking outcomes.

## Scope (4 Pillars)

### 1. Parallel Read-Tool Execution + Raised Turn Headroom
- **File:** `app/src/lib/agents/runAgentTurn.ts`
- Raise default `maxTurns` from `8` to `14` so complex multi-step investigations and campaigns never prematurely stall.
- Inside the `stopReason === "tool_use"` loop, launch all read tool calls concurrently with `Promise.all` (emitting `onTool` in original call order) while preserving strict original ordering when assembling `toolResults`, `artifacts`, and bubbled `pendingWrites`.
- Preserve the hard safety invariant: any tool where `isWriteTool(call.name)` is true is NEVER executed in `runAgentTurn` and never emits `onTool`.

### 2. Full Multimodal Document & Image Reading
- **New files:**
  - `app/src/lib/files/officeReader.ts` — pure `jszip` + `entities` text extraction for `.docx` (`word/document.xml`, preserving paragraph breaks and table rows) and `.pptx` (`ppt/slides/slide*.xml` sorted numerically by slide number), using the same chunked inflate byte guard against zip bombs as `sheetReader.ts` and capped at `MAX_TEXT_CHARS`.
  - `app/src/lib/files/multimodalReader.ts` — metered Claude Haiku 4.5 extraction (`meteredCreate({ tenantId, agentKey: "files" })`, `MODELS.haiku`) for PDF documents (`type: "document"` base64 `application/pdf`, max 10 MB) and images (`jpeg`/`png`/`webp`/`gif`, resized via `sharp` when > 3.5 MB, max 10 MB). Fails soft with a clear plain-language message if the tenant hits its AI cap or no API key is configured.
- **Updated files:**
  - `app/src/lib/files/libraryFile.ts` — extend `readLibraryFile(id, view, opts?: { tenantId?: number })` to support `.docx`, `.pptx`, `.pdf`, and images (`kind: "document" | "image"` alongside `"spreadsheet" | "text"`). Keep `.xls` and video refusals intact.
  - `app/src/lib/agents/tools.files.ts` — pass `tenantId: ctx.tenantId` into `readLibraryFile`, update `read_attached_file` tool description to advertise `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.csv`, text files, and attached images.
  - `app/src/lib/agents/specialists/orchestrator.ts` — update the Attached files playbook instructions to match the new capabilities.

### 3. Live Web Research & Competitor Intelligence Tools
- **New file:** `app/src/lib/agents/tools.research.ts` (2 READ-only tools, never in `WRITE_TOOLS`):
  1. `research_web` — metered Anthropic native web search (`meteredCreate({ tenantId: ctx.tenantId, agentKey: "research" })`, `model: MODELS.haiku`, `tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]`). Returns a grounded concise synthesis plus cited source URLs, wrapped in `fenceUntrusted(...)`. Fails soft cleanly when `ANTHROPIC_API_KEY` is missing or AI cap is hit.
  2. `list_competitor_intelligence` — reads the tenant's own tracked competitor watchlist via `getSelfCompetitor()`, `hydrateCompetitors(listCompetitors({ trackedOnly: true, excludeSelf: true }))`, and `listEvents({ limit: 10 })` from `@/lib/research/store`. Formats own studio benchmark vs. tracked rivals (distance, Google rating, review count, cached review themes, active Meta ads count + ad angle summary, recent changes), wrapped in `fenceUntrusted(...)`.
- **Updated files:**
  - `app/src/lib/assistant/tools.ts` — register `...RESEARCH_TOOLS` in `TOOL_DEFINITIONS`.
  - `app/src/lib/assistant/toolsRegistry.golden.json` — intentionally update golden tool list + hash + `readSamplesAllFalse` (zero changes to `frozenWriteTools`).
  - `app/src/lib/agents/specialists/orchestrator.ts` — brief playbook guidance for when to use `research_web` and `list_competitor_intelligence`.

### 4. Closed-Loop Outcome Memory ("What converts at your studio")
- **New files:**
  - `app/src/lib/adonis/outcomeMemoryModel.ts` — pure 60-day analyzer over `adonis_actions` rows:
    - Computes per-routine metrics (`executed`, `verifiedCount`, `verifiedValueCents`, `conversionRate`, `dismissedCount`, `dismissRate`).
    - Extracts up to 5 top verified winning examples (PII-redacted sent message text via `redactPii`, routine label, verified booking value and reason, ordered by verified value then recency).
    - Flags high-dismissal routines (`dismissRate >= 0.4` across `>= 4` decided items) as patterns to tighten or avoid.
    - Formats a compact prompt section (`=== WHAT CONVERTS AT THIS STUDIO (VERIFIED 60-DAY OUTCOMES) ===`), returning `""` when no verified wins or strong dismissal patterns exist yet.
  - `app/src/lib/adonis/outcomeMemory.ts` — server wrapper reading `listActionsForTrustAndKpis(tenantId)` and returning the structured summary and prompt block.
- **Updated files:**
  - `app/src/lib/agents/context.ts` — inject `getOutcomeMemoryPromptSectionForTenant(tenantId)` immediately after `getLearnedStyleSectionForTenant(tenantId)` and strictly before `SAFETY_RAILS`.
  - `app/src/app/api/adonis/learning/route.ts` — return `outcomeMemory` alongside `learning` from `GET /api/adonis/learning`.
  - `app/src/components/adonis/StudioMemoryPanel.tsx` + `adonisWorkspace.css` — render a clean monochrome **"What converts at your studio"** section in `/adonis?tab=memory` showing verified routine performance, top winning messages, and patterns being avoided.

## Guardrails & Constraints
- Zero emojis anywhere in UI, code, docs, tests, or commit messages.
- Every Anthropic API call goes through `meteredCreate` (`meteredGuard.test.ts` stays green) and uses `MODELS.*` constants (`modelLiterals.test.ts` stays green).
- All external file contents, web results, and competitor text are fenced with `fenceUntrusted(...)`.
- `SAFETY_RAILS` remains the final layer of `composeAgentSystem`.
- Zero new `delegate_to_*` tools (`specialistToolSlice.test.ts` stays green).
