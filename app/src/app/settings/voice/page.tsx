import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { VoiceSettingsView } from "@/components/settings/VoiceSettingsView";
import { PageHeader } from "@/components/layout/PageHeader";
import { getAppBaseUrl } from "@/lib/appUrl";
import { requireAdminPage } from "@/lib/auth";
import { getTenantAddon } from "@/lib/billing/addons";
import { getCurrentTenant } from "@/lib/db/tenant";
import { listRecentCalls } from "@/lib/voice/calls";
import { buildFirstMessage, defaultPersona, getVoiceAgentConfig } from "@/lib/voice/config";
import { getVoiceBalanceCents } from "@/lib/voice/credits";
import { getVoicePricePerMinuteCents } from "@/lib/voice/pricing";
import { getGeminiLiveModel, getVoiceEnvStatus } from "@/lib/voice/twilio";
import {
  getMonthUsage,
  getVoiceCapCents,
  includedMinutesRemaining,
  trialSecondsRemaining,
} from "@/lib/voice/usage";

export const dynamic = "force-dynamic";
export const metadata = { title: "Voice agent — AdonisAgent" };

export default async function VoiceSettingsPage() {
  await requireAdminPage();
  const tenant = getCurrentTenant();
  const addon = getTenantAddon(tenant.id, "voice");
  const config = getVoiceAgentConfig();
  const envStatus = getVoiceEnvStatus();
  const inboundWebhookUrl = `${getAppBaseUrl()}/api/voice/inbound`;

  return (
    <div className="app-page" style={{ maxWidth: 900 }}>
      <Link href="/settings" className="cp-back">
        <ArrowLeft size={14} /> Settings
      </Link>
      <PageHeader
        eyebrow="Settings"
        title="Voice agent"
        subtitle="Powered by Google Gemini 4 Live + Twilio — handles outbound lead follow-ups, inbound clinic calls, live bookings, and reception transfers."
      />
      <VoiceSettingsView
        config={config}
        defaultPersona={defaultPersona()}
        outboundFirstMessage={buildFirstMessage("outbound")}
        inboundFirstMessage={buildFirstMessage("inbound")}
        envStatus={envStatus}
        liveModel={getGeminiLiveModel()}
        inboundWebhookUrl={inboundWebhookUrl}
        addonStatus={addon?.status ?? null}
        money={{
          balanceCents: getVoiceBalanceCents(tenant.id),
          capCents: getVoiceCapCents(tenant.id),
          pricePerMinuteCents: getVoicePricePerMinuteCents(),
          includedMinutesRemaining: includedMinutesRemaining(tenant.id),
          trialMinutesRemaining: Math.floor(trialSecondsRemaining(tenant.id) / 60),
          month: getMonthUsage(tenant.id),
        }}
        recentCalls={listRecentCalls(20).map((c) => ({
          id: c.id,
          direction: c.direction,
          status: c.status,
          toNumber: c.toNumber,
          durationSeconds: c.durationSeconds,
          costCents: c.costCents,
          outcome: c.outcome,
          createdAt: c.createdAt,
          leadId: c.leadId,
        }))}
      />
    </div>
  );
}
