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

  // Pick the single most specific matching tab (longest href prefix) so a
  // parent tab like `/campaigns` stays highlighted on `/campaigns/new` and
  // `/campaigns/42` without also lighting up on sibling tabs like `/campaigns/whatsapp`.
  const matched = items.filter((item) =>
    item.exact
      ? pathname === item.href
      : pathname === item.href || pathname.startsWith(`${item.href}/`),
  );
  const activeHref =
    matched.sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;

  return (
    <div className="workspace-tabs-bar">
      <nav className="workspace-tabs" aria-label={label}>
        {items.map((item) => {
          const active = item.href === activeHref;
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
