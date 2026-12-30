import type { SchedulingMode } from "@/lib/scheduling/mode";

export interface SpokenClassSlot {
  sessionId: number;
  name: string;
  startTime: string;
  spotsLeft: number;
  capacity: number;
  instructor?: string | null;
}

/** Pick up to `max` evenly spaced spoken-friendly free slots for the voice agent to read aloud. */
export function selectSpokenSlots(freeTimes: string[], max = 5): string[] {
  if (freeTimes.length <= max) return freeTimes;
  const out: string[] = [];
  const step = (freeTimes.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) {
    out.push(freeTimes[Math.round(i * step)]!);
  }
  return out;
}

export function formatSpokenAvailability(date: string, freeTimes: string[], closed: boolean): string {
  if (closed) return `We are closed on ${date}. Ask the caller for another day.`;
  if (freeTimes.length === 0) return `There are no open slots left on ${date}. Suggest trying the next day.`;
  const picks = selectSpokenSlots(freeTimes, 5);
  return `Open times on ${date}: ${picks.join(", ")}. Ask which time suits the caller best.`;
}

/** Spoken-friendly summary of live gym / group classes with open spots on a date. */
export function formatSpokenClassAvailability(date: string, classes: readonly SpokenClassSlot[]): string {
  if (classes.length === 0) {
    return `There are no open classes with spots left on ${date}. Suggest checking another day or offering a coach callback.`;
  }
  const picks = classes.slice(0, 5).map((c) => {
    const spots = c.spotsLeft === 1 ? "1 spot left" : `${c.spotsLeft} spots left`;
    return `${c.name} at ${c.startTime} (${spots})`;
  });
  return `Open classes on ${date}: ${picks.join(", ")}. Ask which class suits the caller best.`;
}

/** Spoken guidance when a caller asks to book a 1:1 appointment without a matched active treatment. */
export function formatMissingTherapyPrompt(availableNames: readonly string[]): string {
  const names = availableNames.map((n) => n.trim()).filter(Boolean).slice(0, 6);
  if (names.length === 0) {
    return "No bookable treatments are configured right now. Offer to take the caller's details for a callback from the team.";
  }
  return `Confirm which treatment the caller wants before booking. Available treatments: ${names.join(", ")}.`;
}

/** Which Gemini Voice tool names are allowed for a tenant's active scheduling mode. */
export function voiceToolNamesForMode(mode: SchedulingMode): string[] {
  const shared = ["transfer_to_human", "mark_do_not_call", "end_call"];
  if (mode === "appointments") {
    return ["check_availability", "book_appointment", ...shared];
  }
  if (mode === "timetable") {
    return ["check_class_availability", "book_class_trial", ...shared];
  }
  return [
    "check_availability",
    "book_appointment",
    "check_class_availability",
    "book_class_trial",
    ...shared,
  ];
}

/** Runtime check enforcing the same mode contract as session setup tool declarations. */
export function isVoiceToolAllowedForMode(mode: SchedulingMode, toolName: string): boolean {
  return voiceToolNamesForMode(mode).includes(toolName);
}

/** Spoken fallback if the model invokes a tool outside the business's active scheduling mode. */
export function spokenToolModeMismatch(mode: SchedulingMode, toolName: string): string {
  if (mode === "appointments" && (toolName === "check_class_availability" || toolName === "book_class_trial")) {
    return "This business books 1:1 appointments rather than group classes. Use check_availability and book_appointment instead.";
  }
  if (mode === "timetable" && (toolName === "check_availability" || toolName === "book_appointment")) {
    return "This business books group classes on the timetable rather than 1:1 appointments. Use check_class_availability and book_class_trial instead.";
  }
  return "That action is not available for this business. Continue helping the caller normally.";
}
