"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { getTheme, setTheme } from "@/lib/settings";
import {
  BODY_FONTS,
  DEFAULT_BODY_FONT,
  findClientAppPreset,
  HEADING_FONTS,
  isHexColor,
  type RadiusStyle,
  type ThemeConfig,
} from "@/lib/theme";

const VALID_HEADINGS = new Set(HEADING_FONTS.map((f) => f.id));
const VALID_BODIES = new Set(BODY_FONTS.map((f) => f.id));

export async function saveClientAppThemeAction(input: {
  presetId?: string | null;
  bg?: string;
  accent?: string;
  headingFont?: string;
  bodyFont?: string;
  radiusStyle?: RadiusStyle;
}): Promise<{ ok: true; theme: ThemeConfig } | { ok: false; error: string }> {
  await requireAdmin();

  const current = getTheme();
  const preset = input?.presetId ? findClientAppPreset(input.presetId) : null;

  const rawBg = typeof input?.bg === "string" ? input.bg.trim() : "";
  const rawAccent = typeof input?.accent === "string" ? input.accent.trim() : "";

  if (rawBg && !isHexColor(rawBg)) {
    return { ok: false, error: "Background colour must be a valid hex value like #F2F3ED." };
  }
  if (rawAccent && !isHexColor(rawAccent)) {
    return { ok: false, error: "Accent colour must be a valid hex value like #4E5B40." };
  }

  const bg = rawBg || preset?.bg || current.bg;
  const accent = rawAccent || preset?.accent || current.accent;
  const headingFont =
    typeof input?.headingFont === "string" && VALID_HEADINGS.has(input.headingFont)
      ? input.headingFont
      : current.headingFont;
  const bodyFont =
    typeof input?.bodyFont === "string" && VALID_BODIES.has(input.bodyFont)
      ? input.bodyFont
      : current.bodyFont ?? DEFAULT_BODY_FONT;
  const radiusStyle: RadiusStyle =
    input?.radiusStyle === "sharp" || input?.radiusStyle === "balanced" || input?.radiusStyle === "rounded"
      ? input.radiusStyle
      : current.radiusStyle ?? "balanced";

  // Keep presetId only when the background still matches that preset; custom backgrounds
  // automatically derive their own light/dark surface ladder and AA ink contrast.
  const keepPreset = preset && bg.toLowerCase() === preset.bg.toLowerCase() ? preset.id : undefined;

  const next: ThemeConfig = {
    bg,
    accent,
    headingFont,
    ...(bodyFont !== DEFAULT_BODY_FONT ? { bodyFont } : {}),
    ...(radiusStyle !== "balanced" ? { radiusStyle } : {}),
    ...(keepPreset ? { presetId: keepPreset } : {}),
  };

  setTheme(next);
  revalidatePath("/my-app");
  revalidatePath("/app", "layout");
  return { ok: true, theme: next };
}
