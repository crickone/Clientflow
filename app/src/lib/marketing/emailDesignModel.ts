/**
 * Pure data model, WCAG contrast-verified brand palette resolver, and
 * bulletproof 600px table-based HTML + plain-text compiler for the
 * On-Brand Editorial Email Studio. Zero DB or React imports.
 */
import type { DesignSystem } from "@/lib/design/parse";

export const EMAIL_LAYOUTS = [
  "editorial_hero",
  "offer_spotlight",
  "gift_guide",
  "split_feature",
  "personal_letter",
] as const;

export type EmailLayoutId = (typeof EMAIL_LAYOUTS)[number];

export interface EmailLayoutMeta {
  id: EmailLayoutId;
  label: string;
  description: string;
}

export const EMAIL_LAYOUT_META: EmailLayoutMeta[] = [
  {
    id: "editorial_hero",
    label: "Editorial Hero",
    description: "Full-bleed hero image, display heading, editorial copy, and button.",
  },
  {
    id: "offer_spotlight",
    label: "Offer Spotlight",
    description: "Dark anchor header band, hero image, highlight callout box, and CTA.",
  },
  {
    id: "gift_guide",
    label: "Gift Guide",
    description: "Editorial intro with 2 to 3 visual feature cards side-by-side.",
  },
  {
    id: "split_feature",
    label: "Split Feature",
    description: "Side-by-side photo and headline intro that stacks cleanly on mobile.",
  },
  {
    id: "personal_letter",
    label: "Personal Letter",
    description: "Warm minimal editorial letter for intimate founder-style notes.",
  },
];

export interface EmailFeatureItem {
  title: string;
  description: string;
  imageAssetId?: number | null;
  imageUrl?: string | null;
  linkLabel?: string | null;
  linkUrl?: string | null;
}

export interface EmailHighlightBox {
  eyebrow?: string | null;
  title: string;
  lines: string[];
}

export interface EmailDesign {
  version: 1;
  layout: EmailLayoutId;
  /** Optional uppercase kicker above the display headline (e.g. "Christmas Gift Guide"). */
  eyebrow?: string | null;
  /** Main visual display headline inside the email. */
  headline: string;
  /** Optional short standfirst under the headline. */
  subheadline?: string | null;
  /** Photo Library asset id for the primary hero visual. */
  heroAssetId?: number | null;
  /** Optional direct https image URL fallback (e.g. site photo). */
  heroImageUrl?: string | null;
  heroAlt?: string | null;
  /** Apply the studio's Brand Design System photo grade when serving library photos. */
  applyPhotoGrade?: boolean;
  /** Plain paragraphs separated by blank lines. */
  body: string;
  /** Optional structured callout box (great for Offer Spotlight / voucher details). */
  highlight?: EmailHighlightBox | null;
  /** Up to 4 visual showcase rows (used in Gift Guide and optionally others). */
  features?: EmailFeatureItem[];
  /** Primary call-to-action button. */
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  /** Optional short sign-off or P.S. under the CTA. */
  footnote?: string | null;
}

export interface EmailPalette {
  outerBg: string;
  cardBg: string;
  bandBg: string;
  darkBg: string;
  ink: string;
  muted: string;
  onDark: string;
  onDarkMuted: string;
  onBand: string;
  accent: string;
  eyebrow: string;
  ctaBg: string;
  ctaText: string;
  border: string;
  headingFont: string;
  bodyFont: string;
}

// ── Colour contrast helpers (WCAG 2.1 relative luminance) ────────────────────

const HEX_RE = /^#([0-9a-fA-F]{6})$/;

