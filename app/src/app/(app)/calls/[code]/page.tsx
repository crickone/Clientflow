import { notFound, redirect } from "next/navigation";

import { getCurrentMembership } from "@/lib/auth";
import { transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import { buildIceServers } from "@/lib/calls/model";
import { getCallForTenant, listTenantTeammates } from "@/lib/calls/store";
import { CallStudio } from "@/components/calls/CallStudio";

export const dynamic = "force-dynamic";

export default async function StaffCallRoomPage(props: {
  params: Promise<{ code: string }>;
}) {
  const m = getCurrentMembership();
  if (!m) redirect("/login");

  const { code } = await props.params;
  const call = getCallForTenant(m.tenant.id, code);
  if (!call) notFound();

  const teammates = listTenantTeammates(m.tenant.id, m.user.id);
  const isHost = call.hostEmail.trim().toLowerCase() === m.user.email.trim().toLowerCase();

  return (
    <CallStudio
      mode="staff"
      isHost={isHost}
      initialCall={{
        code: call.code,
        title: call.title,
        description: call.description,
        businessName: call.businessName,
        hostName: call.hostName,
        recordEnabled: call.recordEnabled,
        scheduledFor: call.scheduledFor,
        durationMin: call.durationMin,
      }}
      userName={(m.user.name || m.user.email).trim()}
      userEmail={m.user.email}
      businessName={call.businessName}
      teammates={teammates}
      iceServers={buildIceServers(process.env)}
      transcribeReady={transcribeConfigured()}
    />
  );
}
