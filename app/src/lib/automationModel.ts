// Pure automations model — the fixed trigger catalog + message types.

export type Channel = "email" | "whatsapp" | "push" | "chat";
export type IntervalUnit = "minutes" | "hours" | "days";

/**
 * "active" triggers are actually dispatched today — by `fireTrigger()`
 * (automations.ts) or the birthday job (automations/scheduler.ts).
 * "coming_soon" triggers are fully configurable in the UI (enable, write a
 * message series, etc.) but nothing in the app ever calls `fireTrigger()`
 * for them, so enabling one would silently do nothing.
 *
 * This field is the SINGLE SOURCE OF TRUTH for that split
 * (improvement-plan-2026-08.md Theme D1): every UI surface (TriggerListView,
 * TriggerEditor, the trigger detail page) and the dispatch guard in
 * `fireTrigger()` read it from here via `ACTIVE_TRIGGER_KEYS` below — none of
 * them keep their own hardcoded copy of "which triggers are real."
 */
export type TriggerStatus = "active" | "coming_soon";

export interface TriggerDef {
  key: string;
  label: string;
  description: string;
  status: TriggerStatus;
}

/** Fixed catalog of event triggers (Kahunas "Trigger List"). */
export const TRIGGER_CATALOG: TriggerDef[] = [
  { key: "new_client_created", label: "New client created", description: "When a new client is added to your roster.", status: "active" },
  { key: "client_check_in", label: "Client completes a check-in", description: "When a client sends their weekly check-in from the app.", status: "active" },
  { key: "nutrition_plan_added", label: "Nutrition plan added to your client", description: "When a nutrition plan is assigned to a client.", status: "active" },
  { key: "initial_qa_form", label: "Client completes initial Q&A form", description: "When a member completes the Welcome Q&A in the client app. Once per member.", status: "active" },
  { key: "workout_plan_added", label: "Workout plan added to your client", description: "When a workout program is assigned to a client.", status: "active" },
  { key: "supplement_plan_added", label: "Supplement plan added to your client", description: "When a supplement plan is assigned to a client.", status: "coming_soon" },
  { key: "workout_plan_updated", label: "Workout plan updated", description: "When a client's workout program changes.", status: "coming_soon" },
  { key: "nutrition_plan_updated", label: "Nutrition plan updated", description: "When a client's nutrition plan changes.", status: "coming_soon" },
  { key: "client_missed_check_in", label: "Client misses a check-in", description: "When a client misses a scheduled check-in.", status: "coming_soon" },
  { key: "client_check_in_reminder", label: "Client check-in reminder", description: "A reminder before a client's check-in is due.", status: "coming_soon" },
  { key: "client_birthday", label: "Client's birthday", description: "On a client's birthday.", status: "active" },
  { key: "supplement_plan_updated", label: "Supplement plan updated", description: "When a client's supplement plan changes.", status: "coming_soon" },
  // The campaign nurture sequence. One series, every campaign: whoever signs
  // up through ANY campaign landing page (or arrives tagged with a campaign)
  // gets these messages, spaced by their delays. The only trigger whose
  // delays are honoured -- see DELAYED_TRIGGER_KEYS.
  {
    key: "new_lead",
    label: "New lead (website or Facebook)",
    description:
      "When an enquiry comes in from the website form or a Facebook lead ad. Stops when they reply, book, buy or are marked lost. While this is off, these leads get the campaign sign-up sequence instead.",
    status: "active",
  },
  {
    key: "lead_no_answer",
    label: "No answer",
    description:
      "When a lead enters the No answer column, or you log a call they did not answer. Stops when they reply, book, buy or unsubscribe, or a person moves them.",
    status: "active",
  },
  {
    key: "lead_call_back",
    label: "Call back later",
    description:
      "When a lead enters the Call back later column. When you schedule a call for a day, it starts the morning after that day if they still have not been reached.",
    status: "active",
  },
  {
    key: "lead_call_booked",
    label: "Call booked",
    description:
      "When you schedule a call at a time: a confirmation straight away and a reminder before the call. [CALL_DAY] and [CALL_TIME] work in these messages; the later messages are counted back from the call.",
    status: "active",
  },
  {
    key: "lead_thinking",
    label: "Thinking about it",
    description:
      "When a lead enters the Thinking about it column. A reply is read by the inbox AI: wanting to book or talk makes them a hot lead; anything else moves them to Long-term nurture 7 days later.",
    status: "active",
  },
  {
    key: "lead_nurture",
    label: "Long-term nurture",
    description:
      "When a lead enters the Long-term nurture column. Only for leads who agreed to marketing. Every email carries an unsubscribe link.",
    status: "active",
  },
  {
    key: "lead_booked",
    label: "Lead books in",
    description: "When a lead moves to the booked stage on the leads board: a confirmation and what to bring. Stops if they no-show, buy or are marked lost.",
    status: "active",
  },
  {
    key: "lead_no_show",
    label: "Lead does not show up",
    description: "When a lead moves to the no-show stage: a note to rebook. Stops when they reply, book again, buy or are marked lost.",
    status: "active",
  },
  {
    key: "checkout_abandoned",
    label: "Checkout not finished",
    description:
      "When someone enters their details at an offer's checkout but does not pay before it times out. [OFFER_NAME] and [OFFER_LINK] (back to the offer) work in these messages. Stops if they buy, reply or are marked lost.",
    status: "active",
  },
  { key: "campaign_signup", label: "Campaign sign-up", description: "When someone signs up through a campaign landing page. The same follow-up sequence runs for every campaign; each message goes out after its delay.", status: "active" },
  {
    key: "appointment_confirmed",
    label: "Appointment confirmation",
    description:
      "Sent immediately via WhatsApp (or email) when a 1-to-1 appointment is booked or rescheduled, including treatment details, deposit balance if applicable, and the 12-hour cancellation policy.",
    status: "active",
  },
  {
    key: "appointment_reminder",
    label: "Appointment reminders",
    description:
      "Automatic WhatsApp (or email) reminders 24 hours and 2 hours before a 1-to-1 appointment. Skips cancelled or completed bookings.",
    status: "active",
  },
];

