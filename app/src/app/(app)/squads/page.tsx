import { PageHeader } from "@/components/layout/PageHeader";
import { SquadsView } from "@/components/gaa/SquadsView";
import { requireUser } from "@/lib/auth";
import { listSquads } from "@/lib/gaa/store";

export const dynamic = "force-dynamic";

export default async function SquadsPage() {
  await requireUser();
  const squads = listSquads();
  return (
    <div className="app-page">
      <PageHeader
        title="Squads"
        subtitle="Manage your club panels, player availability, injury flags, and bulk training assignments."
      />
      <SquadsView squads={squads} />
    </div>
  );
}
