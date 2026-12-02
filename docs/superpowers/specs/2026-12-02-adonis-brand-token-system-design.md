# Stage 1A: Unified Adonis Brand & Token System — Design Spec

Date: 2026-12-02
Status: Approved

## Goal

Eliminate the four-way brand split across `brand/`, `design-system/`, `app/`, and `admin/` by standardizing ADONIS onto one canonical mark, one Clinical Cobalt accent, hand-tuned Obsidian (default) and Daylight modes with WCAG AA contrast, and a streamlined 3-font chrome stack shared identically between `app/` and `admin/`.

## 1. Canonical Brand Identity

- **Brand Name:** Lead publicly as **ADONIS** (product) by AdonisAgent (company/domain).
- **Canonical Mark:** The Preon wide-arch `A` monolith mark (`viewBox="0 0 64 64"`, path already used in `brand/favicon.svg` and `app/public/icon.svg`).
- **Canonical Wordmark:** The outlined Preon `ADONIS` wordmark (`viewBox="48 -704 5311 721"` in `adonisLogoPath.ts`).
- **Retire Conflicting Assets:** Update `brand/README.md`, `brand/mark/mark-black.svg`, `brand/mark/mark-white.svg`, `brand/mark/mark-tile-black.svg`, and `brand/mark/mark-tile-white.svg` so the Greek-key meander spiral is retired in favour of the wide-arch `A` mark.
- **Canonical Design System Export:** Replace the unused Figma Helvetica export in `design-system/tokens.css` and `design-system/tokens.json` with the canonical ADONIS Obsidian, Daylight, and Clinical Cobalt token definitions.
- **Reusable Component (`AdonisMark`):** Add `app/src/components/ui/AdonisMark.tsx` and `admin/src/components/AdonisMark.tsx` rendering the canonical wide-arch `A` vector in `currentColor`, with an optional `pulse` prop rendering a Clinical Cobalt active indicator dot (respecting `prefers-reduced-motion`). Export `ADONIS_MARK_VIEWBOX` and `ADONIS_MARK_PATH` alongside `ADONIS_LOGO_PATH` in both `adonisLogoPath.ts` modules.

## 2. Hand-Tuned Obsidian (Default) & Daylight Token Palettes

### Obsidian (Default Mode — `dark`)
- `--bg`: `#0B0C0E`
- `--surface-1`: `#131519`
- `--surface-2`: `#1A1D23`
- `--surface-3`: `#232730`
- `--sidebar-bg`: `#0E1013`
- `--grid`: `rgba(245, 246, 247, 0.04)`
- `--hairline`: `rgba(245, 246, 247, 0.08)`
- `--hairline-strong`: `rgba(245, 246, 247, 0.18)`
- `--field-bg`: `#171A20`
- `--field-bg-focus`: `#1E222A`
- `--field-border`: `rgba(245, 246, 247, 0.14)`
- `--text-primary`: `#F5F6F7`
- `--text-secondary`: `#A4ABB5`
- `--text-tertiary`: `#7F8794` (WCAG AA >= 4.5:1 on `#0B0C0E` and `#131519`)
- `--accent`: `#5B95FF` (Clinical Cobalt)
- `--accent-hover`: `#74A6FF`
- `--accent-ink`: `#88B4FF`
- `--accent-contrast`: `#071226` (6.46:1 contrast on `#5B95FF`)
- `--accent-soft`: `rgba(91, 149, 255, 0.15)`
- `--accent-ring`: `rgba(91, 149, 255, 0.35)`
- `--accent-glow`: `0 0 0 1px rgba(91, 149, 255, 0.35), 0 6px 24px -6px rgba(91, 149, 255, 0.4)`
- `--glass`: `rgba(19, 21, 25, 0.78)`
- `--shadow-1`: `0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 8px 24px -12px rgba(0, 0, 0, 0.6)`
- `--shadow-2`: `0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 24px 60px -24px rgba(0, 0, 0, 0.78)`
- Semantic status: `--success: #3FB950`, `--info: #60A5FA`, `--warning: #E5B449`, `--danger: #F85149` (with 14% soft fills)

### Daylight (`light` Toggle — Lifted White Cards on Warm Alabaster)
- `--bg`: `#F6F5F2` (Warm Alabaster)
- `--surface-1`: `#FFFFFF` (lifted crisp white card surface, fixing prior grey-on-grey inversion)
- `--surface-2`: `#EFECE6`
- `--surface-3`: `#E6E2D9`
- `--sidebar-bg`: `#F1EFEA`
- `--grid`: `rgba(17, 19, 21, 0.04)`
- `--hairline`: `rgba(17, 19, 21, 0.09)`
- `--hairline-strong`: `rgba(17, 19, 21, 0.18)`
- `--field-bg`: `#FFFFFF`
- `--field-bg-focus`: `#FFFFFF`
- `--field-border`: `rgba(17, 19, 21, 0.18)`
- `--text-primary`: `#111315`
- `--text-secondary`: `#4D535B`
- `--text-tertiary`: `#646B75` (WCAG AA >= 4.5:1 on `#FFFFFF`, `#F6F5F2`, and `#EFECE6`)
- `--accent`: `#2563EB` (Clinical Cobalt)
- `--accent-hover`: `#1D4ED8`
- `--accent-ink`: `#1D4ED8`
- `--accent-contrast`: `#FFFFFF` (5.17:1 contrast on `#2563EB`)
- `--accent-soft`: `rgba(37, 99, 235, 0.10)`
- `--accent-ring`: `rgba(37, 99, 235, 0.28)`
- `--accent-glow`: `0 0 0 1px rgba(37, 99, 235, 0.28), 0 6px 20px -6px rgba(37, 99, 235, 0.3)`
- `--glass`: `rgba(255, 255, 255, 0.84)`
- `--shadow-1`: `0 1px 2px rgba(17, 19, 21, 0.05), 0 6px 20px -10px rgba(17, 19, 21, 0.08)`
- `--shadow-2`: `0 18px 48px -16px rgba(17, 19, 21, 0.16)`
- Semantic status: `--success: #15803D`, `--info: #1D4ED8`, `--warning: #B45309`, `--danger: #DC2626` (with 10% soft fills)