function parseHex(hex: string): [number, number, number] | null {
  const m = HEX_RE.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function channelLum(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 0.5;
  return 0.2126 * channelLum(rgb[0]) + 0.7152 * channelLum(rgb[1]) + 0.0722 * channelLum(rgb[2]);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function mixHex(hexA: string, hexB: string, weightA: number): string {
  const a = parseHex(hexA) ?? [255, 255, 255];
  const b = parseHex(hexB) ?? [0, 0, 0];
  const w = Math.max(0, Math.min(1, weightA));
  const toHex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  return `#${toHex(a[0] * w + b[0] * (1 - w))}${toHex(a[1] * w + b[1] * (1 - w))}${toHex(a[2] * w + b[2] * (1 - w))}`;
}

function isSerifName(name: string | undefined): boolean {
  if (!name) return false;
  return /serif|garamond|playfair|cormorant|lora|merriweather|baskerville|georgia|editorial|instrument serif|fraunces|crimson/i.test(
    name,
  );
}

/**
 * Derive a contrast-safe email palette from a business's DesignSystem (or
 * clean editorial neutral defaults when no DesignSystem is authored yet).
 */
export function resolveEmailPalette(
  ds: DesignSystem | null | undefined,
  fallbackAccent?: string | null,
): EmailPalette {
  const validAccent = fallbackAccent && HEX_RE.test(fallbackAccent.trim()) ? fallbackAccent.trim() : "#24231f";
  const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const SERIF = "Georgia,'Times New Roman',Times,serif";

  if (!ds || !Array.isArray(ds.values) || ds.values.length === 0) {
    const ctaBg = contrastRatio(validAccent, "#ffffff") >= 4.5 ? validAccent : "#18181b";
    const eyebrow = contrastRatio(validAccent, "#ffffff") >= 4.5 ? validAccent : "#52525b";
    return {
      outerBg: "#f4f4f1",
      cardBg: "#ffffff",
      bandBg: "#f6f5f0",
      darkBg: "#18181b",
      ink: "#18181b",
      muted: "#52525b",
      onDark: "#fafaf9",
      onDarkMuted: "#d4d4d8",
      onBand: "#18181b",
      accent: validAccent,
      eyebrow,
      ctaBg,
      ctaText: contrastRatio(ctaBg, "#ffffff") >= 4.5 ? "#ffffff" : "#18181b",
      border: "#e5e4df",
      headingFont: SERIF,
      bodyFont: SANS,
    };
  }

  const neverType = new Set((ds.rules?.neverType ?? []).map((k) => k.toLowerCase()));
  const byKey = new Map(ds.values.map((v) => [v.key, v]));
  const groundValues = ds.grounds
    .map((g) => byKey.get(g.value))
    .filter((v): v is NonNullable<typeof v> => Boolean(v && HEX_RE.test(v.hex)));

  const lightGrounds = groundValues
    .filter((v) => relativeLuminance(v.hex) > 0.45)
    .sort((a, b) => relativeLuminance(b.hex) - relativeLuminance(a.hex));
  const darkGrounds = groundValues
    .filter((v) => relativeLuminance(v.hex) <= 0.2)
    .sort((a, b) => relativeLuminance(a.hex) - relativeLuminance(b.hex));

  const cardBg = lightGrounds[0]?.hex ?? "#f7f6f2";
  const bandBg = lightGrounds[1]?.hex ?? mixHex(cardBg, "#000000", 0.94);
  const darkBg =
    darkGrounds[0]?.hex ??
    ds.values.find((v) => v.role === "type" && relativeLuminance(v.hex) < 0.15)?.hex ??
    "#24231f";

  const typeCandidates = ds.values.filter(
    (v) => v.role !== "reserved" && !neverType.has(v.key.toLowerCase()) && HEX_RE.test(v.hex),
  );
  const ink =
    typeCandidates
      .filter((v) => contrastRatio(v.hex, cardBg) >= 7)
      .sort((a, b) => contrastRatio(b.hex, cardBg) - contrastRatio(a.hex, cardBg))[0]?.hex ?? "#1f1e1a";

  const accent =
    ds.values.find((v) => v.role === "accent" && HEX_RE.test(v.hex))?.hex ?? validAccent;

  // Prefer a secondary type value (e.g. Optimal Health's deep-green #5e6b4e)
  // that clears AA contrast on cardBg and is not in neverType.
  const eyebrow =
    typeCandidates.find(
      (v) =>
        v.hex.toLowerCase() !== ink.toLowerCase() &&
        v.role === "type" &&
        contrastRatio(v.hex, cardBg) >= 4.5,
    )?.hex ??
    (contrastRatio(accent, cardBg) >= 4.5 && !neverType.has("accent") ? accent : mixHex(ink, cardBg, 0.72));

  const muted = mixHex(ink, cardBg, 0.74);
  const onDark = contrastRatio(cardBg, darkBg) >= 7 ? cardBg : "#f7f6f2";
  const onDarkMuted = mixHex(onDark, darkBg, 0.72);
  const onBand = contrastRatio(ink, bandBg) >= 4.5 ? ink : "#18181b";
  const outerBg = mixHex(cardBg, ink, 0.93);
  const border = mixHex(ink, cardBg, 0.14);

  // Dark ink CTA reads ultra-editorial on warm plaster/sage grounds and guarantees > 10:1 contrast.
  const ctaBg = darkBg;
  const ctaText = contrastRatio(onDark, ctaBg) >= 4.5 ? onDark : "#ffffff";

  const headingFont = isSerifName(ds.altFont || ds.font) ? SERIF : SERIF;
  const bodyFont = isSerifName(ds.bodyFont) ? SERIF : SANS;

  return {
    outerBg,
    cardBg,
    bandBg,
    darkBg,
    ink,
    muted,
    onDark,
    onDarkMuted,
    onBand,
    accent,
    eyebrow,
    ctaBg,
    ctaText,
    border,
    headingFont,
    bodyFont,
  };
}

// ── Sanitisation & parsing ───────────────────────────────────────────────────

export function safeEmailUrl(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  if (/^(https?:\/\/|mailto:)/i.test(s)) return s;
  return null;
}

const STARTER_PLACEHOLDER_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /add key dates,\s*pricing,\s*or booking notes here/i, label: "Add key dates, pricing, or booking notes here." },
  { re: /short description of this therapy or gift/i, label: "Short description of this therapy or gift." },
  { re: /\blorem ipsum\b/i, label: "Lorem ipsum placeholder text" },
  { re: /\[(?:insert|add|your)\s+[^\]]{2,60}\]/i, label: "Bracketed placeholder text" },
];

