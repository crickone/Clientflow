"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";

/**
 * Content Studio nav. The home (`/content-studio`) renders full-bleed using
 * its own Macro topbar (matching Automations, Tasks, and Ads). Every subpage
 * (editors, create flows, libraries) keeps the padded `.app-page` container
 * with a clean back link to Content Studio.
 */
export function ContentStudioTabs() {
  const pathname = usePathname() ?? "";
  if (pathname === "/content-studio") return null;
  return (
    <Link
      href="/content-studio"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        marginBottom: 20,
        fontFamily: "var(--font-body), sans-serif",
        fontSize: 13.5,
        fontWeight: 500,
        color: "var(--text-tertiary)",
        textDecoration: "none",
        transition: "color 0.15s var(--ease)",
      }}
      className="cs-back"
    >
      <ArrowLeft size={14} />
      Content Studio
    </Link>
  );
}

export function ContentStudioShell({
  fontVarsClass,
  children,
}: {
  fontVarsClass: string;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const isHome = pathname === "/content-studio";
  if (isHome) {
    return <div className={fontVarsClass}>{children}</div>;
  }
  return (
    <div className={`app-page ${fontVarsClass}`}>
      <ContentStudioTabs />
      {children}
    </div>
  );
}
