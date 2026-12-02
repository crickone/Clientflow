# Stage 1C: Ambient Adonis Copilot Drawer Implementation Plan

**Goal:** Ship a lazy-mounted, route-aware `Cmd+J` slide-over Adonis Copilot Drawer usable from any staff page without leaving context.

**Architecture:** `resolveAppShortcut` adds `"copilot"` (`Cmd+J`), `CommandK` dispatches `onToggleCopilot`, `resolvePageContext` computes route-aware suggestions purely from `pathname` + `vocab`, and `CopilotDrawer` mounts `AdonisChat` in `compact` mode inside a Radix right-hand sheet.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, `@radix-ui/react-dialog`, CSS custom properties, Node built-in test runner (`tsx`).

## Tasks

### Task 1: Keymap (`Cmd+J`) & Route Context Model (TDD)
- Write failing tests in `app/src/lib/adonis/pageContext.test.ts` and extend `app/src/lib/ui/commands.test.ts` for `"copilot"` shortcut.
- Implement `app/src/lib/adonis/pageContext.ts` and update `app/src/lib/ui/shortcuts.ts`.
- Run both test suites to verify green.

### Task 2: Compact `AdonisChat` Mode & `CopilotDrawer` Component
- Add `compact` and `contextLabel` props to `AdonisChat.tsx` and `EmptyState.tsx`, plus `.ax-root--compact` and `.copilot-drawer` / `.copilot-fab` styles in `chat.css` and `globals.css`.
- Create `app/src/components/adonis/CopilotDrawer.tsx` backed by Radix Dialog + `ToolLabelsProvider` + compact `AdonisChat`.

### Task 3: Wire into `CommandK`, `AppShell`, and Root `layout.tsx`
- Wire `onToggleCopilot` in `CommandK.tsx`.
- Mount lazy `CopilotDrawer` and floating trigger pill in `AppShell.tsx` (hidden on `/adonis`).
- Pass `voiceEnabled` and `toolLabels` from `app/src/app/layout.tsx` into `AppShell`.

### Task 4: Verify & Commit
- Run `cd app && npm run typecheck`, targeted tests (incl. `commandKCoverage.test.ts`), and `npx next build`.
- Commit cleanly on `main`.
