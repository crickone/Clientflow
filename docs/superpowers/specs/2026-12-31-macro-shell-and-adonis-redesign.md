# Macro-Style Navigation Shell and Clean Adonis Page Redesign

Date: 2026-12-31
Status: Approved by user

## Goals

1. Replace the wide static sidebar with a sleek Macro-style two-layer desktop navigation shell:
   - Far-left slim primary icon rail (`54px` resting width) that smoothly floats open on hover (`216px` overlay with zero page layout shift), showing icons, labels, and numeric counts.
   - Active workspace icon rendered as a high-contrast solid tile (`var(--text-primary)` background with `var(--bg)` icon).
   - Subtle glowing emerald notification dots (`#34D399`) on workspace icons that have items requiring attention (Adonis Action Queue, Inbox unread messages, Leads waiting, Growth pending website requests, Notification bell, and Settings setup guide).
   - Collapsible `224px` contextual left sub-panel beside the primary rail showing workspace-specific links and a primary `+ New` action button, retiring duplicate horizontal desktop sub-tab bars (`.workspace-tabs-bar`) while preserving horizontal sub-tabs and the slide-over navigation drawer on mobile (`<= 900px`).
   - Full-width Dashboard (`/dashboard`) and How-To Guide (`/guide`) with no extra shell sub-panel; Inbox (`/communication`) renders its dedicated filter rail flush beside the `54px` primary rail.

2. Redesign `/adonis` to closely match Macro's clean Agents layout while keeping Adonis's suggested ideas:
   - Collapsible `240px` left Adonis sub-panel flush beside the `54px` rail containing: `Adonis` header with search and panel collapse controls, full-width `+ New` button, live grouped `Conversations` list (Today / Yesterday / Earlier, live `Working` tag, hover delete), and pinned footer links (`Action Queue` with emerald dot and count, `Routines`, `Studio Memory`, and admin-only `Model & cap`).
   - Always open `/adonis` onto a clean new conversation canvas unless `?c=<id>` is explicitly provided in the URL or selected from the conversations list.
   - Minimal vertically and horizontally centered opening canvas: inline Adonis mark + `What should we work on?`, dark rounded composer box (`+` attach bottom-left, voice mic and solid circular send button bottom-right), quiet meta strip below the composer (model picker on the left, voice read-aloud toggle on the right), and only the suggested ideas pills plus searchable `More ideas` menu beneath.
   - Remove the old horizontal `.adonis-ws-bar` tab strip, the Morning Brief summary strip, the "Ready for your review" home cards, and the right-hand slide-over history drawer on full-page `/adonis`.
   - Preserve `CopilotDrawer` (`compact={true}`), `CommandK` (`Cmd+K`), `CommandPalette`, and all role, scheduling-mode, tenant, and feature-flag gates.

## Key Modules

- `app/src/lib/ui/workspaceNav.ts` + `workspaceNav.test.ts`: Pure workspace route resolution, visible rail items, attention dot logic, and contextual sub-panel configuration.
- `app/src/components/layout/Sidebar.tsx`: Desktop floating hover icon rail + mobile slide-over drawer (preserving exported `ADONIS_LINK`, `DASHBOARD_LINK`, `NAV_TOP`, `NAV_GROUPS`, `PALETTE_SUB_GROUPS` for `CommandPalette`).
- `app/src/components/layout/WorkspaceSubPanel.tsx`: Collapsible contextual left sub-panel for Leads, Clients, Schedule, Growth, Programmes, Commerce, and Settings.
- `app/src/components/layout/AppShell.tsx` + `CommandK.tsx` + `NotificationBell.tsx` + `app/src/app/layout.tsx`: Shell orchestration, rail Search trigger event (`adonis:open-palette`), rail bell placement, and Action Queue badge count.
- `app/src/components/adonis/AdonisView.tsx` + `AdonisSubPanel.tsx` + `chat/AdonisChat.tsx` + `chat/EmptyState.tsx` + `chat/Composer.tsx`: Macro-style Adonis workspace with docked Conversations panel and minimal prompt canvas.
