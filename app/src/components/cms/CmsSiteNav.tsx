"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { WorkspaceTabs, type WorkspaceTabItem } from "@/components/layout/WorkspaceTabs";

/**
 * Shared navigation header for all `/cms/[siteSlug]/*` sub-pages except the
 * bare full-screen Visual Studio (`/studio`), which owns its own topbar.
 * Lets owners jump cleanly back to Visual Studio, between Pages/Blog/Media/Domains,
 * or back out to `/cms`.
 */
export function CmsSiteNav({
  siteSlug,
  siteName,
}: {
  siteSlug: string;
  siteName: string;
}) {
  const pathname = usePathname() ?? "";
  const studioHref = `/cms/${siteSlug}/studio`;
  if (pathname === studioHref || pathname.startsWith(`${studioHref}/`)) {
    return null;
  }

  const tabs: WorkspaceTabItem[] = [
    { href: studioHref, label: "Visual editor" },
    { href: `/cms/${siteSlug}/pages`, label: "Pages & SEO" },
    { href: `/cms/${siteSlug}/blog`, label: "Blog" },
    { href: `/cms/${siteSlug}/media`, label: "Media" },
    { href: `/cms/${siteSlug}/domains`, label: "Domains & tracking" },
  ];

  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "12px clamp(20px, 3vw, 44px) 0",
        }}
      >
        <Link href="/cms" className="settings-back" style={{ marginBottom: 0 }}>
          <ChevronLeft size={15} strokeWidth={2} />
          Website
        </Link>
        <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>/</span>
        <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)" }}>
          {siteName}
        </span>
      </div>
      <WorkspaceTabs label={`${siteName} sections`} items={tabs} />
    </div>
  );
}