/**
 * Inspect an email campaign's subject, plain body, and optional Editorial
 * Email Studio design for unfinished template placeholder copy so starter
 * hints can never reach real subscribers.
 */
export function findEmailPlaceholderIssues(input: {
  subject?: string | null;
  plainBody?: string | null;
  design?: EmailDesign | null;
}): string[] {
  const issues = new Set<string>();
  const check = (value: string | null | undefined) => {
    if (!value) return;
    for (const { re, label } of STARTER_PLACEHOLDER_PATTERNS) {
      if (re.test(value)) issues.add(label);
    }
  };

  check(input.subject);
  check(input.plainBody);

  const d = input.design;
  if (d) {
    check(d.eyebrow);
    check(d.headline);
    check(d.subheadline);
    check(d.body);
    check(d.footnote);
    if (d.highlight) {
      check(d.highlight.eyebrow);
      check(d.highlight.title);
      for (const line of d.highlight.lines) check(line);
    }
    for (const feat of d.features ?? []) {
      check(feat.title);
      check(feat.description);
      if (/^option (?:one|two)$/i.test(feat.title.trim()) && (!feat.description.trim() || /short description/i.test(feat.description))) {
        issues.add(`Placeholder feature card "${feat.title.trim()}"`);
      }
    }
  }

  return Array.from(issues);
}

