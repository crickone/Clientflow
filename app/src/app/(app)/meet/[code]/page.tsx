import { notFound } from "next/navigation";

import { getCurrentMembership } from "@/lib/auth";
import { buildIceServers } from "@/lib/calls/model";
import { getCallForTenant, getPublicCallInfo, listTenantTeammates } from "@/lib/calls/store";
import { CallStudio } from "@/components/calls/CallStudio";

export const dynamic = "force-dynamic";

export default async function GuestMeetPage(props: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await props.params;
  const call = getPublicCallInfo(code);
  if (!call || !call.guestAllowed) notFound();

  // Only grant host/staff mode if the signed-in user belongs to the tenant that owns this call.
  const membership = getCurrentMembership();
  const ownsCall = Boolean(membership && getCallForTenant(membership.tenant.id, code));

  return (
    <CallStudio
      mode={ownsCall ? "staff" : "guest"}
      initialCall={{
        code: call.code,
        title: call.title,
        businessName: call.businessName,
        hostName: call.hostName,
        recordEnabled: call.recordEnabled,
      }}
      userName={membership ? (membership.user.name || membership.user.email).trim() : ""}
      userEmail={ownsCall && membership ? membership.user.email : ""}
      businessName={call.businessName}
      teammates={ownsCall && membership ? listTenantTeammates(membership.tenant.id, membership.user.id) : []}
      iceServers={buildIceServers(process.env)}
      transcribeReady={call.recordEnabled}
    />
  );
}
