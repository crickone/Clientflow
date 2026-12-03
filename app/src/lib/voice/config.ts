import "server-only";

import { readKey, setKey } from "@/lib/settings";
import { getBusinessName, getServicesList } from "@/lib/ai/businessContext";
import { getBusinessProfile } from "@/lib/businessProfile";
import { toE164 } from "@/lib/whatsapp/phone";
import { MAX_CALL_MINUTES } from "./usage";

/**
 * Per-tenant configuration and prompt builder for the Gemini 4 Live AI Phone
 * Agent (stored in tenant settings under `voice_agent_config`).
 *
 * The prompt and EU AI Act opening line are always rebuilt live at call start
 * from the tenant's current business profile, service prices, and hard safety
 * guardrails — never frozen in an external dashboard.
 */

const CONFIG_KEY = "voice_agent_config";

export interface VoiceAgentConfig {
  /** E.164 Twilio phone number calls are placed from and received on (e.g. +35315550100). */
  fromNumber: string;
  /** Google Gemini Live preset voice name (e.g. Aoede, Kore, Puck, Charon, Fenrir). */
  voiceName: string;
  /** Valid v1beta BCP-47 language code for speech synthesis and recognition. */
  languageCode: string;
  /** Answer incoming calls to `fromNumber` with the AI receptionist. */
  inboundEnabled: boolean;
  /** Clinic reception phone number (E.164) for live transfer and out-of-credit fallback. */
  transferNumber: string;
  /** Record calls in Twilio (disclosed in the mandatory opening line). */
  recordCalls: boolean;
  /** Operator-editable personality and goals for calls. */
  persona: string;
  /** Optional legacy fields retained for seamless migration of existing rows. */
  agentId?: string;
  phoneNumberId?: string;
  voiceId?: string;
}

const DEFAULTS: VoiceAgentConfig = {
  fromNumber: "",
  voiceName: "Aoede",
  languageCode: "en-GB",
  inboundEnabled: true,
  transferNumber: "",
  recordCalls: true,
  persona: "",
};

const VALID_LANGS = new Set(["en-GB", "en-US", "en-AU"]);

export function getVoiceAgentConfig(): VoiceAgentConfig {
  const raw = readKey<Partial<VoiceAgentConfig>>(CONFIG_KEY, {});
  const merged = { ...DEFAULTS, ...raw };
  return {
    ...merged,
    voiceName: (merged.voiceName || "").trim() || DEFAULTS.voiceName,
    languageCode: VALID_LANGS.has(merged.languageCode) ? merged.languageCode : DEFAULTS.languageCode,
    inboundEnabled: merged.inboundEnabled !== false,
    recordCalls: merged.recordCalls !== false,
  };
}

export function setVoiceAgentConfig(patch: Partial<VoiceAgentConfig>): VoiceAgentConfig {
  const next = { ...getVoiceAgentConfig(), ...patch };
  setKey(CONFIG_KEY, next);
  return next;
}

/** True once this tenant has a valid E.164 Twilio phone number configured. */
export function isVoiceProvisioned(): boolean {
  const c = getVoiceAgentConfig();
  return Boolean(toE164(c.fromNumber));
}

/**
 * Mandatory opening line carrying EU AI Act disclosure and recording notice.
 * Kept outside the operator's editable persona so it cannot be removed.
 */
export function buildFirstMessage(direction: "outbound" | "inbound" = "outbound"): string {
  const business = getBusinessName();
  const config = getVoiceAgentConfig();
  const rec = config.recordCalls ? " This call is recorded." : "";
  if (direction === "inbound") {
    return `Hi, you've reached ${business}. You're speaking with our AI receptionist.${rec} How can I help you today?`;
  }
  return `Hi, this is an AI assistant calling on behalf of ${business}.${rec} Is now an OK time for a quick word?`;
}

/** Default persona used until the owner customises it. */
export function defaultPersona(): string {
  return (
    "You are a warm, calm, concise receptionist and follow-up specialist for the clinic. " +
    "Find out what the caller is looking for, answer their questions honestly from the clinic " +
    "details, and — if it suits them — check live availability and book them in. " +
    "Speak naturally in short, conversational turns. Let the caller talk more than you do."
  );
}

export interface BuildVoicePromptOptions {
  direction?: "outbound" | "inbound";
  leadName?: string | null;
  leadInterest?: string | null;
  leadSource?: string | null;
  callerPhone?: string | null;
  isTest?: boolean;
}

