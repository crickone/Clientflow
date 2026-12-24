import { AppShell } from "@/components/AppShell";
import { OverviewClient } from "@/components/OverviewClient";
import { getDb } from "@/lib/db/client";
import { getPortfolioSummary } from "@/lib/tracker/analytics";
import { getShellData } from "@/lib/ui/shellData";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const db = getDb();
  const shell = getShellData();
  const summary = getPortfolioSummary(db);

  return (
    <AppShell
      businesses={shell.businesses}
      activeProvider={shell.activeProvider}
      providerLabel={shell.providerLabel}
      authEnabled={shell.authEnabled}
    >
      <OverviewClient
        initialSummary={summary}
        activeProvider={shell.activeProvider}
        providerLabel={shell.providerLabel}
        defaultLocation={shell.settings.default_location || "Dublin, Ireland"}
        defaultCountry={shell.settings.default_country_code || "IE"}
      />
    </AppShell>
  );
}
