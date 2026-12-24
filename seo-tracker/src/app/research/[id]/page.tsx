import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { ResearchSessionClient } from "@/components/ResearchSessionClient";
import { getDb } from "@/lib/db/client";
import { getResearchSessionDetail } from "@/lib/research/store";
import { getShellData } from "@/lib/ui/shellData";

export const dynamic = "force-dynamic";

export default async function ResearchSessionPage(props: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = await props.params;
  const sessionId = Number(rawId);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    notFound();
  }

  const db = getDb();
  const detail = getResearchSessionDetail(db, sessionId);
  if (!detail) {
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
      <ResearchSessionClient
        initialDetail={detail}
        businesses={shell.businesses}
      />
    </AppShell>
  );
}
