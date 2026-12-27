/**
 * Authored design systems. Zero runtime imports (see ./parse.ts).
 *
 * These are transcriptions, not inventions: every number below is lifted from
 * the tenant's own brand document, and the document is the thing to change if
 * a value is wrong. A preset is seeded into a tenant's settings via
 * setDesignSystem() in ./system.ts; nothing reads a preset at render time, so
 * a tenant that has edited their stored system keeps their edits.
 */
import type { DesignSystem } from "./parse";

/**
 * Optimal Health and Recovery at Inspire — "Sage Field", adopted 7 Sept 2026.
 * Transcribed from OPTIMAL-BRAND-SYSTEM.md, section by section.
 *
 * Two things in that document deliberately do NOT appear here, because the
 * DesignSystem shape has nowhere to put them and inventing a place would be
 * scope creep: the second, deeper photo grade for ink grounds (saturation 48 /
 * contrast 96 / brightness 90 / 6% wash), and the two logo files with their
 * ink-on-light, plaster-on-dark rule. Both are noted so the next person knows
 * they were seen and skipped, not missed.
 */
export const OPTIMAL_HEALTH_DESIGN_SYSTEM: DesignSystem = {
  version: 1,
  font: "Inter",
  templates: [],

  // Sage Field's compositional moves -- the same list the direction of that
  // name carries, and directions.test.ts pins that the two cannot drift apart.
  // Note this does NOT reach the live tenant on its own: the stored blob in
  // production has no motifs and keeps falling back to the generic moves until
  // someone deliberately re-applies the direction.
  motifs: [
    "A composition anchored hard to the top or the bottom, with a large quiet field across the rest of the frame. The empty part is the design, not an unfinished slide.",
    "A single timber hairline rule under a heading, or crossing the full width. Never a box, never a card with a border.",
    "A full-bleed photograph with a panel of plaster or sage overlapping its lower third, type set inside that panel.",
    "A list as generously spaced rows stacked down the page, each separated by a hairline rather than shut inside a card.",
    "One word of the heading set in deep green while the rest is ink -- used once in a set, never on every slide.",
  ],

  // Section 2 — five values, no more (navy is the reserved sixth, for
  // wayfinding and signage only, and is carried so a composed layout can be
  // told it exists and may not have it).
  values: [
    { key: "sage", hex: "#c7d2bb", role: "ground" },
    { key: "ink", hex: "#24231f", role: "type" },
    { key: "plaster", hex: "#f2f3ed", role: "ground" },
    { key: "timber", hex: "#b0844f", role: "accent" },
    { key: "deep-green", hex: "#5e6b4e", role: "type" },
    { key: "navy", hex: "#26334e", role: "reserved" },
  ],

  // Section 3 — three grounds and the rotation rule. Ink's primary role is
  // "type"; it is also the anchor ground, which is why ground eligibility is
  // read from this list and not from `role`. Sage's maxRun of 1 IS the
  // document's "sage never on two consecutive slides".
  grounds: [
    { value: "plaster", share: 0.5, maxRun: 3 },
    { value: "sage", share: 0.33, maxRun: 1 },
    { value: "ink", share: 0.17, maxRun: 2 },
  ],

  // Section 5 — the type scale, authored for a 1080px field.
  //
  // TWO DELIBERATE DEPARTURES from the document, both for phone-feed legibility
  // at the client's request:
  // 1. (2026-09-08) headline is 64px here, not the document's 50 — social posts
  //    are read at thumbnail size in a feed, where 50px on a 1080 field is
  //    merely legible rather than the emphasis a headline is for.
  // 2. (2026-12-22) body is raised from 23px to 28px (with subhead 30 -> 35px
  //    and label 15 -> 18px to hold the hierarchy) — 21–24px on a 1080 canvas
  //    renders at ~7–8px on a phone screen and made generated body paragraphs
  //    hard to read. Changing the SCALE rather than only the prompt is what
  //    makes it hold.
  type: {
    display: { size: 84, leading: 0.96, tracking: -0.035, weight: 600 },
    headline: { size: 64, leading: 1.02, tracking: -0.03, weight: 600 },
    subhead: { size: 35, leading: 1.26, tracking: -0.01, weight: 500 },
    body: { size: 28, leading: 1.46, tracking: 0, weight: 400 },
    label: { size: 18, leading: 1, tracking: 0.2, weight: 600, upper: true },
  },

  // Section 7 — six columns on a 1080px field. Margins 76, gutters 28, which
  // makes each column 131.33px; the document rounds it to 131.
  grid: { columns: 6, margin: 76, gutter: 28, field: 1080 },

  // Section 8 — the house grade. Percentages in the document, multipliers
  // here (52% -> 0.52).
  photo: {
    saturate: 0.52,
    contrast: 0.9,
    brightness: 1.06,
    wash: { hex: "#b0844f", alpha: 0.07 },
  },

  // Section 4 — contrast stated as rules, plus the one value that fails as
  // text on every ground it could sit on (section 10, gotcha 3).
  rules: {
    minContrastBody: 4.5,
    minContrastLarge: 3,
    neverType: ["timber"],
  },
};