export const TRIGGER_LABELS: Record<string, string> = Object.fromEntries(
  TRIGGER_CATALOG.map((t) => [t.key, t.label]),
);

/**
 * Trigger keys that actually fire today — derived FROM the catalog's
 * `status` field above (never a separately-maintained list), so it can't
 * drift from what TRIGGER_CATALOG says. `fireTrigger()` (automations.ts)
 * guards on this before doing anything else.
 */
export const ACTIVE_TRIGGER_KEYS: ReadonlySet<string> = new Set(
  TRIGGER_CATALOG.filter((t) => t.status === "active").map((t) => t.key),
);

/**
 * The only channel/delay combination that actually sends today — see
 * `fireTrigger()` (automations.ts) and the birthday job
 * (automations/scheduler.ts), both of which dispatch through
 * `isMessageLive()` below instead of keeping their own copy of this rule.
 * Push/chat and any delayed message are configurable in the message editor
 * but are silently never sent otherwise (improvement-plan-2026-08.md Theme
 * D1) — the editor's channel/delay restriction reads these same constants
 * so the UI can never promise more than the dispatch code actually does.
 */
export const LIVE_CHANNEL: Channel = "email";
export const LIVE_DELAY_VALUE = 0;

/**
 * Triggers whose messages are QUEUED rather than sent on the spot, so their
 * delays mean what they say. Dispatched by lib/automations/nurture.ts through
 * the automation_queue table and the dispatch ticker. Every other trigger
 * still sends immediately and only its delay-0 messages (see isMessageLive).
 */
export const DELAYED_TRIGGER_KEYS: ReadonlySet<string> = new Set([
  "campaign_signup",
  "new_lead",
  "lead_no_answer",
  "lead_call_back",
  "lead_call_booked",
  "lead_thinking",
  "lead_nurture",
  "lead_booked",
  "lead_no_show",
  "checkout_abandoned",
]);

/**
 * The lead follow-up flows (lib/leadFlows): queued per lead, sent by the
 * ticker, by email or WhatsApp. They replaced GoHighLevel's lead workflows
 * (2026-11-11, extended 2026-11-25). The order is the order a column's flow
 * is looked for in (lib/leadFlows/definitions.ts flowForStage).
 */
export const LEAD_SEQUENCE_KEYS = [
  "new_lead",
  "lead_no_answer",
  "lead_call_back",
  "lead_call_booked",
  "lead_thinking",
  "lead_nurture",
  "lead_booked",
  "lead_no_show",
  "campaign_signup",
  "checkout_abandoned",
] as const;