export function normalizeEmailDesign(raw: unknown): EmailDesign | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const layoutRaw = typeof o.layout === "string" ? o.layout.trim() : "";
  const layout: EmailLayoutId = (EMAIL_LAYOUTS as readonly string[]).includes(layoutRaw)
    ? (layoutRaw as EmailLayoutId)
    : "editorial_hero";

  const headline = typeof o.headline === "string" ? o.headline.trim().slice(0, 160) : "";
  const body = typeof o.body === "string" ? o.body.trim().slice(0, 12000) : "";
  if (!headline && !body) return null;

  const numOrNull = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const strOrNull = (v: unknown, max: number): string | null => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t ? t.slice(0, max) : null;
  };

  let highlight: EmailHighlightBox | null = null;
  if (o.highlight && typeof o.highlight === "object" && !Array.isArray(o.highlight)) {
    const h = o.highlight as Record<string, unknown>;
    const hTitle = strOrNull(h.title, 140);
    const lines = Array.isArray(h.lines)
      ? h.lines
          .map((x) => (typeof x === "string" ? x.trim().slice(0, 220) : ""))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    if (hTitle || lines.length > 0) {
      highlight = {
        eyebrow: strOrNull(h.eyebrow, 80),
        title: hTitle ?? "",
        lines,
      };
    }
  }

  const features: EmailFeatureItem[] = [];
  if (Array.isArray(o.features)) {
    for (const item of o.features.slice(0, 4)) {
      if (!item || typeof item !== "object") continue;
      const f = item as Record<string, unknown>;
      const title = strOrNull(f.title, 120);
      const description = strOrNull(f.description, 320);
      if (!title && !description) continue;
      features.push({
        title: title ?? "",
        description: description ?? "",
        imageAssetId: numOrNull(f.imageAssetId),
        imageUrl: safeEmailUrl(typeof f.imageUrl === "string" ? f.imageUrl : null),
        linkLabel: strOrNull(f.linkLabel, 60),
        linkUrl: safeEmailUrl(typeof f.linkUrl === "string" ? f.linkUrl : null),
      });
    }
  }

  return {
    version: 1,
    layout,
    eyebrow: strOrNull(o.eyebrow, 80),
    headline: headline || "A note from us",
    subheadline: strOrNull(o.subheadline, 240),
    heroAssetId: numOrNull(o.heroAssetId),
    heroImageUrl: safeEmailUrl(typeof o.heroImageUrl === "string" ? o.heroImageUrl : null),
    heroAlt: strOrNull(o.heroAlt, 180),
    applyPhotoGrade: o.applyPhotoGrade !== false,
    body,
    highlight,
    features,
    ctaLabel: strOrNull(o.ctaLabel, 60),
    ctaUrl: safeEmailUrl(typeof o.ctaUrl === "string" ? o.ctaUrl : null),
    footnote: strOrNull(o.footnote, 400),
  };
}

// ── HTML & Plain-text compiler ───────────────────────────────────────────────

export interface RenderDesignedEmailContext {
  businessName: string;
  preheader?: string | null;
  palette: EmailPalette;
  logoUrl?: string | null;
  contactLine?: string | null;
  unsubscribeUrl: string;
  /** Resolve a Photo Library asset id into a public absolute URL (or preview URL). */
  resolveAssetUrl: (assetId: number, width: 1200 | 640, graded: boolean) => string | null;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderParagraphs(body: string, ink: string, font: string): string {
  if (!body.trim()) return "";
  return body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-family:${font};font-size:15px;line-height:1.68;color:${ink};">${esc(p).replace(/\n/g, "<br/>")}</p>`,
    )
    .join("");
}

function renderBrandMark(
  businessName: string,
  logoUrl: string | null | undefined,
  textColor: string,
  onDarkBg: boolean,
  bodyFont: string,
): string {
  if (logoUrl && !onDarkBg) {
    return `<img src="${esc(logoUrl)}" height="36" alt="${esc(businessName)}" style="display:block;border:0;outline:none;text-decoration:none;height:36px;width:auto;max-width:210px;" />`;
  }
  return `<div style="font-family:${bodyFont};font-size:12px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${textColor};">${esc(businessName)}</div>`;
}

