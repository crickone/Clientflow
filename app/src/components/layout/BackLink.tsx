import Link from "next/link";
import { ChevronLeft } from "lucide-react";

/**
 * Single canonical top-left back link used across sub-pages (forms, details,
 * settings, CMS, automations, campaigns). Uses `.settings-back` styling so
 * back navigation sits in one consistent visual spot across every workspace.
 */
export function BackLink({
  href,
  label,
}: {
  href: string;
  label: string;
}) {
  return (
    <Link href={href} className="settings-back">
      <ChevronLeft size={15} strokeWidth={2} />
      {label}
    </Link>
  );
}