/** Flows a reply does NOT stop: "ok thanks" to a booking confirmation must not cancel the reminder. */
export const KEEP_ON_REPLY: readonly string[] = ["lead_booked", "lead_call_booked"];
/** Flows a booking does NOT stop: they are about the booking. */
export const KEEP_ON_BOOKING: readonly string[] = ["lead_booked", "lead_call_booked"];

/** Sequences a lead's reply stops: a person has taken over the conversation. */
export const STOP_ON_REPLY: readonly string[] = LEAD_SEQUENCE_KEYS.filter((k) => !KEEP_ON_REPLY.includes(k));
/** Sequences booking in stops: no more "come and book" nudges. */
export const STOP_ON_BOOKED: readonly string[] = LEAD_SEQUENCE_KEYS.filter((k) => !KEEP_ON_BOOKING.includes(k));
/** Sequences a no-show stops: the booking they were about is gone. */
export const STOP_ON_NO_SHOW: readonly string[] = KEEP_ON_BOOKING;

/** 1-to-1 appointment confirmation & reminder triggers (send via WhatsApp with email fallback). */
export const APPOINTMENT_TRIGGER_KEYS: ReadonlySet<string> = new Set([
  "appointment_confirmed",
  "appointment_reminder",
]);

/** Channels that actually send for a trigger. Lead sequences and appointment triggers support WhatsApp + email. */
export function liveChannelsFor(triggerKey: string): Channel[] {
  return supportsDelays(triggerKey) || APPOINTMENT_TRIGGER_KEYS.has(triggerKey)
    ? ["email", "whatsapp"]
    : ["email"];
}

/**
 * WhatsApp messages go out between 9:00 and 21:00 Irish time, like the
 * broadcasts: a follow-up should not buzz someone's phone at 2am. Returns
 * the first moment at or after `at` inside that window (email is unchanged).
 */
export function inSendingHours(at: number, channel: Channel): number {
  if (channel !== "whatsapp") return at;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Dublin", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  const h = Number(parts.hour);
  const min = Number(parts.minute);
  if (h >= 9 && h < 21) return at;
  const hoursToNine = h < 9 ? 9 - h : 24 - h + 9;
  return at + hoursToNine * 3_600_000 - min * 60_000;
}

export function supportsDelays(triggerKey: string): boolean {
  return DELAYED_TRIGGER_KEYS.has(triggerKey);
}

/** A delay in the editor's units, as milliseconds. */
export function delayToMs(value: number, unit: IntervalUnit): number {
  const v = Math.max(0, Number(value) || 0);
  switch (unit) {
    case "days":
      return v * 86_400_000;
    case "hours":
      return v * 3_600_000;
    default:
      return v * 60_000;
  }
}

/**
 * True iff `m` would actually be dispatched — see LIVE_CHANNEL/LIVE_DELAY_VALUE
 * above. For a trigger that supports delays (DELAYED_TRIGGER_KEYS) the delay
 * is no longer a reason to drop a message: only the channel has to be live.
 */
export function isMessageLive(m: { channel: Channel; delayValue: number }, triggerKey?: string): boolean {
  if (triggerKey && supportsDelays(triggerKey)) return liveChannelsFor(triggerKey).includes(m.channel);
  return m.channel === LIVE_CHANNEL && m.delayValue === LIVE_DELAY_VALUE;
}

/** Personalisation short-codes available in message templates. */
export const SHORTCODES = ["[FIRST_NAME]", "[LAST_NAME]", "[BUSINESS_NAME]", "[BUSINESS_PHONE]", "[CALL_DAY]", "[CALL_TIME]"];

/**
 * Replace short-codes with real values. Case-insensitive, so [first_name],
 * [FIRST_NAME] and [First_Name] all work. Unknown codes are left as-is, and
 * so are the call codes outside a scheduled call.
 */
