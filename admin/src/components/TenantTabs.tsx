"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/cn";

const TABS = [
  { slug: "", label: "Overview" },
  { slug: "people", label: "People" },
  { slug: "integrations", label: "Integrations" },
  { slug: "money", label: "Money" },
  { slug: "features", label: "Features" },
  { slug: "data", label: "Data" },
  { slug: "health", label: "Health" },
  { slug: "timeline", label: "Timeline" },
] as const;

export function TenantTabs({ tenantId }: { tenantId: number }) {
  const pathname = usePathname() ?? "";
  const base = `/gyms/${tenantId}`;

  return (
    <nav
      aria-label="Business sections"
      className="tenant-tabs"
      style={{ flexWrap: "nowrap", overflowX: "auto", scrollbarWidth: "none" }}
    >
      {TABS.map((tab) => {
        const href = tab.slug ? `${base}/${tab.slug}` : base;
        const active = tab.slug ? pathname === href || pathname.startsWith(`${href}/`) : pathname === base;
        return (
          <Link
            key={tab.slug || "overview"}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn("tenant-tab", active && "tenant-tab--active")}
            style={{ whiteSpace: "nowrap", flex: "0 0 auto" }}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
