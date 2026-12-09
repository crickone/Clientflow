import "server-only";

import fs from "node:fs";
import sharp from "sharp";

import { loadDesignFonts, resolveFamily, type DesignFamily } from "@/lib/design/fonts";
import { renderDesignToPng } from "@/lib/design/renderDesign";
import { normalizeHexColor } from "@/lib/video/styleModel";

/**
 * Satori + Sharp motion graphics overlay generators for the FFmpeg video
 * pipeline.
 *
 * Production Railway Linux `ffmpeg-static` 7.0.2 is built WITHOUT `drawtext`,
 * so all motion graphics (Hook Title Banner, Lower-Third Callout, and
 * Tenant-Branded CTA End Card) are rendered server-side to crisp RGBA PNGs
 * using the existing Satori design pipeline and composited/concatenated in
 * FFmpeg with `overlay` and `concat`.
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

/** Pick crisp dark or light foreground ink for text sitting on `accentHex`. */
function contrastInkOn(hex: string): string {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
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
 * Prepare a raster logo as a sized PNG data URI for embedding inside a dark
 * luxury end card. If the mark's opaque pixels are very dark (a black-ink
 * wordmark), flatten them to soft off-white so the logo remains legible on a
 * dark canvas.
 */
async function prepareLogoDataUri(
  logoPath: string,
  maxWidth: number,
  maxHeight: number,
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

    let pngBuf: Buffer;
    if (opaqueCount > 0 && lumSum / opaqueCount < 42) {
      // Pure dark ink mark: preserve its alpha geometry in soft off-white.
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
          background: "#f4f5f7",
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
}

/**
 * Full-frame transparent PNG with a polished top-third editorial hook banner,
 * placed below Instagram/TikTok top UI margins (~11% from top on 9:16).
 */
export async function renderHookBannerPng(input: HookBannerInput): Promise<Buffer> {
  const { width, height } = input;
  const accent = normalizeHexColor(input.accentHex) ?? "#ff6a32";
  const headingFamily = mapHeadingFontFamily(input.headingFont);
  const fonts = await loadDesignFonts(headingFamily, "Inter");

  const isPortrait = height > width;
  const topOffset = Math.round(height * (isPortrait ? 0.115 : 0.085));
  const titleText = input.title.trim();
  const baseFontSize = Math.round(
    width * (titleText.length > 42 ? 0.04 : titleText.length > 26 ? 0.048 : 0.054),
  );
  const padX = Math.round(width * 0.044);
  const padY = Math.round(width * 0.028);
  const barW = Math.round(width * 0.085);
  const barH = Math.max(5, Math.round(width * 0.006));
  const radius = Math.round(width * 0.022);

  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;justify-content:flex-start;width:${width}px;height:${height}px;background:transparent;padding-top:${topOffset}px;padding-left:${Math.round(width * 0.07)}px;padding-right:${Math.round(width * 0.07)}px;">
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;max-width:${Math.round(width * 0.86)}px;background:rgba(10,12,16,0.86);border:2px solid rgba(255,255,255,0.16);border-radius:${radius}px;padding:${padY}px ${padX}px;">
        <div style="display:flex;width:${barW}px;height:${barH}px;border-radius:999px;background:${accent};margin-bottom:${Math.round(width * 0.018)}px;"></div>
        <div style="display:flex;font-family:'${headingFamily}',Inter;font-size:${baseFontSize}px;font-weight:700;line-height:1.14;letter-spacing:-0.015em;color:#ffffff;text-align:center;">${escapeHtml(titleText)}</div>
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
}

/**
 * Full-frame transparent PNG with a bottom-left editorial speaker/service
 * callout card sitting cleanly above the caption safe zone.
 */
export async function renderLowerThirdPng(input: LowerThirdInput): Promise<Buffer> {
  const { width, height } = input;
  const accent = normalizeHexColor(input.accentHex) ?? "#ff6a32";
  const headingFamily = mapHeadingFontFamily(input.headingFont);
  const fonts = await loadDesignFonts(headingFamily, "Inter");

  const isPortrait = height > width;
  const bottomOffset = Math.round(height * (isPortrait ? 0.30 : 0.25));
  const leftOffset = Math.round(width * 0.06);
  const titleSize = Math.round(width * 0.036);
  const subtitleSize = Math.round(width * 0.025);
  const barWidth = Math.max(8, Math.round(width * 0.01));
  const padX = Math.round(width * 0.028);
  const padY = Math.round(width * 0.02);
  const radius = Math.round(width * 0.016);
  const subtitle = (input.subtitle ?? "").trim();

  const subtitleHtml = subtitle
    ? `<div style="display:flex;font-family:Inter;font-size:${subtitleSize}px;font-weight:500;line-height:1.25;color:rgba(242,244,247,0.8);margin-top:${Math.round(width * 0.006)}px;">${escapeHtml(subtitle)}</div>`
    : "";

  const html = `
    <div style="display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-end;width:${width}px;height:${height}px;background:transparent;padding-bottom:${bottomOffset}px;padding-left:${leftOffset}px;padding-right:${leftOffset}px;">
      <div style="display:flex;flex-direction:row;align-items:stretch;max-width:${Math.round(width * 0.78)}px;background:rgba(10,12,16,0.88);border:2px solid rgba(255,255,255,0.14);border-radius:${radius}px;overflow:hidden;">
        <div style="display:flex;width:${barWidth}px;background:${accent};"></div>
        <div style="display:flex;flex-direction:column;justify-content:center;padding:${padY}px ${padX}px;">
          <div style="display:flex;font-family:'${headingFamily}',Inter;font-size:${titleSize}px;font-weight:700;line-height:1.18;letter-spacing:-0.01em;color:#ffffff;">${escapeHtml(input.title.trim())}</div>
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
}

/**
 * Full-frame dark luxury CTA end card with optional embedded raster logo,
 * editorial headline, brand-accent pill CTA button, and tenant contact line.
 */
export async function renderBrandedEndCardPng(
  input: BrandedEndCardInput,
): Promise<Buffer> {
  const { width, height } = input;
  const accent = normalizeHexColor(input.accentHex) ?? "#ff6a32";
  const ctaInk = contrastInkOn(accent);
  const headingFamily = mapHeadingFontFamily(input.headingFont);
  const fonts = await loadDesignFonts(headingFamily, "Inter");

  const logo = input.logoPath
    ? await prepareLogoDataUri(
        input.logoPath,
        Math.round(width * 0.42),
        Math.round(height * 0.12),
      )
    : null;

  const businessName = (input.businessName ?? "").trim();
  const headline = input.headline.trim() || businessName || "Get Started";
  const cta = input.cta.trim();
  const contact = input.contact.trim();

  const padX = Math.round(width * 0.09);
  const headlineSize = Math.round(width * (headline.length > 34 ? 0.056 : 0.068));
  const eyebrowSize = Math.round(width * 0.024);
  const ctaFontSize = Math.round(width * 0.036);
  const contactSize = Math.round(width * 0.03);
  const frameInset = Math.round(width * 0.045);
  const gapLg = Math.round(height * 0.032);
  const accentLineW = Math.round(width * 0.14);

  const logoOrEyebrow = logo
    ? `<div style="display:flex;align-items:center;justify-content:center;margin-bottom:${gapLg}px;"><img src="${logo.dataUri}" style="width:${logo.width}px;height:${logo.height}px;object-fit:contain;" /></div>`
    : businessName && businessName.toLowerCase() !== headline.toLowerCase()
      ? `<div style="display:flex;font-family:Inter;font-size:${eyebrowSize}px;font-weight:600;letter-spacing:0.2em;text-transform:uppercase;color:rgba(245,246,248,0.68);margin-bottom:${Math.round(gapLg * 0.7)}px;text-align:center;">${escapeHtml(businessName)}</div>`
      : "";

  const ctaHtml = cta
    ? `<div style="display:flex;align-items:center;justify-content:center;background:${accent};color:${ctaInk};border-radius:999px;padding:${Math.round(width * 0.024)}px ${Math.round(width * 0.062)}px;font-family:Inter;font-size:${ctaFontSize}px;font-weight:700;letter-spacing:0.015em;margin-top:${gapLg}px;">${escapeHtml(cta)}</div>`
    : "";

  const contactHtml = contact
    ? `<div style="display:flex;font-family:Inter;font-size:${contactSize}px;font-weight:500;color:rgba(245,246,248,0.82);margin-top:${Math.round(gapLg * 0.85)}px;text-align:center;">${escapeHtml(contact)}</div>`
    : "";

  const footerHtml =
    logo && businessName && businessName.toLowerCase() !== headline.toLowerCase()
      ? `<div style="display:flex;position:absolute;bottom:${Math.round(height * 0.075)}px;left:0px;right:0px;justify-content:center;font-family:Inter;font-size:${Math.round(width * 0.022)}px;font-weight:500;letter-spacing:0.16em;text-transform:uppercase;color:rgba(245,246,248,0.52);">${escapeHtml(businessName)}</div>`
      : "";

  const html = `
    <div style="display:flex;position:relative;flex-direction:column;align-items:center;justify-content:center;width:${width}px;height:${height}px;background:linear-gradient(160deg, #0b0c10 0%, #141821 55%, #090a0d 100%);padding:${frameInset}px ${padX}px;">
      <div style="display:flex;position:absolute;top:${frameInset}px;left:${frameInset}px;right:${frameInset}px;bottom:${frameInset}px;border:1.5px solid rgba(255,255,255,0.09);border-radius:${Math.round(width * 0.024)}px;"></div>
      <div style="display:flex;width:${accentLineW}px;height:6px;border-radius:999px;background:${accent};margin-bottom:${Math.round(gapLg * 0.9)}px;"></div>
      ${logoOrEyebrow}
      <div style="display:flex;max-width:${Math.round(width * 0.82)}px;font-family:'${headingFamily}',Inter;font-size:${headlineSize}px;font-weight:700;line-height:1.12;letter-spacing:-0.02em;color:#ffffff;text-align:center;">${escapeHtml(headline)}</div>
      ${ctaHtml}
      ${contactHtml}
      ${footerHtml}
    </div>
  `;

  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgbaExact(raw, width, height);
}