export function applyShortcodes(
  template: string,
  vars: {
    firstName?: string | null;
    lastName?: string | null;
    businessName?: string | null;
    businessPhone?: string | null;
    offerName?: string | null;
    offerLink?: string | null;
    callDay?: string | null;
    callTime?: string | null;
    treatment?: string | null;
    appointmentDay?: string | null;
    appointmentTime?: string | null;
    depositLine?: string | null;
  },
): string {
  const map: Record<string, string> = {
    first_name: (vars.firstName ?? "").trim(),
    last_name: (vars.lastName ?? "").trim(),
    business_name: (vars.businessName ?? "").trim(),
    // The business phone, from the business profile: never typed into copy.
    ...(vars.businessPhone != null ? { business_phone: vars.businessPhone.trim() } : {}),
    // Only for the checkout sequence (left as typed elsewhere).
    ...(vars.offerName != null ? { offer_name: vars.offerName.trim() } : {}),
    ...(vars.offerLink != null ? { offer_link: vars.offerLink.trim() } : {}),
    // Only for a scheduled call (lib/leadFlows/callPlan.ts formats them).
    ...(vars.callDay != null ? { call_day: vars.callDay.trim() } : {}),
    ...(vars.callTime != null ? { call_time: vars.callTime.trim() } : {}),
    // Only for 1-to-1 appointment confirmations & reminders.
    ...(vars.treatment != null ? { treatment: vars.treatment.trim() } : {}),
    ...(vars.appointmentDay != null ? { appointment_day: vars.appointmentDay.trim() } : {}),
    ...(vars.appointmentTime != null ? { appointment_time: vars.appointmentTime.trim() } : {}),
    ...(vars.depositLine != null ? { deposit_line: vars.depositLine } : {}),
  };
  return template.replace(/\[([a-z_]+)\]/gi, (whole, key: string) => {
    const v = map[key.toLowerCase()];
    return v !== undefined ? v : whole;
  });
}

export interface MessageInput {
  id?: number;
  channel: Channel;
  subject: string | null;
  template: string;
  attachmentFilename: string | null;
  attachmentOriginal: string | null;
  delayValue: number;
  delayUnit: IntervalUnit;
  /**
   * Lead flows only: comma-separated words matched against the lead's
   * interest ("hbot, hyperbaric"), or "other" for everyone the other
   * versions at the same time do not match. Null = everyone.
   */
  matchInterest?: string | null;
}

export interface TriggerInput {
  key: string;
  enabled: boolean;
  externalEnabled: boolean;
  messages: MessageInput[];
  /** Lead flows: the column that starts it, as a column ref; "" = none; undefined/null = the default. */
  startColumn?: string | null;
  /** Lead flows: where the card goes when the flow ends with no reply; "" = stays put; undefined/null = the default. */
  finishColumn?: string | null;
  finishAfterValue?: number | null;
  finishAfterUnit?: IntervalUnit | null;
}

export function blankMessage(): MessageInput {
  return {
    // Default a brand-new message card to the one channel/delay combo that
    // actually sends (was "chat" — a channel that's always silently dropped
    // today, see LIVE_CHANNEL above) so a freshly-added message starts in a
    // working state instead of a dead one.
    channel: LIVE_CHANNEL,
    subject: null,
    template: "",
    attachmentFilename: null,
    attachmentOriginal: null,
    delayValue: LIVE_DELAY_VALUE,
    delayUnit: "minutes",
  };
}

export const CHANNEL_LABEL: Record<Channel, string> = { email: "Email", whatsapp: "WhatsApp", push: "Push", chat: "Chat" };

function msg(channel: Channel, subject: string | null, template: string): MessageInput {
  return { channel, subject, template, attachmentFilename: null, attachmentOriginal: null, delayValue: 0, delayUnit: "minutes" };
}

