"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface WorkspaceTabItem {
  href: string;
  label: string;
  exact?: boolean;
}

/**
 * Horizontal sub-navigation bar mounted in workspace route layouts
 * (`/campaigns`, `/nutrition`, `/workout`, `/forms`) so secondary views live
 * cleanly inside their workspace instead of deeply nested sidebar accordions.
 */
export function WorkspaceTabs({
  label,
  items,
}: {
  label: string;
  items: WorkspaceTabItem[];
}) {
  const pathname = usePathname() ?? "";
  if (items.length <= 1) return null;

  return (
    <div className="workspace-tabs-bar">
      <nav className="workspace-tabs" aria-label={label}>
        {items.map((item) => {
          const active = item.exact
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`workspace-tab${active ? " is-active" : ""}`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
