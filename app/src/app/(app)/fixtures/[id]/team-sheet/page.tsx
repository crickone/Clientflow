import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/PageHeader";
import { TeamSheetEditor } from "@/components/gaa/TeamSheetEditor";
import { requireUser } from "@/lib/auth";
import { getGaaEvent, getOrCreateTeamSheetForEvent, listEventAvailability } from "@/lib/gaa/store";

export const dynamic = "force-dynamic";

export default async function TeamSheetPage(props: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await props.params;
  const eventId = Number(id);
  if (!Number.isInteger(eventId) || eventId <= 0) notFound();

  const event = getGaaEvent(eventId);
  if (!event) notFound();

  const sheet = getOrCreateTeamSheetForEvent(eventId);
  if (!sheet) notFound();

  const roster = listEventAvailability(eventId);

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: `/fixtures/${event.id}`, label: event.title }}
        title={`Team sheet — ${event.title}`}
        subtitle={`${sheet.squadName} · ${event.date} · Throw-in ${event.startTime}${event.venueName ? ` · ${event.venueName}` : ""}`}
      />
      <TeamSheetEditor sheet={sheet} roster={roster} />
    </div>
  );
}