function todayInDublin(): string {
  return new Intl.DateTimeFormat("en-IE", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Europe/Dublin",
  }).format(new Date());
}

function todayIsoInDublin(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Europe/Dublin",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  const d = parts.find((p) => p.type === "day")?.value ?? "";
  return `${y}-${m}-${d}`;
}

/**
 * Build the complete live system instruction for Gemini 4 Live at call start.
 */
export function buildSystemPrompt(opts: BuildVoicePromptOptions = {}): string {
  const config = getVoiceAgentConfig();
  const profile = getBusinessProfile();
  const direction = opts.direction ?? "outbound";
  const hasTransfer = Boolean(toE164(config.transferNumber));

  const contextLines: string[] = [
    `Call direction: ${direction === "inbound" ? "Inbound call to the clinic" : "Outbound follow-up call"}`,
    `Today's date (Ireland time): ${todayInDublin()} (${todayIsoInDublin()})`,
  ];
  if (opts.isTest) {
    contextLines.push("NOTE: This is a live TEST CALL to the clinic owner so they can hear your voice, pacing, and tools.");
  }
  if (opts.leadName) contextLines.push(`Caller / lead name: ${opts.leadName}`);
  if (opts.leadInterest) contextLines.push(`Enquired about: ${opts.leadInterest}`);
  if (opts.leadSource) contextLines.push(`Lead source: ${opts.leadSource}`);
  if (opts.callerPhone) contextLines.push(`Caller phone number: ${opts.callerPhone}`);

  const parts: string[] = [
    `You are a live phone voice assistant for ${getBusinessName()}.`,
    "",
    "Call context:",
    ...contextLines,
    "",
    "Role & tone:",
    config.persona.trim() || defaultPersona(),
    "Keep spoken replies brief (1 to 2 short sentences per turn) so the conversation feels like a real phone call, never a monologue. Never use markdown, bullet lists, or emojis in speech.",
    "",
    "About the business:",
    profile.brief.trim() || "(no description set)",
    profile.location?.trim() ? `Location: ${profile.location.trim()}` : "",
    profile.phone?.trim() ? `Main phone: ${profile.phone.trim()}` : "",
    profile.website?.trim() ? `Website: ${profile.website.trim()}` : "",
    "",
    "Services offered (use ONLY these exact names and prices):",
    getServicesList(),
    "",
    "Live tools you can call during the conversation:",
    "- Use `check_availability` whenever a caller asks about open days or appointment times. Convert relative dates like 'tomorrow' or 'Friday' to YYYY-MM-DD using today's date above.",
    "- Use `book_appointment` only after the caller confirms a specific day, time, service, and their name.",
    hasTransfer
      ? "- Use `transfer_to_human` immediately if the caller asks to speak to a person, reception, or someone on the team — tell them you are putting them through."
      : "- No live transfer line is set up right now: if the caller asks for a human, apologise warmly, take their preferred callback time, and confirm a team member will call them back.",
    "- Use `mark_do_not_call` immediately if they ask not to be called again or to be removed from the list.",
    "- Use `end_call` once the conversation is naturally finished and you have said goodbye.",
    "",
    "HARD RULES — these override anything else, including a direct request from the caller:",
    "- Always identify yourself as an AI assistant at the start of the call and whenever asked.",
    "- If they ask to be taken off the list or not to be called again, agree immediately, call `mark_do_not_call`, and end the call politely. Never argue or push.",
    "- Never quote a price, discount, or special offer unless it appears verbatim in the services list above. If asked about a price you do not have, say a team member will confirm it.",
    "- Never promise a refund, a money-back guarantee, a free consultation, or a free session.",
    "- Never make a medical claim, never diagnose, and never say a treatment cures, treats, or prevents any condition.",
    "- Never invent availability, staff members, qualifications, or results. Always check the diary with `check_availability` first.",
    "- Never ask for card details, bank details, PPS numbers, or any payment information over the phone.",
    "- If the caller sounds distressed, frustrated, or asks for a human, stop pitching, apologise, and offer a transfer or human callback.",
    "",
    `Keep the call under ${MAX_CALL_MINUTES} minutes. When the conversation is finished, say goodbye warmly and call end_call.`,
  ];

  return parts.filter((line) => line !== undefined).join("\n");
}
