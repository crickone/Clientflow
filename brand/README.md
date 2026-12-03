# ADONIS (AdonisAgent) — Brand System

Unified brand assets and token specification shared across the main workspace (`app/`), platform console (`admin/`), and marketing site (`sites/adonisagent/`).

## Files

```
brand/
  favicon.svg              App / browser-tab icon (Obsidian tile, white mark)
  mark/
    mark-black.svg         Canonical wide-arch A mark — dark ink on transparent
    mark-white.svg         Canonical wide-arch A mark — light ink on transparent
    mark-tile-black.svg    Mark in an Obsidian rounded tile (#0B0C0E)
    mark-tile-white.svg    Mark in a white rounded tile (#FFFFFF)
  logo/
    adonis-logo.svg        Outlined ADONIS wordmark (dark ink)
    adonis-logo-white.svg  Outlined ADONIS wordmark (light ink)
```

## The Mark & Wordmark

- **Mark:** Geometric folded-A ribbon mark (**Mark 02 — Diagonal Switchback**, `viewBox="0 0 64 64"`). Pure closed vector outline (zero `<clipPath>`, no font dependency) with 60-degree legs, parallel diagonal internal channel, and flush horizontal feet — legible from 16px favicons up to hero surfaces.
- **Wordmark Lockup:** Horizontal Mark 02 + custom-outlined **Geist 545** title-case `Adonis` lockup (`viewBox="0 0 242.76 46.73"`, aspect `5.1949`), baseline-locked at `90.2%` cap-to-mark proportion with hand-calibrated ink-to-ink optical pair kerning (`A–d`, `d–o`, `o–n`, `n–i`, `i–s`). Rendered via `currentColor` in `adonisLogoPath.ts`, `Logo.tsx`, `LogoLoader.tsx`, and `AdonisMark.tsx`.
- **Retired:** The older Preon wide-arch `A` and Greek-key meander spiral are retired and must not be introduced on new surfaces.

## Colour Architecture

Two hand-tuned modes — **Obsidian** (default) and **Daylight** — paired with one disciplined signature accent, **Clinical Cobalt**, reserved for Adonis intelligence, active selection, and primary forward actions.

| Token             | Obsidian (`dark`, default) | Daylight (`light`)         | Role                                  |
|-------------------|----------------------------|----------------------------|---------------------------------------|
| `--bg`            | `#0B0C0E`                  | `#F6F5F2`                  | Page canvas (Obsidian / Warm Alabaster) |
| `--surface-1`     | `#131519`                  | `#FFFFFF`                  | Primary elevated card                 |
| `--surface-2`     | `#1A1D23`                  | `#EFECE6`                  | Nested panel / secondary fill         |
| `--surface-3`     | `#232730`                  | `#E6E2D9`                  | Hover / raised control fill           |
| `--sidebar-bg`    | `#0E1013`                  | `#F1EFEA`                  | Navigation rail                       |
| `--text-primary`  | `#F5F6F7`                  | `#111315`                  | Primary copy                          |
| `--text-secondary`| `#A4ABB5`                  | `#4D535B`                  | Supporting copy                       |
| `--text-tertiary` | `#7F8794`                  | `#646B75`                  | Metadata (WCAG AA compliant)          |
| `--accent`        | `#5B95FF`                  | `#2563EB`                  | Clinical Cobalt signature accent      |
| `--accent-contrast`| `#071226`                 | `#FFFFFF`                  | Ink on primary accent button (>= 5:1) |

## Typography (3 Chrome Roles)

- **Display / Headings:** `Inter Tight` (`--font-display`, `--font-heading`) — tight `-0.025em` tracking, sentence case on operational screens.
- **UI Body & Tables:** `Inter` (`--font-body`) — `tabular-nums` on financial figures, times, counts, and tables.
- **Precision Metadata / Codes:** `Space Mono` (`--font-mono`).

All three faces are vendored locally in both `app/src/app/fonts/google/` and `admin/src/app/fonts/` so builds never depend on network font fetches. Content Studio design fonts are scoped exclusively to Content Studio and client-branded views.
