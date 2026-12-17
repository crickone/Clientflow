import { notFound } from "next/navigation";
import { Shield } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { FixtureDetailView } from "@/components/gaa/FixtureDetailView";
import { LinkButton } from "@/components/gaa/gaaUi";
import { requireUser } from "@/lib/auth";
import { getGaaEvent, listEventAvailability } from "@/lib/gaa/store";

export const dynamic = "force-dynamic";

export default async function FixtureDetailPage(props: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await props.params;
  const eventId = Number(id);
  if (!Number.isInteger(eventId) || eventId <= 0) notFound();

  const event = getGaaEvent(eventId);
  if (!event) notFound();

  const roster = listEventAvailability(eventId);

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/fixtures", label: "Fixtures" }}
        title={event.title}
        subtitle={`${event.squadName}${event.competition ? ` · ${event.competition}` : ""} · ${event.date} at ${event.startTime}`}
        actions={
          event.kind === "match" ? (
            <LinkButton href={`/fixtures/${event.id}/team-sheet`} variant="primary" size="md">
              <Shield size={15} />
              Open 1–15 team sheet
            </LinkButton>
          ) : undefined
        }
      />
      <FixtureDetailView event={event} roster={roster} />
    </div>
  );
}
