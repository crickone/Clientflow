import { StartVideo } from "@/components/content-studio/StartVideo";
import { summariseCurrentLibraryInventory } from "@/lib/ai/video/videoIdeas";
import { getVenueType } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default function NewVideoPage() {
  const inventory = summariseCurrentLibraryInventory();
  const venueType = getVenueType();
  return (
    <>
      <header className="nc-head">
        <h1 className="nc-title">New video</h1>
      </header>
      <StartVideo inventory={inventory} venueType={venueType} />
    </>
  );
}
