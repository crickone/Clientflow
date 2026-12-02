# Stage 1C: Ambient Adonis Copilot Drawer (`Cmd+J`) — Design Spec

Date: 2026-12-02
Status: Approved

## Goal

Allow staff and admins to summon Adonis from any operational screen (Schedule, Inbox, Leads, Growth/Ads, People, Commerce) via `Cmd/Ctrl+J` or a quiet floating `<AdonisMark />` trigger pill — displaying route-aware context and tailored starter actions in a lazy-mounted 460px slide-over drawer without leaving the current page.

## 1. Global Shortcut & Keymap (`shortcuts.ts` + `CommandK.tsx`)

- Add `"copilot"` to `AppAction` in `app/src/lib/ui/shortcuts.ts` bound to `Cmd/Ctrl+J` (works while typing, like `Cmd+K`; ignores `Alt+Cmd+J`) and document it in `SHORTCUTS`.
- Add optional `onToggleCopilot?: () => void` to `CommandK.tsx` so all global keyboard handling stays centralized in `CommandK` (preserving `commandKCoverage.test.ts`).

## 2. Route-Aware Context Model (`app/src/lib/adonis/pageContext.ts`)

- Pure `resolvePageContext(pathname, vocab)` returns `{ label: string; suggestions: string[] }` tailored to the visible workspace:
  - Schedule (`/appointments`, `/timetable`, `/calendar`): open slots tomorrow, recent no-shows, fill gaps from warm package holders.
  - Inbox (`/communication`): leads waiting longest, draft replies to unread threads, summarize urgent messages.
  - Leads (`/leads`): hottest enquiries waiting, quiet leads to nudge, weekly lead-to-booking conversion.
  - Ads & Growth (`/marketing/*`, `/campaigns/*`, `/content-studio`, `/cms`, `/automations`): ad spend & ROAS check, plan next week's posts, build a seasonal campaign.
  - People (`/clients`, `/contacts`, `/nutrition`, `/workout`, `/forms`): clients who have not booked in 30 days, unused session balances, active coaching check-ins.
  - Commerce (`/memberships`, `/session-packages`, `/packages`, `/vouchers`, `/reports`): weekly cash & voucher summary, expiring packages, membership renewals.
  - Default / Home (`/dashboard`, fallback): today's overview, leads waiting, open slots.

## 3. Compact `AdonisChat` Mode & Lazy-Mounted `CopilotDrawer`

- Add `compact?: boolean` and `contextLabel?: string` to `AdonisChatProps`:
  - In `compact` mode, disable the desktop Split-Pane rail (so `ApprovalCard`s stay inline inside the 460px sheet), hide the 3-column Morning Brief grid in `EmptyState`, and tighten padding/typography via `.ax-root--compact`.
- Create `app/src/components/adonis/CopilotDrawer.tsx`:
  - Built on `@radix-ui/react-dialog` for accessible focus management, `Esc` closing, backdrop click closing, and safe stacking with `CommandPalette`.
  - Lazy-mounted via `hasOpened` in `AppShell` so zero `/api/agents/*` fetches or SSE streams occur while the drawer has never been opened.
  - Header shows `<AdonisMark size={16} />`, `"Adonis"`, the live `Context: <label>` pill, an `"Open full screen"` link to `/adonis`, and a close button.
  - Render a quiet floating bottom-right trigger pill (`<AdonisMark />` + `"Ask Adonis"` + shortcut hint) on staff pages whenever `pathname !== "/adonis"` and the drawer is closed.
- Pass `voiceEnabled` (`transcribeConfigured()`) and `toolLabels` (`TOOL_STEP_LABELS`) from `app/src/app/layout.tsx` to `AppShell` so `CopilotDrawer` shares the exact same server-computed capabilities as `/adonis`.

## 4. Verification

- Extend `app/src/lib/ui/commands.test.ts` with `Cmd+J` / `Ctrl+J` / `Alt+Cmd+J` shortcut assertions.
- Add `app/src/lib/adonis/pageContext.test.ts` covering all workspace routes and clinic vs gym vocabulary.
- Run `cd app && npm run typecheck && npm test` (targeted + regression) and `npx next build`.
