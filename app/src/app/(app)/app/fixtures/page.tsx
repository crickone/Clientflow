import { PlayerFixturesView, type FixturesTab } from "@/components/clientapp/PlayerFixturesView";
import { requireClientPage } from "@/lib/clientAuth";
import {
  getClientPublishedTeamSheetById,
  listClientGaaEvents,
  listClientPublishedTeamSheets,
  listClientSquads,
  listSquads,
  type TeamSheetView,
} from "@/lib/gaa/store";
import { todayIso } from "@/lib/timetable";

export const dynamic = "force-dynamic";

export default async function PlayerFixturesPage(props: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const { clientId } = requireClientPage();

  const mySquads = listClientSquads(clientId);
  const clubSquads = listSquads();
  const events = listClientGaaEvents(clientId, {
    limit: 80,
    includeAllClub: true,
    includeCompleted: true,
  });
  const publishedSheets = listClientPublishedTeamSheets(clientId, {
    includeAllClub: true,
    limit: 40,
  });

  // Load full pitch slots for any published standalone team sheets (not linked to a fixture)
  const standaloneSheets = publishedSheets
    .filter((s) => s.eventId == null)
    .map((s) => getClientPublishedTeamSheetById(clientId, s.id))
    .filter((s): s is TeamSheetView => s != null);

  const rawTab = searchParams.tab;
  const initialTab: FixturesTab | undefined =
    rawTab === "upcoming" || rawTab === "sheets" || rawTab === "results" ? rawTab : undefined;

  return (
    <PlayerFixturesView
      clientId={clientId}
      events={events}
      publishedSheets={publishedSheets}
      standaloneSheets={standaloneSheets}
      mySquadNames={mySquads.map((s) => s.name)}
      clubSquadCount={clubSquads.length}
      todayDate={todayIso()}
      initialTab={initialTab}
    />
  );
}
