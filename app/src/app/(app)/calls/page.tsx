import { redirect } from "next/navigation";

import { transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import { getCurrentMembership } from "@/lib/auth";
import { listCallsForTenant, listTenantTeammates } from "@/lib/calls/store";
import { CallsHubClient } from "@/components/calls/CallsHubClient";

export const dynamic = "force-dynamic";

export default async function CallsHubPage(props: {
  searchParams: Promise<{ filter?: string; open?: string; schedule?: string }>;
}) {
  const m = getCurrentMembership();
  if (!m) redirect("/login");

  const sp = await props.searchParams;
  const filter =
    sp.filter === "transcripts"
      ? "transcripts"
      : sp.filter === "upcoming"
        ? "upcoming"
        : sp.filter === "past"
          ? "past"
          : "all";
  const calls = listCallsForTenant(m.tenant.id);
  const teammates = listTenantTeammates(m.tenant.id, m.user.id);

  return (
    <CallsHubClient
      initialCalls={calls}
      teammates={teammates}
      transcribeReady={transcribeConfigured()}
      initialFilter={filter}
      initialOpenCode={typeof sp.open === "string" && sp.open.trim() ? sp.open.trim() : null}
      initialOpenSchedule={sp.schedule === "1"}
    />
  );
}
