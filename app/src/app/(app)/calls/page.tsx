import { redirect } from "next/navigation";

import { getCurrentMembership } from "@/lib/auth";
import { listCallsForTenant } from "@/lib/calls/store";
import { CallsHubClient } from "@/components/calls/CallsHubClient";

export const dynamic = "force-dynamic";

export default async function CallsHubPage(props: {
  searchParams: Promise<{ filter?: string; open?: string }>;
}) {
  const m = getCurrentMembership();
  if (!m) redirect("/login");

  const sp = await props.searchParams;
  const filter = sp.filter === "transcripts" ? "transcripts" : "all";
  const calls = listCallsForTenant(m.tenant.id);

  return (
    <CallsHubClient
      calls={calls}
      filter={filter}
      initialOpenCode={typeof sp.open === "string" && sp.open.trim() ? sp.open.trim() : null}
    />
  );
}
