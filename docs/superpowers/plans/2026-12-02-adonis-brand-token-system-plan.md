# Stage 1A: Unified Adonis Brand & Token System Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD and frequent verification.

**Goal:** Unify ADONIS onto one canonical wide-arch `A` mark + `ADONIS` wordmark, Clinical Cobalt accent (`#5B95FF` Obsidian default / `#2563EB` Daylight lifted-white mode), AA-compliant text contrast, 3 chrome fonts (lazy-loading Content Studio fonts), and full parity across `brand/`, `design-system/`, `app/`, and `admin/`.

**Architecture:** Hand-tuned Obsidian and Daylight palettes live in `app/src/lib/theme.ts` and mirror into `app/src/app/globals.css`, `admin/src/app/globals.css`, and `design-system/tokens.{css,json}`. Font variables split cleanly into `CHROME_FONT_VARS` (3 vendored faces) and `STUDIO_FONT_VARS` (10 scoped faces).

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, CSS custom properties, `next/font/local`, Node built-in test runner (`tsx`).

## Global Constraints

- Zero emojis anywhere in UI, code, comments, docs, or commits.
- Preserve every existing CSS variable name and backward-compatible alias (`--font-helvetica-now`, `--green`/`--amber`/`--red` in `admin/`).
- Default mode for sessions without a saved `ui-theme` cookie remains Obsidian (`dark`).
- Clinical Cobalt accent: `#5B95FF` (Obsidian, button contrast `#071226`) and `#2563EB` (Daylight, button contrast `#FFFFFF`).
- Every text ink level (primary, secondary, tertiary) and primary button label must pass WCAG AA (>= 4.5:1) in both Obsidian and Daylight modes.

---

### Task 1: Canonical Brand Assets & `AdonisMark` Component

**Files:**
- Modify: `brand/README.md`, `brand/mark/mark-black.svg`, `brand/mark/mark-white.svg`, `brand/mark/mark-tile-black.svg`, `brand/mark/mark-tile-white.svg`
- Modify: `design-system/tokens.css`, `design-system/tokens.json`
- Modify: `app/src/components/ui/adonisLogoPath.ts`, `admin/src/components/adonisLogoPath.ts`
- Create: `app/src/components/ui/AdonisMark.tsx`, `admin/src/components/AdonisMark.tsx`

- [ ] **Step 1:** Export `ADONIS_MARK_VIEWBOX` and `ADONIS_MARK_PATH` in both `adonisLogoPath.ts` files (exact Preon wide-arch `A` geometry from `brand/favicon.svg`).
- [ ] **Step 2:** Create `AdonisMark.tsx` in both `app/src/components/ui/` and `admin/src/components/` supporting `size`, `pulse`, `className`, and `aria-label`.
- [ ] **Step 3:** Update `brand/mark/*.svg`, `brand/README.md`, and `design-system/tokens.{css,json}` to the canonical wide-arch `A` mark + Obsidian/Daylight + Clinical Cobalt spec.

---

### Task 2: Hand-Tuned Obsidian & Daylight Palette Engine (`app/src/lib/theme.ts`) + TDD Tests

**Files:**
- Create: `app/src/lib/theme.test.ts`
- Modify: `app/src/lib/theme.ts`
- Modify: `app/src/components/settings/BrandingForm.tsx`

- [ ] **Step 1:** Write `app/src/lib/theme.test.ts` asserting exact Obsidian/Daylight hex values, lifted `#FFFFFF` Daylight cards on `#F6F5F2`, WCAG AA contrast >= 4.5:1 on all ink tiers and primary button contrast, `THEME_MODES[mode].ink` separation, and custom tenant fallback safety.
- [ ] **Step 2:** Run `cd app && npm test -- src/lib/theme.test.ts` and verify tests fail against the old monochrome/inverted implementation.
- [ ] **Step 3:** Update `app/src/lib/theme.ts` with hand-tuned `MODE_PALETTES` for Obsidian and Daylight, `THEME_MODES` carrying `ink`, upgraded light-surface lifting and WCAG contrast chooser for custom tenant configs, and updated `DEFAULT_THEME` heading fallback.
- [ ] **Step 4:** Update `app/src/components/settings/BrandingForm.tsx` to use `THEME_MODES[mode].ink` for monochrome logo previews.
- [ ] **Step 5:** Run `cd app && npm test -- src/lib/theme.test.ts` and verify all assertions pass.

---

### Task 3: Staff App CSS Tokens & 3-Font Chrome Scoping (`app/`)

**Files:**
- Modify: `app/src/app/fonts.ts`
- Modify: `app/src/app/layout.tsx`
- Modify: `app/src/app/content-studio/layout.tsx`
- Modify: `app/src/app/globals.css`

- [ ] **Step 1:** Export `CHROME_FONT_VARS` (`inter`, `interTight`, `mono`) and `STUDIO_FONT_VARS` (10 design faces) from `app/src/app/fonts.ts`.
- [ ] **Step 2:** Update `app/src/app/layout.tsx` to attach `CHROME_FONT_VARS` globally and add `STUDIO_FONT_VARS` only on `/app` (client app).
- [ ] **Step 3:** Attach `STUDIO_FONT_VARS` on the wrapper in `app/src/app/content-studio/layout.tsx`.
- [ ] **Step 4:** Update `app/src/app/globals.css`: align `:root` defaults to Obsidian + Clinical Cobalt, add `--sidebar-bg`, `--accent-hover`, `--accent-ring`, `--font-display`, consolidate duplicate `--font-body`/`--font-helvetica-now` declarations, add `adonis-mark-pulse` animation (reduced-motion safe), and enforce `tabular-nums` on tables and `.tabular` / `.kpi-value`.

---

### Task 4: Admin Console Parity (`admin/`)

**Files:**
- Copy vendored fonts into `admin/src/app/fonts/` (`inter-400-700-normal.woff2`, `inter-tight-400-700-normal.woff2`, `space-mono-400-normal.woff2`, `space-mono-700-normal.woff2`)
- Modify: `admin/src/app/fonts.ts`
- Modify: `admin/src/app/layout.tsx`
- Modify: `admin/src/app/globals.css`

- [ ] **Step 1:** Copy the 4 vendored `.woff2` files from `app/src/app/fonts/google/` into `admin/src/app/fonts/`.
- [ ] **Step 2:** Replace `next/font/google` in `admin/src/app/fonts.ts` with `localFont` for `Inter`, `Inter Tight`, and `Space Mono`, matching `app/`.
- [ ] **Step 3:** Update `admin/src/app/layout.tsx` to load the 3 vendored fonts (retiring unused `nebula`).
- [ ] **Step 4:** Align `admin/src/app/globals.css` with Obsidian + Clinical Cobalt (`#5B95FF`, `--accent-contrast: #071226`), add `:root[data-theme="light"]` Daylight tokens, update `.btn--primary` and `.btn:not([class*="btn--"])` to use `var(--accent-contrast)`, and align semantic status tokens with aliases.

---

### Task 5: Full Verification & Commit

- [ ] **Step 1:** Run `cd app && npm run typecheck && npm test && npx next build`.
- [ ] **Step 2:** Run `cd admin && npm run typecheck && npm test && npm run build`.
- [ ] **Step 3:** Inspect `git diff --stat` and commit cleanly to `main` (without touching pre-existing untracked files).