/**
 * Inspire Health & Fitness (Clonmel) — Black, Paper & Gold coaching system.
 * Condensed Anton display paired with crisp Inter body copy, dark photographic
 * posters alternating with warm paper editorial slides, and disciplined gold
 * rules and accent emphasis lines.
 */
export const INSPIRE_DESIGN_SYSTEM: DesignSystem = {
  version: 1,
  font: "Anton",
  bodyFont: "Inter",
  templates: [],
  motifs: [
    "A full-bleed dark-scrimmed gym photograph with a condensed Anton display headline, one emphasis line in gold, a clean Inter subhead, and a crisp swipe footer.",
    "A warm paper editorial slide with a short gold accent bar under the headline and three generously spaced numbered rows (01, 02, 03) separated by subtle hairlines.",
    "A framed landscape gym photograph inset on a matte black ground with a bold display headline and a clean bordered CTA callout box beneath.",
    "A high-contrast dark card featuring a real 5-star Google review quote with five gold stars and clear member attribution.",
  ],
  values: [
    { key: "black", hex: "#0b0b0b", role: "ground" },
    { key: "paper", hex: "#f7f7f4", role: "ground" },
    { key: "ink", hex: "#111111", role: "type" },
    { key: "chalk", hex: "#ffffff", role: "type" },
    { key: "gold", hex: "#d4af37", role: "accent" },
    { key: "graphite", hex: "#6b6b66", role: "type" },
  ],
  grounds: [
    { value: "black", share: 0.5, maxRun: 2 },
    { value: "paper", share: 0.5, maxRun: 2 },
  ],
  type: {
    display: { size: 96, leading: 0.94, tracking: 0.01, weight: 400, upper: true },
    headline: { size: 68, leading: 1.0, tracking: 0.01, weight: 400, upper: true },
    subhead: { size: 34, leading: 1.28, tracking: -0.01, weight: 700 },
    body: { size: 29, leading: 1.44, tracking: 0, weight: 400 },
    label: { size: 18, leading: 1.1, tracking: 0.16, weight: 700, upper: true },
  },
  grid: { columns: 6, margin: 72, gutter: 24, field: 1080 },
  photo: {
    saturate: 0.92,
    contrast: 1.08,
    brightness: 0.96,
  },
  rules: {
    minContrastBody: 4.5,
    minContrastLarge: 3,
    neverType: [],
  },
};

/** Presets by a stable id, for seeding. */
export const DESIGN_SYSTEM_PRESETS: Record<string, DesignSystem> = {
  "optimal-health": OPTIMAL_HEALTH_DESIGN_SYSTEM,
  inspire: INSPIRE_DESIGN_SYSTEM,
};
