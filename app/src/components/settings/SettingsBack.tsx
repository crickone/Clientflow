"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";

/**
 * Automatic back link rendered by PageHeader on every route under /settings/.
 * Resolves nested sub-hubs (voice/*, import/*, business/*) back to their
 * immediate parent instead of jumping straight out to /settings or requiring
 * manual duplicate back links.
 */
const NESTED_PARENTS: { prefix: string; href: string; label: string }[] = [
  { prefix: "/settings/voice/", href: "/settings/voice", label: "Voice agent" },
  { prefix: "/settings/import/", href: "/settings/import", label: "Import" },
  { prefix: "/settings/business/", href: "/settings/business", label: "Business profile" },
];

export function SettingsBack() {
  const pathname = usePathname() ?? "";
  if (!pathname.startsWith("/settings/")) return null;
  const nested = NESTED_PARENTS.find((p) => pathname.startsWith(p.prefix));
  const href = nested?.href ?? "/settings";
  const label = nested?.label ?? "Settings";
  return (
    <Link href={href} className="settings-back">
      <ChevronLeft size={15} strokeWidth={2} />
      {label}
    </Link>
  );
}
