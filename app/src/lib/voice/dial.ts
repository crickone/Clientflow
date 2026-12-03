import "server-only";

import { getAppBaseUrl } from "@/lib/appUrl";
import { getCurrentTenant, getCurrentTenantDb } from "@/lib/db/tenant";
import { getLead } from "@/lib/leads";
import { toE164 } from "@/lib/whatsapp/phone";
import { createCall, linkProviderCall, markCallFailed, type VoiceCallRow } from "./calls";
import { getVoiceAgentConfig, isVoiceProvisioned } from "./config";
import { getCallFlow, isWithinWindow } from "./flow";
import { createVoiceStreamToken } from "./streamToken";
import { placeOutboundCall, voiceConfigured } from "./twilio";
import { assertVoiceAllowed, MAX_CALL_MINUTES } from "./usage";

/**
 * The ONE place in this application that can cause a phone to ring.
 *
 * Every outbound call — whether from the Lead "Call" button, the automatic
 * Call Flow dialler (runner.ts), or a Settings test call — passes through
 * these fail-closed gates in order before Twilio dials a real person.
 */

export type DialResult =
  | { ok: true; call: VoiceCallRow; providerCallId: string }
  | { ok: false; error: string; call?: VoiceCallRow };

export interface DialLeadInput {
  leadId: number;
  /** 'user:<id>' for an operator-initiated call, 'system' for an automated one. */
  startedBy: string;
}

function refuse(error: string): DialResult {
  return { ok: false, error };
}

function resolvePublicBaseUrl(): string {
  const fromHelper = getAppBaseUrl();
  if (!/^http:\/\/localhost/i.test(fromHelper)) return fromHelper;
  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railwayDomain) return `https://${railwayDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  return fromHelper;
}

export function voiceAvailability(): { available: boolean; reason: string | null } {
  if (!voiceConfigured()) {
    return {
      available: false,
      reason: "Voice calling is not configured yet (set GEMINI_API_KEY, TWILIO_ACCOUNT_SID, and TWILIO_AUTH_TOKEN).",
    };
  }
  if (!isVoiceProvisioned()) {
    return {
      available: false,
      reason: "Add your Twilio phone number in Settings > Voice before placing calls.",
    };
  }
  try {
    assertVoiceAllowed(getCurrentTenant().id);
  } catch (err) {
    return {
      available: false,
      reason: err instanceof Error ? err.message : "Voice calling isn't available for this account.",
    };
  }
  return { available: true, reason: null };
}

export async function dialLead(input: DialLeadInput): Promise<DialResult> {
  const availability = voiceAvailability();
  if (!availability.available) return refuse(availability.reason!);

  const tenant = getCurrentTenant();
  const lead = getLead(input.leadId);
  if (!lead) return refuse("That lead no longer exists.");

  const toNumber = toE164(lead.phone);
  if (!toNumber) {
    return refuse("This lead has no usable phone number.");
  }
  if (lead.doNotCall) {
    return refuse("This lead has asked not to be contacted.");
  }

  const automated = input.startedBy === "system";
  if (automated && !isWithinWindow(new Date(), getCallFlow())) {
    return refuse("Outside the calling hours set for this account.");
  }

  const tdb = getCurrentTenantDb();
  const config = getVoiceAgentConfig();
  const fromNumber = toE164(config.fromNumber);
  if (!fromNumber) return refuse("Your clinic's Twilio phone number is not a valid E.164 number.");

  const baseUrl = resolvePublicBaseUrl();
  if (process.env.NODE_ENV === "production" && /^http:\/\/localhost/i.test(baseUrl)) {
    return refuse("APP_URL is not configured for live Twilio callbacks.");
  }

  const call = createCall(tdb, { leadId: lead.id, toNumber, startedBy: input.startedBy, direction: "outbound" });

  let token: string;
  try {
    token = createVoiceStreamToken({
      tenantId: tenant.id,
      callId: call.id,
      direction: "outbound",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not sign voice stream token.";
    markCallFailed(tdb, call.id, msg);
    return { ok: false, error: msg, call };
  }

  const twimlUrl = `${baseUrl}/api/voice/twiml?token=${encodeURIComponent(token)}`;
  const statusCallbackUrl = `${baseUrl}/api/voice/status`;

  const res = await placeOutboundCall({
    fromNumber,
    toNumber,
    twimlUrl,
    statusCallbackUrl,
    recordCalls: config.recordCalls,
    maxDurationSeconds: MAX_CALL_MINUTES * 60,
  });

  if (!res.ok) {
    markCallFailed(tdb, call.id, res.error);
    return { ok: false, error: friendlyProviderError(res.error), call };
  }

  const providerCallId = res.data.sid ?? "";
  if (!providerCallId) {
    markCallFailed(tdb, call.id, "Twilio returned no CallSid");
    return { ok: false, error: "The call couldn't be tracked, so it wasn't started. Nothing was charged.", call };
  }

  linkProviderCall(tdb, tenant.id, call.id, providerCallId);
  return { ok: true, call: { ...call, providerCallId }, providerCallId };
}

/**
 * Place a live test call to an admin's own phone from Settings > Voice so the
 * owner can hear Gemini 4 Live, test barge-in, and verify live diary tools.
 */
export async function dialTestCall(rawToNumber: string, startedBy: string): Promise<DialResult> {
  const availability = voiceAvailability();
  if (!availability.available) return refuse(availability.reason!);

  const toNumber = toE164(rawToNumber);
  if (!toNumber) return refuse("Enter a valid phone number including country code (e.g. +353 87 ...).");

  const tenant = getCurrentTenant();
  const tdb = getCurrentTenantDb();
  const config = getVoiceAgentConfig();
  const fromNumber = toE164(config.fromNumber);
  if (!fromNumber) return refuse("Save your Twilio phone number first.");

  const baseUrl = resolvePublicBaseUrl();
  if (process.env.NODE_ENV === "production" && /^http:\/\/localhost/i.test(baseUrl)) {
    return refuse("APP_URL is not configured for live Twilio callbacks.");
  }

  const call = createCall(tdb, { leadId: null, toNumber, startedBy, direction: "outbound" });

  let token: string;
  try {
    token = createVoiceStreamToken({
      tenantId: tenant.id,
      callId: call.id,
      direction: "outbound",
      isTest: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not sign voice stream token.";
    markCallFailed(tdb, call.id, msg);
    return { ok: false, error: msg, call };
  }

  const res = await placeOutboundCall({
    fromNumber,
    toNumber,
    twimlUrl: `${baseUrl}/api/voice/twiml?token=${encodeURIComponent(token)}`,
    statusCallbackUrl: `${baseUrl}/api/voice/status`,
    recordCalls: config.recordCalls,
    maxDurationSeconds: Math.min(5, MAX_CALL_MINUTES) * 60,
  });

  if (!res.ok) {
    markCallFailed(tdb, call.id, res.error);
    return { ok: false, error: friendlyProviderError(res.error), call };
  }

  const providerCallId = res.data.sid ?? "";
  if (!providerCallId) {
    markCallFailed(tdb, call.id, "Twilio returned no CallSid");
    return { ok: false, error: "Twilio did not return a CallSid for the test call.", call };
  }

  linkProviderCall(tdb, tenant.id, call.id, providerCallId);
  return { ok: true, call: { ...call, providerCallId }, providerCallId };
}

function friendlyProviderError(raw: string): string {
  if (raw === "not_configured") return "Voice calling isn't configured on this deployment yet.";
  if (/timeout|aborted/i.test(raw)) return "Twilio didn't respond in time. Nothing was charged.";
  return `The call couldn't be placed: ${raw.slice(0, 200)}`;
}
