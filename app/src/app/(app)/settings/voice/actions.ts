"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin } from "@/lib/auth";
import { getCurrentTenant } from "@/lib/db/tenant";
import { setVoiceAgentConfig } from "@/lib/voice/config";
import { dialTestCall } from "@/lib/voice/dial";
import { setTenantVoicePhoneRoute } from "@/lib/voice/phoneRoutes";

const schema = z.object({
  persona: z.string().max(4000),
  fromNumber: z.string().max(40),
  voiceName: z.string().min(1).max(120),
  languageCode: z.enum(["en-GB", "en-US", "en-AU"]),
  inboundEnabled: z.boolean(),
  transferNumber: z.string().max(40),
  recordCalls: z.boolean(),
});

/**
 * Save this tenant's Gemini 4 Live + Twilio voice configuration and sync the
 * control-plane inbound phone route. Changes take effect immediately on the
 * very next outbound or inbound call — no external dashboard sync needed.
 */
export async function saveVoiceSettingsAction(
  input: z.infer<typeof schema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const tenant = getCurrentTenant();
  setVoiceAgentConfig(parsed.data);
  setTenantVoicePhoneRoute(tenant.id, parsed.data.fromNumber);
  revalidatePath("/settings/voice");
  return { ok: true };
}

/** Place a live test call to an admin's phone so they can hear their Gemini 4 Live agent. */
export async function sendTestVoiceCallAction(
  toNumber: string,
): Promise<{ ok: true; callSid: string } | { ok: false; error: string }> {
  const user = await requireAdmin();
  const res = await dialTestCall(String(toNumber ?? "").trim(), `user:${user.id}`);
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath("/settings/voice");
  return { ok: true, callSid: res.providerCallId };
}
