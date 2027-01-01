import { redirect } from "next/navigation";

import { getCurrentMembership } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import { buildIceServers } from "@/lib/calls/model";
import { listTenantTeammates } from "@/lib/calls/store";
import { CallStudio } from "@/components/calls/CallStudio";

export const dynamic = "force-dynamic";

export default async function QuickCallPage() {
  const m = getCurrentMembership();
  if (!m) redirect("/login");

  let businessName = m.tenant.name;
  try {
    businessName = getBusinessProfile().businessName || m.tenant.name;
  } catch {
    // fallback
  }

  const teammates = listTenantTeammates(m.tenant.id, m.user.id);

  return (
    <CallStudio
      mode="staff"
      initialCall={null}
      userName={(m.user.name || m.user.email).trim()}
      userEmail={m.user.email}
      businessName={businessName}
      teammates={teammates}
      iceServers={buildIceServers(process.env)}
      transcribeReady={transcribeConfigured()}
    />
  );
}
