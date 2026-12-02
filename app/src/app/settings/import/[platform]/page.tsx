import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { eq } from "drizzle-orm";

import { PageHeader } from "@/components/layout/PageHeader";
import { PlatformImportWizard } from "@/components/settings/PlatformImportWizard";
import { requireAdminPage } from "@/lib/auth";
import { db } from "@/lib/db";
import { membershipPlans } from "@/lib/db/schema";
import { getMigrationPlatform } from "@/lib/platformImport/presets";

export const dynamic = "force-dynamic";

export default async function PlatformImportPage({
  params,
}: {
  params: Promise<{ platform: string }>;
}) {
  await requireAdminPage();
  const { platform } = await params;
  const spec = getMigrationPlatform(platform);
  if (!spec) notFound();

  const existingPlans = spec.supportsMemberships
    ? db
        .select({ name: membershipPlans.name })
        .from(membershipPlans)
        .where(eq(membershipPlans.isActive, true))
        .all()
        .map((p) => p.name)
    : [];

  return (
    <div className="app-page" style={{ maxWidth: 920 }}>
      <div style={{ marginBottom: 12 }}>
        <Link
          href="/settings/import"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            color: "var(--text-secondary)",
          }}
        >
          <ArrowLeft size={14} /> All importers
        </Link>
      </div>
      <PageHeader
        eyebrow="1-click migration"
        title={`Import from ${spec.name}`}
        subtitle={spec.tagline}
      />
      <PlatformImportWizard spec={spec} existingPlanNames={existingPlans} />
    </div>
  );
}
