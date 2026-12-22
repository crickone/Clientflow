import "server-only";

import fs from "node:fs";
import sharp from "sharp";

import { loadDesignFonts, resolveFamily, type DesignFamily } from "@/lib/design/fonts";
import { renderDesignToPng } from "@/lib/design/renderDesign";
import { normalizeHexColor } from "@/lib/video/styleModel";
import type { VideoBrandStyle } from "@/lib/video/brandStyle";

/**
 * Satori + Sharp motion graphics overlay generators for the FFmpeg video
 * pipeline.
 *
 * Production Railway Linux `ffmpeg-static` 7.0.2 is built WITHOUT `drawtext`,
 * so all motion graphics (Hook Title Banner, Lower-Third Callout, and
 * Tenant-Branded CTA End Card) are rendered server-side to crisp RGBA PNGs
 * using the existing Satori design pipeline and composited/concatenated in
 * FFmpeg with `overlay` and `concat`.
 *
 * When a tenant's DesignSystem-derived `brandStyle` is passed (e.g. Optimal
 * Health's calm light Plaster/Sage/Ink/Timber system, or Inspire's high-
 * contrast dark Black/Chalk/Gold/Anton system), every banner, lower-third, and
 * end card renders directly in that brand's real colours and typography.
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function mapHeadingFontFamily(headingFont?: string | null): DesignFamily {
  const raw = (headingFont ?? "").trim();
  const key = raw.toLowerCase();
  if (key === "playfair" || key === "playfair display") return "Playfair Display";
  if (key === "space-grotesk" || key === "space grotesk") return "Space Grotesk";
  if (key === "manrope") return "Manrope";
  if (key === "archivo") return "Archivo";
  if (key === "fraunces") return "Fraunces";
  if (key === "anton" || key === "bebas" || key === "bebas neue") return "Anton";
  return resolveFamily(raw);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Pick crisp dark or light foreground ink for text sitting on `accentHex`. */
function contrastInkOn(hex: string): string {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (v: number) =>
    v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.36 ? "#0a0c10" : "#ffffff";
}

async function ensureRgbaExact(
  png: Buffer,
  width: number,
  height: number,
): Promise<Buffer> {
  const meta = await sharp(png).metadata();
  if (meta.width === width && meta.height === height && meta.channels === 4) {
    return png;
  }
  return sharp(png)
    .ensureAlpha()
    .resize(width, height, { fit: "fill" })
    .png()
    .toBuffer();
}

/**
 * Prepare a raster logo as a sized PNG data URI for embedding inside a light
 * or dark branded end card:
 * - On a DARK ground: very dark marks (lum < 42) are re-tinted to off-white.
 * - On a LIGHT ground: very light/white marks (lum > 205) are re-tinted to
 *   the brand's `inkHex` (e.g. Optimal Health's `#24231f`) so a white header
 *   logo never vanishes on Plaster!
 */
