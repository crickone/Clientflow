import { PageHeader } from "@/components/layout/PageHeader";
import { FixturesView } from "@/components/gaa/FixturesView";
import { requireUser } from "@/lib/auth";
import { listGaaEvents, listSquads } from "@/lib/gaa/store";

export const dynamic = "force-dynamic";

export default async function FixturesPage(props: {
  searchParams?: Promise<{ squadId?: string }>;
}) {
  await requireUser();
  const sp = props.searchParams ? await props.searchParams : {};
  const initialSquadId = sp.squadId ? Number(sp.squadId) || null : null;

  const squads = listSquads();
  const events = listGaaEvents({ limit: 80 });

  return (
    <div className="app-page">
      <PageHeader
        title="Fixtures & training"
        subtitle="Plan matches and pitch sessions with throw-in times, meet times, venues, player RSVPs, and 1–15 team sheets."
      />
      <FixturesView squads={squads} events={events} initialSquadId={initialSquadId} />
    </div>
  );
}
