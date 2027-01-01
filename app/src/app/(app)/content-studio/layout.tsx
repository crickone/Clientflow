import type { ReactNode } from "react";
import { ContentStudioShell } from "@/components/content-studio/ContentStudioTabs";
import { STUDIO_FONT_VARS } from "@/app/studioFonts";

export default function ContentStudioLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <ContentStudioShell fontVarsClass={STUDIO_FONT_VARS}>
      {children}
    </ContentStudioShell>
  );
}
