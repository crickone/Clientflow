import "server-only";

import sharp from "sharp";

import {
  resolveBrandKit,
  stripAiDashes,
  type BrandKitPalette,
} from "@/lib/design/archetypes";
import { loadDesignFonts, resolveFamily, type DesignFamily } from "@/lib/design/fonts";
import type { DesignSystem } from "@/lib/design/parse";
import { renderDesignToPng } from "@/lib/design/renderDesign";
import type { VideoBrandStyle } from "@/lib/video/brandStyle";
import type { ReelStyleId } from "@/lib/video/reelStyles";

/**
 * Brand-kit Satori PNG motion graphics & split/framed reel mattes for the
 * upgraded video engine. Renders at exact target canvas dimensions (e.g.
 * 1080x1920 or 1080x1080) as crisp RGBA PNGs ready for FFmpeg compositing
 * with zero `drawtext` dependency and zero Chromium bloat.
 */

function esc(text: string | null | undefined): string {
  if (!text) return "";
  return stripAiDashes(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [20, 20, 20];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

async function ensureRgba(png: Buffer, width: number, height: number): Promise<Buffer> {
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

function kitFrom(designSystem: DesignSystem | null | undefined, brandStyle: VideoBrandStyle): BrandKitPalette {
  if (designSystem) return resolveBrandKit(designSystem);
  const darkGround = brandStyle.isLightEditorial ? "#1f1f1d" : brandStyle.surfaceHex;
  const lightGround = brandStyle.isLightEditorial ? brandStyle.surfaceHex : "#f7f7f4";
  const signatureGround =
    brandStyle.tintHex.toLowerCase() !== darkGround.toLowerCase() &&
    brandStyle.tintHex.toLowerCase() !== lightGround.toLowerCase()
      ? brandStyle.tintHex
      : null;
  const displayFont = resolveFamily(brandStyle.headingFont);
  const bodyFont = resolveFamily(brandStyle.bodyFont);
  return {
    darkGround,
    lightGround,
    signatureGround,
    inkOnLight: "#181816",
    inkOnDark: "#f7f7f4",
    inkOnSignature: "#181816",
    mutedOnLight: "#5a5a52",
    mutedOnDark: "rgba(247,247,244,0.74)",
    accent: brandStyle.accentHex,
    accentOnLight: brandStyle.accentHex,
    emphasisOnDark: brandStyle.captionAccentHex,
    emphasisOnLight: brandStyle.mutedInkHex,
    lightEmphasisStyle: displayFont === "Anton" ? "underline" : "color",
    cardLightBg: "#ffffff",
    ruleOnLight: "rgba(24,24,22,0.18)",
    ruleOnDark: "rgba(247,247,244,0.2)",
    scrimRgb: parseHex(darkGround),
    displayFont,
    bodyFont,
    displayUpper: displayFont === "Anton",
    displayWeight: displayFont === "Anton" ? 400 : 600,
    headlineWeight: displayFont === "Anton" ? 400 : 600,
    margin: 72,
  };
}

function splitHeadlineAccent(text: string): { main: string; accent: string | null } {
  const clean = stripAiDashes(text);
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 4) return { main: clean, accent: null };
  const splitAt = Math.max(2, Math.ceil(words.length * 0.6));
  return {
    main: words.slice(0, splitAt).join(" "),
    accent: words.slice(splitAt).join(" "),
  };
}

/**
 * Full-frame transparent PNG carrying sleek, brand-authentic scene typography
 * for `music + text` reels (replaces bulky karaoke ASS text on music-only reels).
 */
export async function renderSceneBeatOverlayPng(opts: {
  reelStyle: ReelStyleId;
  text: string;
  kicker?: string | null;
  sceneIndex: number;
  sceneCount: number;
  width: number;
  height: number;
  designSystem?: DesignSystem | null;
  brandStyle: VideoBrandStyle;
}): Promise<Buffer> {
  const { reelStyle, text, kicker, sceneIndex, sceneCount, width, height, brandStyle } = opts;
  const kit = kitFrom(opts.designSystem, brandStyle);
  const fonts = await loadDesignFonts(
    kit.displayFont as DesignFamily,
    kit.bodyFont as DesignFamily,
  );
  const isPortrait = height > width;
  const [sr, sg, sb] = kit.scrimRgb;
  const stepText = `${String(sceneIndex + 1).padStart(2, "0")} / ${String(sceneCount).padStart(2, "0")}`;
  const cleanText = stripAiDashes(text);
  const padX = Math.round(width * 0.075);
  const bottomSafe = Math.round(height * (isPortrait ? 0.22 : 0.12));

  if (reelStyle === "announcement_card") {
    // Centered editorial typography over a subtle atmospheric vignette (Christmas / Hours feel)
    const size = Math.round(
      width * (cleanText.length > 42 ? 0.056 : cleanText.length > 26 ? 0.066 : 0.076),
    );
    const upperCss = kit.displayUpper ? "text-transform:uppercase;" : "";
    const html =
      `<div style="display:flex;position:relative;flex-direction:column;align-items:center;justify-content:center;width:${width}px;height:${height}px;background:radial-gradient(circle, rgba(${sr},${sg},${sb},0.46) 0%, rgba(${sr},${sg},${sb},0.74) 100%);padding:0 ${padX}px;">` +
      `<div style="display:flex;width:${Math.round(width * 0.11)}px;height:4px;background:${kit.accent};margin-bottom:28px;"></div>` +
      (kicker
        ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.022)}px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;color:${kit.emphasisOnDark};margin-bottom:18px;text-align:center;">${esc(kicker)}</div>`
        : "") +
      `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${kit.displayWeight};line-height:1.08;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.025em"};${upperCss}color:${kit.inkOnDark};text-align:center;max-width:${width - padX * 2}px;">${esc(cleanText)}</div>` +
      `</div>`;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgba(raw, width, height);
  }

  if (reelStyle === "kinetic_poster") {
    // High-impact lower poster typography with accent-highlighted closing words
    const { main, accent } = splitHeadlineAccent(cleanText);
    const base = kit.displayFont === "Anton" ? 0.088 : 0.066;
    const size = Math.round(width * (cleanText.length > 38 ? base * 0.84 : base));
    const scrimH = Math.round(height * (isPortrait ? 0.52 : 0.56));
    const upperCss = kit.displayUpper ? "text-transform:uppercase;" : "";

    const html =
      `<div style="display:flex;position:relative;flex-direction:column;justify-content:flex-end;width:${width}px;height:${height}px;background:transparent;">` +
      `<div style="display:flex;position:absolute;bottom:0;left:0;width:${width}px;height:${scrimH}px;background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0) 0%, rgba(${sr},${sg},${sb},0.78) 46%, rgba(${sr},${sg},${sb},0.94) 100%);"></div>` +
      `<div style="display:flex;position:relative;flex-direction:column;width:${width}px;padding:0 ${padX}px ${bottomSafe}px ${padX}px;">` +
      `<div style="display:flex;width:96px;height:5px;background:${kit.accent};margin-bottom:22px;"></div>` +
      (kicker
        ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.021)}px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${kit.emphasisOnDark};margin-bottom:12px;">${esc(kicker)} · ${esc(stepText)}</div>`
        : "") +
      `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${kit.displayWeight};line-height:1.02;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.03em"};${upperCss}color:${kit.inkOnDark};">${esc(main)}</div>` +
      (accent
        ? `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${kit.displayWeight};line-height:1.02;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.03em"};${upperCss}color:${kit.emphasisOnDark};margin-top:4px;">${esc(accent)}</div>`
        : "") +
      `</div>` +
      `</div>`;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgba(raw, width, height);
  }

  // Editorial Film / Proof Spotlight: refined calm lower-third beat over soft gradient scrim
  const size = Math.round(
    width * (cleanText.length > 44 ? 0.048 : cleanText.length > 28 ? 0.056 : 0.064),
  );
  const scrimH = Math.round(height * (isPortrait ? 0.46 : 0.5));
  const labelLine = [kicker ? stripAiDashes(kicker) : null, stepText].filter(Boolean).join(" · ");

  const html =
    `<div style="display:flex;position:relative;flex-direction:column;justify-content:flex-end;width:${width}px;height:${height}px;background:transparent;">` +
    `<div style="display:flex;position:absolute;bottom:0;left:0;width:${width}px;height:${scrimH}px;background:linear-gradient(180deg, rgba(${sr},${sg},${sb},0) 0%, rgba(${sr},${sg},${sb},0.68) 48%, rgba(${sr},${sg},${sb},0.90) 100%);"></div>` +
    `<div style="display:flex;position:relative;flex-direction:column;width:${width}px;padding:0 ${padX}px ${bottomSafe}px ${padX}px;">` +
    `<div style="display:flex;width:82px;height:3px;background:${kit.accent};margin-bottom:20px;"></div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.02)}px;font-weight:600;letter-spacing:0.15em;text-transform:uppercase;color:${kit.emphasisOnDark};margin-bottom:14px;">${esc(labelLine)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${size}px;font-weight:600;line-height:1.18;letter-spacing:-0.022em;color:${kit.inkOnDark};">${esc(cleanText)}</div>` +
    `</div>` +
    `</div>`;
  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgba(raw, width, height);
}

