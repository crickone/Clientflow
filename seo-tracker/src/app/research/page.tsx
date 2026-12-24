import { AppShell } from "@/components/AppShell";
import { ResearchHubClient } from "@/components/ResearchHubClient";
import { getDb } from "@/lib/db/client";
import { listResearchSessions } from "@/lib/research/store";
import { listBusinesses } from "@/lib/tracker/store";
import { getShellData } from "@/lib/ui/shellData";

export const dynamic = "force-dynamic";

export default function ResearchHubPage() {
  const db = getDb();
  const shell = getShellData();
  const sessions = listResearchSessions(db);
  const fullBusinesses = listBusinesses(db).map((b) => ({
    id: b.id,
    name: b.name,
    domain: b.domain,
    defaultLocation: b.defaultLocation,
    countryCode: b.countryCode,
  }));

  return (
    <AppShell
      businesses={shell.businesses}
      activeProvider={shell.activeProvider}
      providerLabel={shell.providerLabel}
      authEnabled={shell.authEnabled}
    >
      <ResearchHubClient
        initialSessions={sessions}
        businesses={fullBusinesses}
        activeProvider={shell.activeProvider}
        providerLabel={shell.providerLabel}
        defaultLocation={shell.settings.default_location || "Dublin, Ireland"}
        defaultCountry={shell.settings.default_country_code || "IE"}
      />
    </AppShell>
  );
}