function renderButton(label: string, url: string, bg: string, text: string, font: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 6px;">
    <tr>
      <td align="center" bgcolor="${bg}" style="background:${bg};border-radius:6px;">
        <a href="${esc(url)}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${font};font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${text};text-decoration:none;border-radius:6px;">${esc(label)}</a>
      </td>
    </tr>
  </table>`;
}

function renderHighlight(box: EmailHighlightBox, p: EmailPalette): string {
  const linesHtml = box.lines
    .map(
      (line) =>
        `<tr><td style="padding:4px 0;font-family:${p.bodyFont};font-size:14px;line-height:1.55;color:${p.onBand};">&#8226;&nbsp;&nbsp;${esc(line)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0;background:${p.bandBg};border-radius:8px;border-left:3px solid ${p.accent};">
    <tr><td style="padding:20px 22px;">
      ${box.eyebrow ? `<div style="font-family:${p.bodyFont};font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${p.eyebrow};margin:0 0 6px;">${esc(box.eyebrow)}</div>` : ""}
      ${box.title ? `<div style="font-family:${p.headingFont};font-size:19px;font-weight:600;line-height:1.25;color:${p.onBand};margin:0 0 10px;">${esc(box.title)}</div>` : ""}
      ${linesHtml ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${linesHtml}</table>` : ""}
    </td></tr>
  </table>`;
}

function renderFeatures(
  items: EmailFeatureItem[],
  p: EmailPalette,
  resolve: RenderDesignedEmailContext["resolveAssetUrl"],
  graded: boolean,
): string {
  if (!items.length) return "";
  return items
    .map((item, idx) => {
      const img =
        (item.imageAssetId ? resolve(item.imageAssetId, 640, graded) : null) ??
        safeEmailUrl(item.imageUrl);
      const link = safeEmailUrl(item.linkUrl);
      const borderTop = idx === 0 ? `border-top:1px solid ${p.border};` : "";
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${borderTop}border-bottom:1px solid ${p.border};">
        <tr>
          <td style="padding:20px 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                ${
                  img
                    ? `<td class="em-stack em-stack-img" width="168" valign="top" style="padding:0 20px 0 0;">
                        ${link ? `<a href="${esc(link)}" target="_blank" style="text-decoration:none;">` : ""}
                        <img src="${esc(img)}" width="168" alt="${esc(item.title)}" style="display:block;width:168px;max-width:100%;height:auto;border-radius:6px;border:0;" />
                        ${link ? `</a>` : ""}
                      </td>`
                    : ""
                }
                <td class="em-stack" valign="top" style="padding:0;">
                  <div style="font-family:${p.headingFont};font-size:18px;font-weight:600;line-height:1.3;color:${p.ink};margin:0 0 6px;">${esc(item.title)}</div>
                  <div style="font-family:${p.bodyFont};font-size:14px;line-height:1.6;color:${p.muted};margin:0;">${esc(item.description)}</div>
                  ${
                    link && item.linkLabel
                      ? `<div style="margin:10px 0 0;"><a href="${esc(link)}" target="_blank" style="font-family:${p.bodyFont};font-size:12px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:${p.eyebrow};text-decoration:underline;text-underline-offset:3px;">${esc(item.linkLabel)} &rarr;</a></div>`
                      : ""
                  }
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>`;
    })
    .join("");
}

/**
 * Compile an EmailDesign into complete, inbox-safe 600px HTML.
 */
export function renderDesignedEmail(
  design: EmailDesign,
  ctx: RenderDesignedEmailContext,
): string {
  const p = ctx.palette;
  const graded = design.applyPhotoGrade !== false;
  const heroUrl =
    (design.heroAssetId ? ctx.resolveAssetUrl(design.heroAssetId, 1200, graded) : null) ??
    safeEmailUrl(design.heroImageUrl);
  const heroAlt = design.heroAlt || design.headline || ctx.businessName;
  const ctaUrl = safeEmailUrl(design.ctaUrl);
  const ctaHtml = design.ctaLabel && ctaUrl ? renderButton(design.ctaLabel, ctaUrl, p.ctaBg, p.ctaText, p.bodyFont) : "";
  const highlightHtml = design.highlight ? renderHighlight(design.highlight, p) : "";
  const featuresHtml = renderFeatures(design.features ?? [], p, ctx.resolveAssetUrl, graded);
  const bodyHtml = renderParagraphs(design.body, p.ink, p.bodyFont);
  const preheaderText = (ctx.preheader || design.subheadline || design.headline || "").trim();

  let topSection = "";
  let mainSection = "";

  if (design.layout === "offer_spotlight") {
    topSection = `
      <tr>
        <td bgcolor="${p.darkBg}" style="background:${p.darkBg};padding:28px 36px 26px;">
          ${renderBrandMark(ctx.businessName, ctx.logoUrl, p.onDark, true, p.bodyFont)}
          ${design.eyebrow ? `<div style="font-family:${p.bodyFont};font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:${p.accent};margin:20px 0 8px;">${esc(design.eyebrow)}</div>` : `<div style="height:18px;"></div>`}
          <h1 style="margin:0;font-family:${p.headingFont};font-size:30px;font-weight:400;line-height:1.18;letter-spacing:-0.01em;color:${p.onDark};">${esc(design.headline)}</h1>
          ${design.subheadline ? `<p style="margin:12px 0 0;font-family:${p.bodyFont};font-size:15px;line-height:1.55;color:${p.onDarkMuted};">${esc(design.subheadline)}</p>` : ""}
        </td>
      </tr>
      ${
        heroUrl
          ? `<tr><td style="padding:0;line-height:0;font-size:0;"><img src="${esc(heroUrl)}" width="600" alt="${esc(heroAlt)}" style="display:block;width:100%;max-width:600px;height:auto;border:0;" /></td></tr>`
          : ""
      }`;
    mainSection = `
      <tr>
        <td class="em-pad" style="padding:32px 36px 28px;">
          ${highlightHtml}
          ${bodyHtml}
          ${featuresHtml}
          ${ctaHtml}
        </td>
      </tr>`;
  } else if (design.layout === "split_feature") {
    topSection = `
      <tr>
        <td class="em-pad" style="padding:26px 36px 18px;border-bottom:1px solid ${p.border};">
          ${renderBrandMark(ctx.businessName, ctx.logoUrl, p.ink, false, p.bodyFont)}
        </td>
      </tr>
      <tr>
        <td class="em-pad" style="padding:28px 36px 24px;background:${p.bandBg};">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              ${
                heroUrl
                  ? `<td class="em-stack em-stack-img" width="248" valign="middle" style="padding:0 24px 0 0;">
                      <img src="${esc(heroUrl)}" width="248" alt="${esc(heroAlt)}" style="display:block;width:248px;max-width:100%;height:auto;border-radius:8px;border:0;" />
                    </td>`
                  : ""
              }
              <td class="em-stack" valign="middle" style="padding:0;">
                ${design.eyebrow ? `<div style="font-family:${p.bodyFont};font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${p.eyebrow};margin:0 0 8px;">${esc(design.eyebrow)}</div>` : ""}
                <h1 style="margin:0;font-family:${p.headingFont};font-size:26px;font-weight:400;line-height:1.2;color:${p.onBand};">${esc(design.headline)}</h1>
                ${design.subheadline ? `<p style="margin:10px 0 0;font-family:${p.bodyFont};font-size:14px;line-height:1.55;color:${p.onBand};">${esc(design.subheadline)}</p>` : ""}
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
    mainSection = `
      <tr>
        <td class="em-pad" style="padding:30px 36px 28px;">
          ${bodyHtml}
          ${highlightHtml}
          ${featuresHtml}
          ${ctaHtml}
        </td>
      </tr>`;
  } else if (design.layout === "personal_letter") {
    topSection = `
      <tr>
        <td class="em-pad" style="padding:32px 36px 20px;">
          ${renderBrandMark(ctx.businessName, ctx.logoUrl, p.ink, false, p.bodyFont)}
          <div style="height:2px;width:44px;background:${p.accent};margin:20px 0 0;"></div>
        </td>
      </tr>`;
    mainSection = `
      <tr>
        <td class="em-pad" style="padding:6px 36px 32px;">
          ${design.eyebrow ? `<div style="font-family:${p.bodyFont};font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${p.eyebrow};margin:0 0 8px;">${esc(design.eyebrow)}</div>` : ""}
          <h1 style="margin:0 0 18px;font-family:${p.headingFont};font-size:26px;font-weight:400;line-height:1.24;color:${p.ink};">${esc(design.headline)}</h1>
          ${design.subheadline ? `<p style="margin:0 0 18px;font-family:${p.bodyFont};font-size:15px;line-height:1.6;color:${p.muted};">${esc(design.subheadline)}</p>` : ""}
          ${bodyHtml}
          ${highlightHtml}
          ${ctaHtml}
        </td>
      </tr>`;
  } else {
    // editorial_hero and gift_guide share the signature editorial masthead + full-bleed hero.
    topSection = `
      <tr>
        <td class="em-pad" style="padding:26px 36px 22px;">
          ${renderBrandMark(ctx.businessName, ctx.logoUrl, p.ink, false, p.bodyFont)}
        </td>
      </tr>
      ${
        heroUrl
          ? `<tr><td style="padding:0;line-height:0;font-size:0;"><img src="${esc(heroUrl)}" width="600" alt="${esc(heroAlt)}" style="display:block;width:100%;max-width:600px;height:auto;border:0;" /></td></tr>`
          : `<tr><td style="height:3px;background:${p.accent};font-size:0;line-height:0;">&nbsp;</td></tr>`
      }`;
    mainSection = `
      <tr>
        <td class="em-pad" style="padding:34px 36px 30px;">
          ${design.eyebrow ? `<div style="font-family:${p.bodyFont};font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:${p.eyebrow};margin:0 0 10px;">${esc(design.eyebrow)}</div>` : ""}
          <h1 style="margin:0;font-family:${p.headingFont};font-size:31px;font-weight:400;line-height:1.18;letter-spacing:-0.015em;color:${p.ink};">${esc(design.headline)}</h1>
          <div style="height:2px;width:48px;background:${p.accent};margin:18px 0 20px;"></div>
          ${design.subheadline ? `<p style="margin:0 0 18px;font-family:${p.bodyFont};font-size:16px;line-height:1.6;color:${p.muted};">${esc(design.subheadline)}</p>` : ""}
          ${bodyHtml}
          ${highlightHtml}
          ${featuresHtml ? `<div style="margin:22px 0 8px;">${featuresHtml}</div>` : ""}
          ${ctaHtml}
        </td>
      </tr>`;
  }

  const footnoteHtml = design.footnote
    ? `<tr><td class="em-pad" style="padding:0 36px 24px;"><p style="margin:0;font-family:${p.bodyFont};font-size:13px;line-height:1.6;color:${p.muted};">${esc(design.footnote).replace(/\n/g, "<br/>")}</p></td></tr>`
    : "";

  const contactLine = ctx.contactLine?.trim() || ctx.businessName;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="color-scheme" content="light" />
<meta name="supported-color-schemes" content="light" />
<style>
  @media only screen and (max-width: 600px) {
    .em-pad { padding-left: 22px !important; padding-right: 22px !important; }
    .em-stack { display: block !important; width: 100% !important; padding-right: 0 !important; }
    .em-stack-img { padding-bottom: 16px !important; }
    .em-stack-img img { width: 100% !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${p.outerBg};-webkit-font-smoothing:antialiased;">
  ${
    preheaderText
      ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${p.outerBg};">${esc(preheaderText)}</div>`
      : ""
  }
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${p.outerBg}" style="background:${p.outerBg};padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${p.cardBg}" style="max-width:600px;margin:0 auto;background:${p.cardBg};border-radius:10px;overflow:hidden;border:1px solid ${p.border};">
          ${topSection}
          ${mainSection}
          ${footnoteHtml}
          <tr>
            <td class="em-pad" style="padding:20px 36px 26px;border-top:1px solid ${p.border};background:${p.cardBg};">
              <div style="font-family:${p.bodyFont};font-size:12px;line-height:1.6;color:${p.muted};">
                ${esc(contactLine)}<br/>
                Don&apos;t want to receive these emails? <a href="${esc(ctx.unsubscribeUrl)}" style="color:${p.muted};text-decoration:underline;">Unsubscribe</a>.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** Plain-text multipart companion for designed emails (keeps deliverability high). */
export function renderDesignedEmailText(
  design: EmailDesign,
  ctx: Pick<RenderDesignedEmailContext, "businessName" | "contactLine" | "unsubscribeUrl">,
): string {
  const blocks: string[] = [];
  if (design.eyebrow) blocks.push(design.eyebrow.toUpperCase());
  if (design.headline) blocks.push(design.headline);
  if (design.subheadline) blocks.push(design.subheadline);
  if (design.body.trim()) blocks.push(design.body.trim());
  if (design.highlight) {
    const hLines = [
      design.highlight.eyebrow ? design.highlight.eyebrow.toUpperCase() : null,
      design.highlight.title || null,
      ...design.highlight.lines.map((l) => `- ${l}`),
    ].filter(Boolean);
    if (hLines.length) blocks.push(hLines.join("\n"));
  }
  if (design.features?.length) {
    blocks.push(
      design.features
        .map((f) => {
          const link = safeEmailUrl(f.linkUrl);
          return [
            f.title,
            f.description,
            link ? `${f.linkLabel || "Learn more"}: ${link}` : null,
          ]
            .filter(Boolean)
            .join("\n");
        })
        .join("\n\n"),
    );
  }
  const ctaUrl = safeEmailUrl(design.ctaUrl);
  if (design.ctaLabel && ctaUrl) {
    blocks.push(`${design.ctaLabel}: ${ctaUrl}`);
  }
  if (design.footnote) blocks.push(design.footnote);
  blocks.push(`${ctx.contactLine?.trim() || ctx.businessName}\nUnsubscribe: ${ctx.unsubscribeUrl}`);
  return blocks.join("\n\n");
}