/**
 * Compute exact transparent footage window box for split-screen and magazine-frame reels.
 */
export function reelMediaWindowBox(
  layout: "split_top" | "framed_window",
  width: number,
  height: number,
): { left: number; top: number; width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if (layout === "split_top") {
    return {
      left: 0,
      top: 0,
      width: even(width),
      height: even(height * (height > width ? 0.56 : 0.54)),
    };
  }
  // framed_window: crisp editorial inset window with wide margins
  const marginX = even(width * 0.068);
  const top = even(height * (height > width ? 0.145 : 0.14));
  const winW = even(width - marginX * 2);
  const winH = even(height * (height > width ? 0.49 : 0.5));
  return { left: marginX, top, width: winW, height: winH };
}

/**
 * Transparent-window Brand-Kit overlay matte for `split_explainer` or
 * `framed_magazine` scenes: the live video plays seamlessly inside the
 * transparent aperture while the solid brand panel carries crisp typography!
 */
export async function renderStructuredReelFramePng(opts: {
  layout: "split_top" | "framed_window";
  text: string;
  kicker?: string | null;
  businessName: string;
  sceneIndex: number;
  sceneCount: number;
  width: number;
  height: number;
  /** When true (voiceover mode), omit the large beat text from the panel so synced ASS captions take the stage cleanly. */
  leaveRoomForCaptions?: boolean;
  designSystem?: DesignSystem | null;
  brandStyle: VideoBrandStyle;
}): Promise<Buffer> {
  const {
    layout,
    text,
    kicker,
    businessName,
    sceneIndex,
    sceneCount,
    width,
    height,
    brandStyle,
  } = opts;
  const kit = kitFrom(opts.designSystem, brandStyle);
  const fonts = await loadDesignFonts(
    kit.displayFont as DesignFamily,
    kit.bodyFont as DesignFamily,
  );
  const box = reelMediaWindowBox(layout, width, height);
  const isPortrait = height > width;
  const padX = Math.round(width * 0.068);
  const stepText = `${String(sceneIndex + 1).padStart(2, "0")} / ${String(sceneCount).padStart(2, "0")}`;

  // Alternate clean brand grounds across scenes (respects signature maxRun: 1, e.g. Sage -> Plaster)
  const useSignature = Boolean(kit.signatureGround) && sceneIndex % 2 === 0;
  const isLight = brandStyle.isLightEditorial || (layout === "framed_window" && sceneIndex % 2 === 1);
  const panelBg = useSignature
    ? kit.signatureGround!
    : isLight
      ? kit.lightGround
      : kit.darkGround;
  const onDark = !useSignature && !isLight;
  const ink = useSignature ? kit.inkOnSignature : onDark ? kit.inkOnDark : kit.inkOnLight;
  const muted = useSignature
    ? rgba(kit.inkOnSignature, 0.72)
    : onDark
      ? kit.mutedOnDark
      : kit.mutedOnLight;
  const rule = onDark ? kit.ruleOnDark : rgba(ink, 0.2);

  const cleanText = stripAiDashes(text);
  const upperCss = kit.displayUpper ? "text-transform:uppercase;" : "";
  const titleSize = Math.round(
    width *
      (kit.displayFont === "Anton"
        ? cleanText.length > 34
          ? 0.064
          : 0.074
        : cleanText.length > 38
          ? 0.048
          : 0.056),
  );
  const bottomSafe = Math.round(height * (isPortrait ? 0.16 : 0.06));

  if (layout === "split_top") {
    const panelH = height - box.height;
    const html =
      `<div style="display:flex;flex-direction:column;width:${width}px;height:${height}px;background:transparent;">` +
      `<div style="display:flex;width:${width}px;height:${box.height}px;background:transparent;"></div>` +
      `<div style="display:flex;flex-direction:column;justify-content:space-between;width:${width}px;height:${panelH}px;background:${panelBg};border-top:6px solid ${kit.accent};padding:${Math.round(height * 0.028)}px ${padX}px ${bottomSafe}px ${padX}px;">` +
      `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${width - padX * 2}px;">` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.02)}px;font-weight:700;letter-spacing:0.15em;text-transform:uppercase;color:${muted};">${esc(kicker || businessName)}</div>` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.02)}px;font-weight:700;letter-spacing:0.14em;color:${muted};">${esc(stepText)}</div>` +
      `</div>` +
      (opts.leaveRoomForCaptions
        ? `<div style="display:flex;width:1px;height:1px;"></div>`
        : `<div style="display:flex;flex-direction:column;flex:1;justify-content:center;width:${width - padX * 2}px;padding:12px 0;">` +
          `<div style="font-family:${kit.displayFont};font-size:${titleSize}px;font-weight:${kit.displayWeight};line-height:1.1;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.025em"};${upperCss}color:${ink};">${esc(cleanText)}</div>` +
          `</div>`) +
      `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${width - padX * 2}px;padding-top:14px;border-top:1.5px solid ${rule};">` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.018)}px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:${muted};">${esc(businessName)}</div>` +
      `</div>` +
      `</div>` +
      `</div>`;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgba(raw, width, height);
  }

  // framed_window: solid matte around all 4 sides of the transparent aperture
  const bottomH = height - box.top - box.height;
  const sideW = box.left;
  const html =
    `<div style="display:flex;flex-direction:column;width:${width}px;height:${height}px;background:transparent;">` +
    // Top matte header
    `<div style="display:flex;flex-direction:column;justify-content:flex-end;width:${width}px;height:${box.top}px;background:${panelBg};padding:0 ${padX}px 22px ${padX}px;">` +
    `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:center;width:${width - padX * 2}px;padding-bottom:14px;border-bottom:1.5px solid ${rule};">` +
    `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.02)}px;font-weight:700;letter-spacing:0.15em;text-transform:uppercase;color:${muted};">${esc(kicker || businessName)}</div>` +
    `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.02)}px;font-weight:700;letter-spacing:0.14em;color:${muted};">${esc(stepText)}</div>` +
    `</div>` +
    `</div>` +
    // Middle row: left matte + transparent window + right matte
    `<div style="display:flex;flex-direction:row;width:${width}px;height:${box.height}px;">` +
    `<div style="display:flex;width:${sideW}px;height:${box.height}px;background:${panelBg};"></div>` +
    `<div style="display:flex;width:${box.width}px;height:${box.height}px;background:transparent;border:3px solid ${kit.accent};"></div>` +
    `<div style="display:flex;width:${width - sideW - box.width}px;height:${box.height}px;background:${panelBg};"></div>` +
    `</div>` +
    // Bottom matte carrying editorial text
    `<div style="display:flex;flex-direction:column;justify-content:flex-start;width:${width}px;height:${bottomH}px;background:${panelBg};padding:${Math.round(height * 0.026)}px ${padX}px ${bottomSafe}px ${padX}px;">` +
    `<div style="display:flex;width:78px;height:4px;background:${kit.accent};margin-bottom:20px;"></div>` +
    (opts.leaveRoomForCaptions
      ? `<div style="display:flex;width:1px;height:1px;"></div>`
      : `<div style="font-family:${kit.displayFont};font-size:${titleSize}px;font-weight:${kit.displayWeight};line-height:1.12;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.025em"};${upperCss}color:${ink};width:${width - padX * 2}px;">${esc(cleanText)}</div>`) +
    `</div>` +
    `</div>`;
  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgba(raw, width, height);
}

