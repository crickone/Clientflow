import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { BusinessDetailClient } from "@/components/BusinessDetailClient";
import { getDb } from "@/lib/db/client";
import {
  getBusinessTrendSeries,
  getCompetitorMatrix,
  getKeywordTable,
} from "@/lib/tracker/analytics";
import {
  getBusiness,
  listCheckRuns,
  listShareLinks,
} from "@/lib/tracker/store";
import { getShellData } from "@/lib/ui/shellData";

export const dynamic = "force-dynamic";

export default async function BusinessDetailPage(props: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = await props.params;
  const businessId = Number(rawId);
  if (!Number.isInteger(businessId) || businessId <= 0) {
    notFound();
  }

  const db = getDb();
  const business = getBusiness(db, businessId);
  if (!business) {
    notFound();
  }

  const shell = getShellData();

  return (
    <AppShell
      businesses={shell.businesses}
      activeProvider={shell.activeProvider}
      providerLabel={shell.providerLabel}
      authEnabled={shell.authEnabled}
    >
      <BusinessDetailClient
        initialBusiness={business}
        initialKeywords={getKeywordTable(db, businessId)}
        initialTrend={getBusinessTrendSeries(db, businessId)}
        initialCompetitorMatrix={getCompetitorMatrix(db, businessId)}
        initialRuns={listCheckRuns(db, businessId, 25)}
        initialShares={listShareLinks(db, businessId)}
        activeProvider={shell.activeProvider}
      />
    </AppShell>
  );
}
