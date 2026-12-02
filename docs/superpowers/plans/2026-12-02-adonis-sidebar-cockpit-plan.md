# Stage 1B: Simplified Sidebar IA + Live `/adonis` Cockpit Implementation Plan

**Goal:** Flatten the staff sidebar into crisp single-level sections backed by workspace tab bars, upgrade the Adonis nav entry to `<AdonisMark />`, remove `ModelPicker` from `/adonis`, and turn `/adonis` into an actionable Morning Brief + desktop Split-Pane Proposal Cockpit.

**Architecture:** Navigation structure stays single-source-of-truth in `Sidebar.tsx` (with `PALETTE_SUB_LINKS` feeding `CommandPalette.tsx`). Sub-pages gain shared `WorkspaceTabs` route layouts. Morning Brief card generation and Split-Pane proposal collection live in pure, tested `app/src/lib/adonis/briefModel.ts`.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, CSS custom properties, Node built-in test runner (`tsx`).

## Tasks

### Task 1: WorkspaceTabs & Flattened Sidebar IA
- Create `app/src/components/layout/WorkspaceTabs.tsx` and styles in `app/src/app/globals.css` (plus `.app-sidebar` `--sidebar-bg` surface).
- Create route layouts: `app/src/app/campaigns/layout.tsx`, `app/src/app/nutrition/layout.tsx`, `app/src/app/workout/layout.tsx`, `app/src/app/forms/layout.tsx`.
- Update `app/src/components/layout/Sidebar.tsx` (`<AdonisMark />` + pulse on `ADONIS_LINK`, flat single-level `NAV_GROUPS`, unambiguous labels, exported `PALETTE_SUB_LINKS`) and `app/src/components/layout/CommandPalette.tsx` (index `PALETTE_SUB_LINKS`).
- Add `app/src/components/layout/sidebarStructure.test.ts` verifying flat nav structure, zero label collisions, and full sub-route `Cmd+K` coverage.

### Task 2: Pure Morning Brief & Proposal Queue Models (TDD)
- Create `app/src/lib/adonis/briefModel.test.ts` (verify red first).
- Create `app/src/lib/adonis/briefModel.ts` (`buildMorningBrief`, `collectCockpitPanel`).
- Verify `npm test -- src/lib/adonis/briefModel.test.ts` passes.

### Task 3: Live `/adonis` Cockpit & Split-Pane Proposal Panel
- Update `app/src/components/adonis/AdonisView.tsx` (remove `ModelPicker` from composer).
- Update `app/src/components/adonis/chat/EmptyState.tsx` (`<AdonisMark />` + clickable Morning Brief action cards).
- Create `app/src/components/adonis/chat/ProposalQueuePanel.tsx` and wire `.ax-body--split` in `app/src/components/adonis/chat/AdonisChat.tsx`, `Exchange.tsx`, and `chat.css`.

### Task 4: Full Verification & Commit
- Run `cd app && npm run typecheck && npm test && npx next build`.
- Commit cleanly on `main`.
