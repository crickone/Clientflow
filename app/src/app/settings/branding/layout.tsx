import type { ReactNode } from "react";
import { STUDIO_FONT_VARS } from "@/app/studioFonts";

export default function BrandingSettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <div className={STUDIO_FONT_VARS}>{children}</div>;
}