### Architecture in `app/src/lib/theme.ts`
- `THEME_MODES` stores explicit `bg`, `ink`, and `accent` for both `"dark"` and `"light"` modes.
- `resolveThemeModeVars(mode, headingFont?)` emits the exact hand-tuned Obsidian or Daylight palette above; `themeForMode(mode)` continues to return a `ThemeConfig` with `mode` metadata so `resolveThemeVars(themeForMode(mode))` and `themeCss(themeForMode(mode))` automatically use the hand-tuned palette everywhere (including `layout.tsx` and `ThemeToggle.tsx`).
- Custom arbitrary tenant themes (used by `/app` and campaign landing pages via `getTheme()`) continue to run through the algorithmic path in `resolveThemeVars`, upgraded so:
  - Light non-white canvases lift `surface-1` toward `#FFFFFF` instead of darkening to grey.
  - `--text-tertiary` uses AA-safe contrast (`0.58` opacity on dark, `0.60` on light) instead of `0.42`.
  - `accentContrast` picks whichever of `#071226` or `#FFFFFF` achieves the higher WCAG contrast ratio against `accent`.
- Update `BrandingForm.tsx` to render monochrome tenant logo previews using `THEME_MODES[mode].ink` instead of `THEME_MODES[mode].accent`.

## 3. Typography & Font Loading (`app/` and `admin/`)

- **Staff App (`app/src/app/fonts.ts` & `layout.tsx`):**
  - Export `CHROME_FONT_VARS` containing only the 3 operational chrome fonts: `inter` (body), `interTight` (display/heading), and `mono` (Space Mono, already vendored).
  - Export `STUDIO_FONT_VARS` containing the remaining 10 display/design fonts (`body` Hanken Grotesk, `heading` Space Grotesk, `familjen`, `nebula`, `nebulaHollow`, `preon`, `clashDisplay`, `manrope`, `playfairDisplay`, `bebasNeue`).
  - Root `layout.tsx` attaches `CHROME_FONT_VARS` on staff workspace, login, and `/site/*` / `/f/*` routes (down from 14 fonts to 3).
  - Attach `STUDIO_FONT_VARS` only on `/content-studio` (in `app/src/app/content-studio/layout.tsx`) and `/app` (where custom tenant `headingFont` selections still render).
  - In `globals.css`, define `--font-display: var(--font-inter-tight), "Inter Tight", var(--font-inter), -apple-system, BlinkMacSystemFont, sans-serif;` and keep `--font-helvetica-now: var(--font-display);` as a backward-compatible alias, removing the 3 duplicate `:root` re-declarations.
  - Enforce `font-variant-numeric: tabular-nums` on `table`, `td`, `th`, `.kpi-value`, and `.tabular`.
- **Admin Console (`admin/src/app/fonts.ts`, `layout.tsx`, `globals.css`):**
  - Vendor `inter-400-700-normal.woff2`, `inter-tight-400-700-normal.woff2`, `space-mono-400-normal.woff2`, and `space-mono-700-normal.woff2` into `admin/src/app/fonts/`.
  - Switch `admin/src/app/fonts.ts` from `next/font/google` to `next/font/local` using those 3 faces (`--font-body`, `--font-heading`, `--font-mono`), removing Railway's build-time Google Fonts network dependency.
  - Align `admin/src/app/globals.css` onto the identical Obsidian + Clinical Cobalt palette, add the Daylight `:root[data-theme="light"]` token block, update `.btn--primary` to use `color: var(--accent-contrast)`, and align `--success` / `--warning` / `--danger` / `--info` (retaining `--green` / `--amber` / `--red` as aliases).

## 4. Constraints & Compatibility

- Zero emojis anywhere in UI, code, comments, docs, or commits.
- Keep all existing CSS custom property names (`--bg`, `--surface-1..3`, `--hairline`, `--text-primary..tertiary`, `--accent`, `--accent-ink`, `--accent-contrast`, `--accent-soft`, `--font-heading`, `--font-helvetica-now`, `--font-body`, `--font-mono`) so zero existing routes regress.
- Keep `DEFAULT_THEME` (used for unconfigured customer-facing surfaces) valid and clean; do not introduce per-tenant admin appearance pickers (per `CLAUDE.md`).

## 5. Verification

- Add `app/src/lib/theme.test.ts` testing:
  - WCAG AA contrast ratio (>= 4.5:1) for primary, secondary, and tertiary text on Canvas and Surface 1 in both Obsidian and Daylight modes.
  - WCAG AA contrast ratio (>= 4.5:1) for `--accent-contrast` on `--accent` in both Obsidian (`#071226` on `#5B95FF`) and Daylight (`#FFFFFF` on `#2563EB`).
  - Daylight Surface 1 is `#FFFFFF` on `#F6F5F2` Warm Alabaster.
  - Custom arbitrary tenant `{ bg, accent }` configs continue to resolve cleanly with AA-safe contrast selection.
- Run `npm run typecheck`, `npm test`, and `npx next build` inside `app/`.
- Run `npm run typecheck` and `npm test` inside `admin/`.
