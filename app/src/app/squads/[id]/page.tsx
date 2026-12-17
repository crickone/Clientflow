import { notFound } from "next/navigation";
import { asc } from "drizzle-orm";

import { PageHeader } from "@/components/layout/PageHeader";
import { SquadDetailView } from "@/components/gaa/SquadDetailView";
import { requireUser } from "@/lib/auth";
import { listCircuits } from "@/lib/circuits";
import { db } from "@/lib/db";
import { clients } from "@/lib/db/schema";
import { GAA_CODE_LABEL } from "@/lib/gaa/model";
import { getSquad, listGaaEvents, listSquadMembers } from "@/lib/gaa/store";
import { listPlans } from "@/lib/nutrition";
import { listPrograms } from "@/lib/workout";

export const dynamic = "force-dynamic";

export default async function SquadDetailPage(props: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await props.params;
  const squadId = Number(id);
  if (!Number.isInteger(squadId) || squadId <= 0) notFound();

  const squad = getSquad(squadId);
  if (!squad) notFound();

  const members = listSquadMembers(squadId);
  const events = listGaaEvents({ squadId, limit: 20 });
  const allClients = db
    .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName, phone: clients.phone })
    .from(clients)
    .orderBy(asc(clients.firstName), asc(clients.lastName))
    .all()
    .map((c) => ({ id: c.id, name: `${c.firstName} ${c.lastName}`.trim(), phone: c.phone }));

  const workoutPrograms = listPrograms().map((p) => ({ id: p.id, title: p.title }));
  const circuits = listCircuits().map((c) => ({ id: c.id, title: c.name }));
  const nutritionPlans = listPlans().map((p) => ({ id: p.id, title: p.title }));

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/squads", label: "Squads" }}
        title={squad.name}
        subtitle={`${GAA_CODE_LABEL[squad.code]}${squad.ageGroup ? ` · ${squad.ageGroup}` : ""}${squad.season ? ` · ${squad.season}` : ""} · ${squad.defaultFormat}-a-side`}
      />
      <SquadDetailView
        squad={squad}
        members={members}
        events={events}
        allClients={allClients}
        workoutPrograms={workoutPrograms}
        circuits={circuits}
        nutritionPlans={nutritionPlans}
      />
    </div>
  );
}