/**
 * Full-screen 1080x1920 (or 1080x1080) Brand-Kit Graphic Beat Card woven into
 * reels (`stat_card`, `statement_card`, `review_card`, `hours_card`) so reels
 * intercut live footage with crisp studio motion graphics!
 */
export async function renderGraphicBeatCardPng(opts: {
  mode: "stat_card" | "statement_card" | "review_card" | "hours_card";
  heading: string;
  body?: string | null;
  kicker?: string | null;
  stat?: string | null;
  statLabel?: string | null;
  reviewQuote?: string | null;
  reviewAuthor?: string | null;
  hoursRows?: Array<{ day: string; hours: string }>;
  businessName: string;
  width: number;
  height: number;
  designSystem?: DesignSystem | null;
  brandStyle: VideoBrandStyle;
}): Promise<Buffer> {
  const { mode, width, height, brandStyle, businessName } = opts;
  const kit = kitFrom(opts.designSystem, brandStyle);
  const fonts = await loadDesignFonts(
    kit.displayFont as DesignFamily,
    kit.bodyFont as DesignFamily,
  );
  const isPortrait = height > width;
  const padX = Math.round(width * 0.085);
  const padY = Math.round(height * (isPortrait ? 0.16 : 0.1));
  const innerW = width - padX * 2;
  const upperCss = kit.displayUpper ? "text-transform:uppercase;" : "";

  if (mode === "stat_card") {
    const statText = stripAiDashes(opts.stat || opts.heading).slice(0, 14);
    const statSize = Math.round(
      width * (statText.length <= 5 ? 0.21 : statText.length <= 8 ? 0.16 : 0.12),
    );
    const bg = kit.darkGround;
    const html =
      `<div style="display:flex;flex-direction:column;justify-content:center;width:${width}px;height:${height}px;background:${bg};padding:${padY}px ${padX}px;">` +
      (opts.kicker
        ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.022)}px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:${kit.mutedOnDark};margin-bottom:26px;">${esc(opts.kicker)}</div>`
        : "") +
      `<div style="font-family:${kit.displayFont};font-size:${statSize}px;font-weight:${kit.displayWeight};line-height:0.95;${upperCss}color:${kit.emphasisOnDark};">${esc(statText)}</div>` +
      (opts.statLabel
        ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.025)}px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${kit.mutedOnDark};margin-top:18px;">${esc(opts.statLabel)}</div>`
        : "") +
      `<div style="display:flex;width:116px;height:5px;background:${kit.accent};margin-top:38px;margin-bottom:34px;"></div>` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.044)}px;font-weight:600;line-height:1.25;letter-spacing:-0.02em;color:${kit.inkOnDark};width:${innerW}px;">${esc(opts.heading)}</div>` +
      (opts.body
        ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.031)}px;font-weight:400;line-height:1.45;color:${rgba(kit.inkOnDark, 0.84)};margin-top:18px;width:${innerW}px;">${esc(opts.body)}</div>`
        : "") +
      `</div>`;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgba(raw, width, height);
  }

  if (mode === "review_card") {
    const useSig = Boolean(kit.signatureGround);
    const bg = useSig ? kit.signatureGround! : kit.darkGround;
    const ink = useSig ? kit.inkOnSignature : kit.inkOnDark;
    const muted = useSig ? rgba(kit.inkOnSignature, 0.72) : kit.mutedOnDark;
    const starCol = useSig ? kit.inkOnSignature : kit.emphasisOnDark;
    const quote = stripAiDashes(opts.reviewQuote || opts.body || opts.heading);
    const qSize = Math.round(width * (quote.length > 170 ? 0.038 : quote.length > 110 ? 0.044 : 0.05));

    const html =
      `<div style="display:flex;flex-direction:column;justify-content:center;width:${width}px;height:${height}px;background:${bg};padding:${padY}px ${padX}px;">` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.04)}px;letter-spacing:0.18em;color:${starCol};margin-bottom:32px;">★★★★★</div>` +
      `<div style="font-family:${kit.bodyFont};font-size:${qSize}px;font-weight:500;line-height:1.38;letter-spacing:-0.015em;color:${ink};width:${innerW}px;">&ldquo;${esc(quote)}&rdquo;</div>` +
      `<div style="display:flex;width:96px;height:4px;background:${kit.accent};margin-top:42px;margin-bottom:26px;"></div>` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.032)}px;font-weight:700;color:${ink};">${esc(opts.reviewAuthor || "Verified Client")}</div>` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.021)}px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:${muted};margin-top:8px;">Google Review · ${esc(businessName)}</div>` +
      `</div>`;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgba(raw, width, height);
  }

  if (mode === "hours_card") {
    const rows = (opts.hoursRows ?? []).slice(0, 6);
    const rowsHtml = rows
      .map(
        (r) =>
          `<div style="display:flex;flex-direction:row;justify-content:space-between;align-items:baseline;width:${innerW}px;padding:24px 0;border-bottom:1.5px solid ${kit.ruleOnLight};">` +
          `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.03)}px;font-weight:600;color:${kit.inkOnLight};">${esc(r.day)}</div>` +
          `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.03)}px;font-weight:700;color:${kit.emphasisOnLight === kit.inkOnLight ? kit.inkOnLight : kit.emphasisOnLight};">${esc(r.hours)}</div>` +
          `</div>`,
      )
      .join("");
    const html =
      `<div style="display:flex;flex-direction:column;justify-content:center;width:${width}px;height:${height}px;background:${kit.lightGround};padding:${padY}px ${padX}px;">` +
      `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.022)}px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${kit.mutedOnLight};margin-bottom:18px;">${esc(opts.kicker || "Opening Hours")}</div>` +
      `<div style="font-family:${kit.displayFont};font-size:${Math.round(width * (kit.displayFont === "Anton" ? 0.088 : 0.064))}px;font-weight:${kit.displayWeight};line-height:1.04;${upperCss}color:${kit.inkOnLight};margin-bottom:36px;">${esc(opts.heading)}</div>` +
      `<div style="display:flex;flex-direction:column;border-top:2px solid ${kit.accent};width:${innerW}px;">${rowsHtml}</div>` +
      `</div>`;
    const raw = await renderDesignToPng(html, width, height, fonts);
    return ensureRgba(raw, width, height);
  }

  // statement_card: pure bold typographic beat on signature or dark ground
  const useSig = Boolean(kit.signatureGround);
  const bg = useSig ? kit.signatureGround! : kit.darkGround;
  const ink = useSig ? kit.inkOnSignature : kit.inkOnDark;
  const muted = useSig ? rgba(kit.inkOnSignature, 0.72) : kit.mutedOnDark;
  const { main, accent } = splitHeadlineAccent(opts.heading);
  const size = Math.round(
    width * (kit.displayFont === "Anton" ? 0.1 : 0.072),
  );
  const accentColor = useSig ? kit.inkOnSignature : kit.emphasisOnDark;

  const html =
    `<div style="display:flex;flex-direction:column;justify-content:center;width:${width}px;height:${height}px;background:${bg};padding:${padY}px ${padX}px;">` +
    `<div style="display:flex;width:112px;height:5px;background:${kit.accent};margin-bottom:34px;"></div>` +
    (opts.kicker
      ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.022)}px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${muted};margin-bottom:20px;">${esc(opts.kicker)}</div>`
      : "") +
    `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${kit.displayWeight};line-height:1.04;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.03em"};${upperCss}color:${ink};">${esc(main)}</div>` +
    (accent
      ? `<div style="font-family:${kit.displayFont};font-size:${size}px;font-weight:${kit.displayWeight};line-height:1.04;letter-spacing:${kit.displayFont === "Anton" ? "0.01em" : "-0.03em"};${upperCss}color:${accentColor};margin-top:6px;">${esc(accent)}</div>`
      : "") +
    (opts.body
      ? `<div style="font-family:${kit.bodyFont};font-size:${Math.round(width * 0.032)}px;font-weight:400;line-height:1.45;color:${rgba(ink, 0.86)};margin-top:30px;width:${innerW}px;">${esc(opts.body)}</div>`
      : "") +
    `</div>`;
  const raw = await renderDesignToPng(html, width, height, fonts);
  return ensureRgba(raw, width, height);
}