/** Ready-made starter message for each trigger (shown when none is configured). */
export const DEFAULT_MESSAGES: Record<string, MessageInput[]> = {
  new_client_created: [
    msg("email", "Welcome to [BUSINESS_NAME]!", "Hi [FIRST_NAME],\n\nWelcome to [BUSINESS_NAME] — we're delighted to have you on board!\n\nLog in to your app to see your plan, book classes and track your progress. If you have any questions at all, just reply to this message.\n\nLet's get started!"),
  ],
  appointment_confirmed: [
    msg(
      "whatsapp",
      "Your [TREATMENT] appointment is confirmed — [APPOINTMENT_DAY] at [APPOINTMENT_TIME]",
      "Hi [FIRST_NAME], your [TREATMENT] appointment at [BUSINESS_NAME] is confirmed for [APPOINTMENT_DAY] at [APPOINTMENT_TIME].[DEPOSIT_LINE]\n\nPlease note our 12-hour cancellation policy: let us know at least 12 hours in advance if you need to reschedule or cancel, otherwise the session will be charged.",
    ),
  ],
  appointment_reminder: [
    {
      channel: "whatsapp",
      subject: "Reminder: [TREATMENT] tomorrow at [APPOINTMENT_TIME]",
      template:
        "Hi [FIRST_NAME], just a reminder about your [TREATMENT] appointment at [BUSINESS_NAME] tomorrow ([APPOINTMENT_DAY]) at [APPOINTMENT_TIME].[DEPOSIT_LINE]\n\nPlease remember our 12-hour cancellation policy — reply here if you need to change anything.",
      attachmentFilename: null,
      attachmentOriginal: null,
      delayValue: 24,
      delayUnit: "hours",
    },
    {
      channel: "whatsapp",
      subject: "See you soon: [TREATMENT] today at [APPOINTMENT_TIME]",
      template:
        "Hi [FIRST_NAME], see you soon for your [TREATMENT] at [BUSINESS_NAME] today at [APPOINTMENT_TIME].",
      attachmentFilename: null,
      attachmentOriginal: null,
      delayValue: 2,
      delayUnit: "hours",
    },
  ],
  client_check_in: [
    msg("chat", null, "Great work getting your check-in done, [FIRST_NAME]! I'll take a look and come back to you with any tweaks."),
  ],
  nutrition_plan_added: [
    msg("email", "Your new nutrition plan is ready, [FIRST_NAME]", "Hi [FIRST_NAME],\n\nYour new nutrition plan is live in your app. Have a read through and let me know if anything isn't clear. Consistency is everything — you've got this!"),
  ],
  initial_qa_form: [
    msg("chat", null, "Thanks for filling out your questionnaire, [FIRST_NAME]! This helps me tailor everything to you — your plan is on the way."),
  ],
  workout_plan_added: [
    msg("email", "Your new training plan, [FIRST_NAME]", "Hi [FIRST_NAME],\n\nYour new workout program is ready in your app. Take a look and let's get after it. Message me if you have any questions about the exercises or the plan."),
  ],
  supplement_plan_added: [
    msg("chat", null, "Hi [FIRST_NAME], your supplement plan is ready in your app. Any questions, just ask!"),
  ],
  workout_plan_updated: [
    msg("chat", null, "Hi [FIRST_NAME], I've updated your workout program — the latest version is in your app."),
  ],
  nutrition_plan_updated: [
    msg("chat", null, "Hi [FIRST_NAME], I've tweaked your nutrition plan — the updated version is ready in your app."),
  ],
  client_missed_check_in: [
    msg("chat", null, "Hi [FIRST_NAME], I noticed your check-in didn't come through this week — everything okay? Drop me a message whenever you're ready."),
  ],
  client_check_in_reminder: [
    msg("push", null, "Hi [FIRST_NAME], your check-in is due soon — take 2 minutes to log how the week went."),
  ],
  client_birthday: [
    msg("email", "Happy birthday, [FIRST_NAME]!", "Happy birthday, [FIRST_NAME]!\n\nWishing you a brilliant day from all of us at [BUSINESS_NAME]. Enjoy every minute — you deserve it!"),
  ],
  supplement_plan_updated: [
    msg("chat", null, "Hi [FIRST_NAME], your supplement plan has been updated — check the app for the details."),
  ],
  // Lead follow-ups. Plain and short: WhatsApp first because that is what
  // people answer here, then email. No prices, offers or promises (the
  // campaign house rules); the business edits these before switching on.
  new_lead: [
    msg("whatsapp", null, "Hi [FIRST_NAME], thanks for getting in touch with [BUSINESS_NAME]. We got your message and we'll call you shortly. If it's easier, reply here with a good time to talk."),
    { ...msg("email", "Your enquiry with [BUSINESS_NAME]", "Hi [FIRST_NAME],\n\nThanks for your enquiry. We'll be in touch soon to talk it through and find a time that suits you.\n\nIf you have a question in the meantime, just reply to this email.\n\n[BUSINESS_NAME]"), delayValue: 1, delayUnit: "hours" },
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], just following up on your enquiry. Would you like us to book you in? Reply with a day that suits and we'll find a time."), delayValue: 1, delayUnit: "days" },
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], we haven't managed to connect yet. No rush. When you're ready, reply here and we'll sort a time for you."), delayValue: 4, delayUnit: "days" },
  ],
  lead_booked: [
    msg("whatsapp", null, "Hi [FIRST_NAME], you're booked in with [BUSINESS_NAME]. If you need to change the time, just reply here."),
    { ...msg("email", "You're booked in with [BUSINESS_NAME]", "Hi [FIRST_NAME],\n\nThanks for booking. If anything changes, reply to this email or call us and we'll move it for you.\n\nSee you soon.\n\n[BUSINESS_NAME]"), delayValue: 5, delayUnit: "minutes" },
  ],
  lead_no_show: [
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], we missed you today. No problem at all. Would you like to rebook? Reply with a day that suits."), delayValue: 2, delayUnit: "hours" },
    { ...msg("email", "Shall we find another time, [FIRST_NAME]?", "Hi [FIRST_NAME],\n\nWe missed you at your appointment. Things come up. If you'd like to rebook, reply to this email and we'll find a time that works.\n\n[BUSINESS_NAME]"), delayValue: 3, delayUnit: "days" },
  ],
  // The column-started lead flows (2026-11-25). Neutral wording for every
  // business; Optimal Health's agreed copy is in lib/leadFlows/presets.ts.
  lead_no_answer: [
    msg("whatsapp", null, "Hi [FIRST_NAME], we tried to ring you about your enquiry with [BUSINESS_NAME] but couldn't get through. When's a good time to call you back?"),
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], happy to talk whenever suits you. Tell us a day and time and we'll ring you then. [BUSINESS_NAME]"), delayValue: 2, delayUnit: "days" },
  ],
  lead_call_back: [
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], following up from our chat the other day. Would you be free for a call today?"), delayValue: 2, delayUnit: "days" },
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], happy to talk whenever suits you. Tell us a day and time and we'll ring you then. [BUSINESS_NAME]"), delayValue: 4, delayUnit: "days" },
  ],
  lead_call_booked: [
    msg("whatsapp", null, "Hi [FIRST_NAME], you're booked for a call with [BUSINESS_NAME] on [CALL_DAY] at [CALL_TIME]. We'll ring you on this number. If you need to change it, reply here."),
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], a reminder that we'll ring you at [CALL_TIME] today. [BUSINESS_NAME]"), delayValue: 1, delayUnit: "hours" },
  ],
  lead_thinking: [
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], following up from our chat. No rush. Have you any questions, or would you like to book in?"), delayValue: 5, delayUnit: "days" },
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], one last check: would you like to book in? If now isn't the time, message us whenever suits. [BUSINESS_NAME]"), delayValue: 10, delayUnit: "days" },
  ],
  lead_nurture: [
    msg("email", "Thanks again from [BUSINESS_NAME]", "Hi [FIRST_NAME],\n\nThanks again for getting in touch with [BUSINESS_NAME]. If you have a question, reply to this email and we'll answer it.\n\n[BUSINESS_NAME]"),
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], any questions? Ask here and we'll answer. [BUSINESS_NAME]"), delayValue: 14, delayUnit: "days" },
    { ...msg("email", "Still thinking about it?", "Hi [FIRST_NAME],\n\nThis is the last email in this series. When you'd like to book, reply here and we'll find a time.\n\n[BUSINESS_NAME]"), delayValue: 42, delayUnit: "days" },
  ],
  checkout_abandoned: [
    { ...msg("whatsapp", null, "Hi [FIRST_NAME], it looks like your booking for [OFFER_NAME] didn't go through. If you'd still like it, you can finish here: [OFFER_LINK]. Any questions, just reply."), delayValue: 1, delayUnit: "hours" },
    { ...msg("email", "Your [OFFER_NAME] booking", "Hi [FIRST_NAME],\n\nYou started booking [OFFER_NAME] but the payment didn't finish. If you'd still like it, you can pick up where you left off here:\n\n[OFFER_LINK]\n\nIf something went wrong or you have a question, just reply to this email.\n\n[BUSINESS_NAME]"), delayValue: 1, delayUnit: "days" },
  ],
  campaign_signup: [
    msg("email", "Thanks for signing up, [FIRST_NAME]", "Hi [FIRST_NAME],\n\nThanks for signing up with [BUSINESS_NAME]. We'll be in touch very shortly to get you booked in — if you'd rather not wait, just reply to this email and we'll sort it now.\n\nTalk soon."),
    { ...msg("email", "A quick question, [FIRST_NAME]", "Hi [FIRST_NAME],\n\nJust checking in — what made you sign up? Knowing what you're hoping to get out of it helps us point you at the right first step.\n\nReply with a line or two and we'll take it from there."), delayValue: 2, delayUnit: "days" },
    { ...msg("email", "Still thinking it over, [FIRST_NAME]?", "Hi [FIRST_NAME],\n\nNo pressure at all — but if there's anything holding you back, tell us and we'll answer it straight. When you're ready, reply here and we'll get you in.\n\n[BUSINESS_NAME]"), delayValue: 5, delayUnit: "days" },
  ],
};
