import type { ReactNode } from "react";
import { ContentStudioTabs } from "@/components/content-studio/ContentStudioTabs";
import { STUDIO_FONT_VARS } from "@/app/studioFonts";

export default function ContentStudioLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className={`app-page ${STUDIO_FONT_VARS}`}>
      <ContentStudioTabs />
      {children}
    </div>
  );
}
