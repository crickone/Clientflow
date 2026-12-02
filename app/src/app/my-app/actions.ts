"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { getTheme, setTheme } from "@/lib/settings";
import { findClientAppPreset, isHexColor, themeForPreset, type ThemeConfig } from "@/lib/theme";

export async function saveClientAppThemeAction(input: {
  presetId: string;
  accent?: string;
}): Promise<{ ok: true; theme: ThemeConfig } | { ok: false; error: string }> {
  await requireAdmin();
  const preset = findClientAppPreset(input?.presetId);
  if (!preset) {
    return { ok: false, error: "Choose one of the curated client app themes." };
  }
  const rawAccent = typeof input.accent === "string" ? input.accent.trim() : "";
  if (rawAccent && !isHexColor(rawAccent)) {
    return { ok: false, error: "Accent colour must be a valid hex value like #2563EB." };
  }
  const current = getTheme();
  const next = themeForPreset(preset.id, {
    accent: rawAccent || preset.accent,
    headingFont: current.headingFont,
  });
  setTheme(next);
  revalidatePath("/my-app");
  revalidatePath("/app", "layout");
  return { ok: true, theme: next };
}
