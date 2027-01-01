import Link from "next/link";
import { ArrowRightLeft, ChevronRight, FileSpreadsheet, Workflow } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { requireAdminPage } from "@/lib/auth";
import { MIGRATION_PLATFORMS } from "@/lib/platformImport/presets";

export const dynamic = "force-dynamic";

const ITEMS = [
  {
    href: "/settings/import/gohighlevel",
    icon: Workflow,
    title: "GoHighLevel",
    desc: "Your leads, clients and contacts, into the right columns and follow-ups.",
  },
  ...MIGRATION_PLATFORMS.map((p) => ({
    href: `/settings/import/${p.id}`,
    icon: ArrowRightLeft,
    title: p.name,
    desc: p.tagline,
  })),
  {
    href: "/clients/import",
    icon: FileSpreadsheet,
    title: "Members from any spreadsheet",
    desc: "Map custom CSV columns from another system.",
  },
  {
    href: "/leads/import",
    icon: FileSpreadsheet,
    title: "Leads from a spreadsheet",
    desc: "A CSV lead list, onto the board and column you pick.",
  },
];

export default async function ImportIndexPage() {
  await requireAdminPage();
  return (
    <div className="app-page" style={{ maxWidth: 860 }}>
      <PageHeader
        eyebrow="Settings"
        title="Import"
        subtitle="Switch cleanly from LegitFit, Fresha, GoHighLevel, Mindbody, Glofox, Cliniko, TeamUp or a custom CSV."
      />
      <ul className="set-list">
        {ITEMS.map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="set-row">
              <span className="set-icon" aria-hidden>
                <s.icon size={17} strokeWidth={1.7} />
              </span>
              <span className="set-text">
                <span className="set-title">{s.title}</span>
                <span className="set-desc">{s.desc}</span>
              </span>
              <span className="set-status-none" />
              <ChevronRight size={16} className="set-chev" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