async function prepareLogoDataUri(
  logoPath: string,
  maxWidth: number,
  maxHeight: number,
  opts: { isLightGround?: boolean; inkHex?: string } = {},
): Promise<{ dataUri: string; width: number; height: number } | null> {
  if (!logoPath || !fs.existsSync(logoPath)) return null;
  try {
    const resized = sharp(logoPath).resize(maxWidth, maxHeight, {
      fit: "inside",
      withoutEnlargement: false,
    });
    const { data, info } = await resized
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let opaqueCount = 0;
    let lumSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 40) {
        opaqueCount++;
        lumSum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
    }
    const avgLum = opaqueCount > 0 ? lumSum / opaqueCount : 128;

    let tintBg: string | null = null;
    if (opts.isLightGround) {
      if (opaqueCount > 0 && avgLum > 205) {
        tintBg = opts.inkHex ?? "#24231f";
      }
    } else if (opaqueCount > 0 && avgLum < 42) {
      tintBg = "#f4f5f7";
    }

    let pngBuf: Buffer;
    if (tintBg) {
      const alpha = await sharp(data, {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .extractChannel(3)
        .toBuffer();
      pngBuf = await sharp({
        create: {
          width: info.width,
          height: info.height,
          channels: 3,
          background: tintBg,
        },
      })
        .joinChannel(alpha, {
          raw: { width: info.width, height: info.height, channels: 1 },
        })
        .png()
        .toBuffer();
    } else {
      pngBuf = await sharp(data, {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .png()
        .toBuffer();
    }

    return {
      dataUri: `data:image/png;base64,${pngBuf.toString("base64")}`,
      width: info.width,
      height: info.height,
    };
  } catch {
    return null;
  }
}

export interface HookBannerInput {
  title: string;
  accentHex?: string | null;
  width: number;
  height: number;
  headingFont?: string | null;
  brandStyle?: VideoBrandStyle | null;
}

/**
 * Full-frame transparent PNG with a polished top-third editorial hook banner,
 * placed below Instagram/TikTok top UI margins (~11% from top on 9:16).
 */
export async function renderHookBannerPng(input: HookBannerInput): Promise<Buffer> {
  const { width, height, brandStyle } = input;
  const accent =
    brandStyle?.accentHex ?? normalizeHexColor(input.accentHex) ?? "#ff6a32";
  const headingFamily = mapHeadingFontFamily(
    brandStyle?.headingFont ?? input.headingFont,
  );
  const bodyFamily = mapHeadingFontFamily(brandStyle?.bodyFont ?? "Inter");
  const fonts = await loadDesignFonts(headingFamily, bodyFamily);

  const isPortrait = height > width;
  const topOffset = Math.round(height * (isPortrait ? 0.115 : 0.085));
  const titleText = input.title.trim();
  const baseFontSize = Math.round(
    width * (titleText.length > 42 ? 0.038 : titleText.length > 26 ? 0.045 : 0.052),
  );
  const padX = Math.round(width * 0.048);
  const padY = Math.round(width * 0.028);

  if (brandStyle?.isLightEditorial) {
    // Clean, calm editorial card (e.g. Optimal Health Plaster + Ink + Timber hairline)
    const cardBg = hexToRgba(brandStyle.surfaceHex, 0.94);
    const borderCol = hexToRgba(brandStyle.inkHex, 0.12);
    const ruleW = Math.round(width * 0.09);
    const radius = Math.round(width * 0.014);

    const html = `
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-start;width:${width}px;height:${height}px;background:transparent;padding-top:${topOffset}px;padding-left:${Math.round(width * 0.07)}px;padding-right:${Math.round(width * 0.07)}px;">
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;max-width:${Math.round(width * 0.86)}px;background:${cardBg};border:1.5px solid ${borderCol};border-radius:${radius}px;padding:${padY}px ${padX}px;">
          <div style="display:flex;width:${ruleW}px;height:3px;background:${accent};margin-bottom:${Math.round(width * 0.016)}px;"></div>
          <div style="display:flex;font-family:${headingFamily};font-size:${baseFontSize}px;font-weight:600;line-height:1.15;letter-spacing:-0.025em;color:${brandStyle.inkHex};text-align:center;">${escapeHtml(titleText)}</div>
        </div>
      </div>
    `;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgbaExact(raw, width, height);
  }

  const surfaceBg = brandStyle?.surfaceHex
    ? hexToRgba(brandStyle.surfaceHex, 0.9)
    : "rgba(10,12,16,0.86)";
  const textCol = brandStyle?.inkHex ?? "#ffffff";
  const barW = Math.round(width * 0.085);
  const barH = Math.max(4, Math.round(width * 0.005));
  const radius = Math.round(width * 0.018);

  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-start;width:${width}px;height:${height}px;background:transparent;padding-top:${topOffset}px;padding-left:${Math.round(width * 0.07)}px;padding-right:${Math.round(width * 0.07)}px;">
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;max-width:${Math.round(width * 0.86)}px;background:${surfaceBg};border:1.5px solid rgba(255,255,255,0.14);border-radius:${radius}px;padding:${padY}px ${padX}px;">
        <div style="display:flex;width:${barW}px;height:${barH}px;border-radius:999px;background:${accent};margin-bottom:${Math.round(width * 0.016)}px;"></div>
        <div style="display:flex;font-family:${headingFamily};font-size:${baseFontSize}px;font-weight:700;line-height:1.14;letter-spacing:-0.015em;color:${textCol};text-align:center;">${escapeHtml(titleText)}</div>
      </div>
    </div>
  `;

  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgbaExact(raw, width, height);
}

export interface LowerThirdInput {
  title: string;
  subtitle?: string | null;
  accentHex?: string | null;
  width: number;
  height: number;
  headingFont?: string | null;
  brandStyle?: VideoBrandStyle | null;
}

/**
 * Full-frame transparent PNG with a bottom-left editorial speaker/service
 * callout card sitting cleanly above the caption safe zone.
 */
export async function renderLowerThirdPng(input: LowerThirdInput): Promise<Buffer> {
  const { width, height, brandStyle } = input;
  const accent =
    brandStyle?.accentHex ?? normalizeHexColor(input.accentHex) ?? "#ff6a32";
  const headingFamily = mapHeadingFontFamily(
    brandStyle?.headingFont ?? input.headingFont,
  );
  const bodyFamily = mapHeadingFontFamily(brandStyle?.bodyFont ?? "Inter");
  const fonts = await loadDesignFonts(headingFamily, bodyFamily);

  const isPortrait = height > width;
  const bottomOffset = Math.round(height * (isPortrait ? 0.30 : 0.25));
  const leftOffset = Math.round(width * 0.06);
  const titleSize = Math.round(width * 0.036);
  const subtitleSize = Math.round(width * 0.025);
  const barWidth = Math.max(6, Math.round(width * 0.008));
  const padX = Math.round(width * 0.028);
  const padY = Math.round(width * 0.02);
  const radius = Math.round(width * 0.014);
  const subtitle = (input.subtitle ?? "").trim();

  const isLight = Boolean(brandStyle?.isLightEditorial);
  const cardBg = isLight
    ? hexToRgba(brandStyle!.surfaceHex, 0.95)
    : brandStyle?.surfaceHex
      ? hexToRgba(brandStyle.surfaceHex, 0.9)
      : "rgba(10,12,16,0.88)";
  const borderCol = isLight
    ? hexToRgba(brandStyle!.inkHex, 0.14)
    : "rgba(255,255,255,0.14)";
  const titleCol = brandStyle?.inkHex ?? "#ffffff";
  const subCol = isLight ? brandStyle!.mutedInkHex : "rgba(242,244,247,0.8)";

  const subtitleHtml = subtitle
    ? `<div style="display:flex;font-family:${bodyFamily};font-size:${subtitleSize}px;font-weight:500;line-height:1.25;color:${subCol};margin-top:${Math.round(width * 0.006)}px;">${escapeHtml(subtitle)}</div>`
    : "";

  const html = `
    <div style="display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-end;width:${width}px;height:${height}px;background:transparent;padding-bottom:${bottomOffset}px;padding-left:${leftOffset}px;padding-right:${leftOffset}px;">
      <div style="display:flex;flex-direction:row;align-items:stretch;max-width:${Math.round(width * 0.78)}px;background:${cardBg};border:1.5px solid ${borderCol};border-radius:${radius}px;overflow:hidden;">
        <div style="display:flex;width:${barWidth}px;background:${accent};"></div>
        <div style="display:flex;flex-direction:column;justify-content:center;padding:${padY}px ${padX}px;">
          <div style="display:flex;font-family:${headingFamily};font-size:${titleSize}px;font-weight:${isLight ? 600 : 700};line-height:1.18;letter-spacing:-0.015em;color:${titleCol};">${escapeHtml(input.title.trim())}</div>
          ${subtitleHtml}
        </div>
      </div>
    </div>
  `;

  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgbaExact(raw, width, height);
}

export interface BrandedEndCardInput {
  businessName?: string | null;
  headline: string;
  cta: string;
  contact: string;
  accentHex?: string | null;
  logoPath?: string | null;
  width: number;
  height: number;
  headingFont?: string | null;
  brandStyle?: VideoBrandStyle | null;
}

/**
 * Full-frame CTA end card styled directly from the tenant's DesignSystem
 * (light architectural editorial for Plaster/Sage/Paper brands; high-contrast
 * dark poster for dark/athletic brands).
 */
export async function renderBrandedEndCardPng(
  input: BrandedEndCardInput,
): Promise<Buffer> {
  const { width, height, brandStyle } = input;
  const accent =
    brandStyle?.accentHex ?? normalizeHexColor(input.accentHex) ?? "#ff6a32";
  const headingFamily = mapHeadingFontFamily(
    brandStyle?.headingFont ?? input.headingFont,
  );
  const bodyFamily = mapHeadingFontFamily(brandStyle?.bodyFont ?? "Inter");
  const fonts = await loadDesignFonts(headingFamily, bodyFamily);

  const isLight = Boolean(brandStyle?.isLightEditorial);
  const logo = input.logoPath
    ? await prepareLogoDataUri(
        input.logoPath,
        Math.round(width * 0.42),
        Math.round(height * 0.11),
        { isLightGround: isLight, inkHex: brandStyle?.inkHex },
      )
    : null;

  const businessName = (input.businessName ?? "").trim();
  const headline = input.headline.trim() || businessName || "Get Started";
  const cta = input.cta.trim();
  const contact = input.contact.trim();

  const padX = Math.round(width * 0.09);
  const headlineSize = Math.round(width * (headline.length > 34 ? 0.054 : 0.066));
  const eyebrowSize = Math.round(width * 0.022);
  const ctaFontSize = Math.round(width * 0.032);
  const contactSize = Math.round(width * 0.028);
  const frameInset = Math.round(width * 0.045);
  const gapLg = Math.round(height * 0.032);
  const accentLineW = Math.round(width * 0.12);

  if (isLight && brandStyle) {
    // Calm architectural editorial end card (e.g. Optimal Health Sage Field):
    // Plaster ground, real ink logo, thin Timber hairline rule, Ink typography,
    // high-contrast Ink CTA pill, and a quiet Sage footer band carrying contact info.
    const bandHeight = Math.round(height * 0.15);
    const hasDistinctTint =
      brandStyle.tintHex.toLowerCase() !== brandStyle.surfaceHex.toLowerCase();
    const footerBandBg = hasDistinctTint
      ? brandStyle.tintHex
      : hexToRgba(brandStyle.inkHex, 0.06);

    const logoOrEyebrow = logo
      ? `<div style="display:flex;align-items:center;justify-content:center;margin-bottom:${Math.round(gapLg * 1.1)}px;"><img src="${logo.dataUri}" style="width:${logo.width}px;height:${logo.height}px;object-fit:contain;" /></div>`
      : businessName && businessName.toLowerCase() !== headline.toLowerCase()
        ? `<div style="display:flex;font-family:${bodyFamily};font-size:${eyebrowSize}px;font-weight:600;letter-spacing:0.2em;text-transform:uppercase;color:${brandStyle.mutedInkHex};margin-bottom:${Math.round(gapLg * 0.8)}px;text-align:center;">${escapeHtml(businessName)}</div>`
        : "";

    const ctaHtml = cta
      ? `<div style="display:flex;align-items:center;justify-content:center;background:${brandStyle.inkHex};color:${brandStyle.surfaceHex};border-radius:999px;padding:${Math.round(width * 0.024)}px ${Math.round(width * 0.064)}px;font-family:${bodyFamily};font-size:${ctaFontSize}px;font-weight:600;letter-spacing:0.01em;margin-top:${Math.round(gapLg * 1.1)}px;">${escapeHtml(cta)}</div>`
      : "";

    const footerContent = [contact, !logo ? "" : businessName]
      .filter((s) => Boolean(s) && s.toLowerCase() !== headline.toLowerCase())
      .join("  ·  ");

    const html = `
      <div style="display:flex;position:relative;flex-direction:column;align-items:center;justify-content:center;width:${width}px;height:${height}px;background:${brandStyle.surfaceHex};padding-left:${padX}px;padding-right:${padX}px;padding-bottom:${bandHeight}px;">
        ${logoOrEyebrow}
        <div style="display:flex;width:${accentLineW}px;height:3px;background:${accent};margin-bottom:${Math.round(gapLg * 0.9)}px;"></div>
        <div style="display:flex;max-width:${Math.round(width * 0.82)}px;font-family:${headingFamily};font-size:${headlineSize}px;font-weight:600;line-height:1.08;letter-spacing:-0.03em;color:${brandStyle.inkHex};text-align:center;">${escapeHtml(headline)}</div>
        ${ctaHtml}
        <div style="display:flex;position:absolute;bottom:0px;left:0px;right:0px;height:${bandHeight}px;background:${footerBandBg};border-top:2px solid ${hexToRgba(accent, 0.55)};align-items:center;justify-content:center;padding-left:${padX}px;padding-right:${padX}px;">
          <div style="display:flex;font-family:${bodyFamily};font-size:${contactSize}px;font-weight:500;letter-spacing:0.02em;color:${brandStyle.inkHex};text-align:center;">${escapeHtml(footerContent || businessName)}</div>
        </div>
      </div>
    `;

    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgbaExact(raw, width, height);
  }

  // Dark / high-contrast brand end card (e.g. Inspire Evidence, Bold, or default)
  const ctaInk = contrastInkOn(accent);
  const bgCss = brandStyle?.surfaceHex
    ? brandStyle.surfaceHex
    : "linear-gradient(160deg, #0b0c10 0%, #141821 55%, #090a0d 100%)";
  const inkCol = brandStyle?.inkHex ?? "#ffffff";

  const logoOrEyebrow = logo
    ? `<div style="display:flex;align-items:center;justify-content:center;margin-bottom:${gapLg}px;"><img src="${logo.dataUri}" style="width:${logo.width}px;height:${logo.height}px;object-fit:contain;" /></div>`
    : businessName && businessName.toLowerCase() !== headline.toLowerCase()
      ? `<div style="display:flex;font-family:${bodyFamily};font-size:${eyebrowSize}px;font-weight:600;letter-spacing:0.2em;text-transform:uppercase;color:rgba(245,246,248,0.68);margin-bottom:${Math.round(gapLg * 0.7)}px;text-align:center;">${escapeHtml(businessName)}</div>`
      : "";

  const ctaHtml = cta
    ? `<div style="display:flex;align-items:center;justify-content:center;background:${accent};color:${ctaInk};border-radius:999px;padding:${Math.round(width * 0.024)}px ${Math.round(width * 0.062)}px;font-family:${bodyFamily};font-size:${ctaFontSize}px;font-weight:700;letter-spacing:0.015em;margin-top:${gapLg}px;">${escapeHtml(cta)}</div>`
    : "";

  const contactHtml = contact
    ? `<div style="display:flex;font-family:${bodyFamily};font-size:${contactSize}px;font-weight:500;color:rgba(245,246,248,0.82);margin-top:${Math.round(gapLg * 0.85)}px;text-align:center;">${escapeHtml(contact)}</div>`
    : "";

  const footerHtml =
    logo && businessName && businessName.toLowerCase() !== headline.toLowerCase()
      ? `<div style="display:flex;position:absolute;bottom:${Math.round(height * 0.075)}px;left:0px;right:0px;justify-content:center;font-family:${bodyFamily};font-size:${Math.round(width * 0.022)}px;font-weight:500;letter-spacing:0.16em;text-transform:uppercase;color:rgba(245,246,248,0.52);">${escapeHtml(businessName)}</div>`
      : "";

  const html = `
    <div style="display:flex;position:relative;flex-direction:column;align-items:center;justify-content:center;width:${width}px;height:${height}px;background:${bgCss};padding:${frameInset}px ${padX}px;">
      <div style="display:flex;position:absolute;top:${frameInset}px;left:${frameInset}px;right:${frameInset}px;bottom:${frameInset}px;border:1.5px solid rgba(255,255,255,0.09);border-radius:${Math.round(width * 0.024)}px;"></div>
      <div style="display:flex;width:${accentLineW}px;height:5px;border-radius:999px;background:${accent};margin-bottom:${Math.round(gapLg * 0.9)}px;"></div>
      ${logoOrEyebrow}
      <div style="display:flex;max-width:${Math.round(width * 0.82)}px;font-family:${headingFamily};font-size:${headlineSize}px;font-weight:700;line-height:1.12;letter-spacing:-0.02em;color:${inkCol};text-align:center;">${escapeHtml(headline)}</div>
      ${ctaHtml}
      ${contactHtml}
      ${footerHtml}
    </div>
  `;

  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgbaExact(raw, width, height);
}

/**
 * Feather-smooth bottom gradient scrim PNG composited underneath sleek brand /
 * editorial captions so refined typography stays effortless to read over bright
 * clinic or studio footage without heavy black comic strokes or boxy bars.
 */
export async function renderCaptionScrimPng(input: {
  width: number;
  height: number;
  brandStyle?: VideoBrandStyle | null;
}): Promise<Buffer> {
  const { width, height, brandStyle } = input;
  const isLightBrand = Boolean(brandStyle?.isLightEditorial);
  // Subtle warm-charcoal fade for calm editorial brands; slightly deeper obsidian for dark/athletic brands.
  const bottomAlpha = isLightBrand ? 0.64 : 0.68;
  const midAlpha = isLightBrand ? 0.30 : 0.34;
  const rgb = isLightBrand ? "24,23,20" : "10,11,14";
  const scrimH = Math.round(height * 0.42);

  const html = `
    <div style="display:flex;flex-direction:column;justify-content:flex-end;width:${width}px;height:${height}px;background:transparent;">
      <div style="display:flex;width:${width}px;height:${scrimH}px;background:linear-gradient(180deg, rgba(${rgb},0) 0%, rgba(${rgb},${midAlpha}) 48%, rgba(${rgb},${bottomAlpha}) 100%);"></div>
    </div>
  `;
  const fonts = await loadDesignFonts("Inter");
  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgbaExact(raw, width, height);
}
