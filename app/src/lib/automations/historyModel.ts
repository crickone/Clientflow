import { delayToMs, type MessageInput } from "@/lib/automationModel";
import { interestMatches, OTHER_INTEREST } from "@/lib/leadFlows/flowPlan";

export type AutomationHistoryStatus = "sent" | "queued" | "failed" | "cancelled" | "held";

export interface AutomationHistoryEntry {
  id: string;
  triggerKey: string;
  messageIndex: number | null;
  messageLabel: string;
  recipientName: string;
  recipientContact: string | null;
  recipientHref: string | null;
  runHref: string | null;
  channel: string;
  status: AutomationHistoryStatus;
  subject: string | null;
  body: string | null;
  error: string | null;
  timestamp: number;
  dueAt: number | null;
  sentAt: number | null;
  meta: string | null;
}

export interface AutomationHistorySummary {
  total: number;
  sent: number;
  queued: number;
  failed: number;
  cancelled: number;
  held: number;
}

export interface AutomationMessageBucket {
  index: number;
  label: string;
  channel: string;
  count: number;
}

export interface AutomationHistoryResponse {
  triggerKey: string;
  triggerLabel: string;
  messageIndex: number | null;
  messages: AutomationMessageBucket[];
  summary: AutomationHistorySummary;
  entries: AutomationHistoryEntry[];
  truncated: boolean;
  totalMatching: number;
}

/** Extract the trailing `(#123)` appointment id written by `appointmentLogSubject`. */
export function parseAppointmentIdFromLogSubject(subject: string | null | undefined): number | null {
  if (!subject) return null;
  const m = /\(#(\d+)\)\s*$/.exec(subject.trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Normalise an Irish or international phone number to comparable digits for fallback matching. */
export function normalizePhoneDigits(raw: string | null | undefined): string {
  if (!raw) return "";
  let digits = raw.replace(/\D+/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("353") && digits.length >= 11) {
    digits = `0${digits.slice(3)}`;
  }
  return digits;
}

/** Build a clear short label for one message card inside an automation trigger. */
export function describeMessageLabel(
  triggerKey: string,
  index: number,
  msg?: Pick<MessageInput, "delayValue" | "delayUnit" | "matchInterest" | "channel">,
): string {
  const base = `Message ${index + 1}`;
  if (triggerKey === "appointment_reminder") {
    if (index === 0) return `${base} (24h reminder)`;
    if (index === 1) return `${base} (2h reminder)`;
  }
  if (triggerKey === "appointment_confirmed" && index === 0) {
    return `${base} (Confirmation)`;
  }
  const kw = msg?.matchInterest?.trim();
  if (kw) {
    const first = kw.split(",")[0]?.trim() || kw;
    const tag = first.toLowerCase() === OTHER_INTEREST ? "General" : first.toUpperCase();
    return `${base} (${tag})`;
  }
  return base;
}

/**
 * Compute the logical `step` number (matching `pickForInterest` in flowPlan.ts)
 * for each editor message index. Messages with `matchInterest` sharing the same
 * delay collapse into one logical step per lead; unconditional messages each
 * occupy their own step.
 */
export function logicalStepIndices(
  messages: Pick<MessageInput, "delayValue" | "delayUnit" | "matchInterest">[],
): number[] {
  const interestSlotStep = new Map<number, number>();
  let nextStep = 0;
  return messages.map((m) => {
    const kw = m.matchInterest?.trim();
    if (!kw) {
      return nextStep++;
    }
    const ms = delayToMs(m.delayValue, m.delayUnit);
    const existing = interestSlotStep.get(ms);
    if (existing !== undefined) return existing;
    const assigned = nextStep++;
    interestSlotStep.set(ms, assigned);
    return assigned;
  });
}

function normText(v: string | null | undefined): string {
  return (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Resolve which editor message index (`0..N-1`) a queued/sent lead-flow row
 * belongs to, handling both new rows (`messagePosition != null`) and legacy
 * rows created before `message_position` existed (including interest variants).
 */
export function resolveQueueRowMessageIndex(
  row: {
    messagePosition?: number | null;
    step?: number | null;
    channel: string;
    subject: string | null;
  },
  editorMessages: Pick<MessageInput, "channel" | "subject" | "delayValue" | "delayUnit" | "matchInterest">[],
  leadInterest?: string | null,
): number | null {
  if (row.messagePosition != null && row.messagePosition >= 0) {
    return row.messagePosition;
  }
  if (row.step == null || row.step < 0) return null;
  if (editorMessages.length === 0) return row.step;

  const logicalSteps = logicalStepIndices(editorMessages);
  const candidates: number[] = [];
  logicalSteps.forEach((s, idx) => {
    if (s === row.step) candidates.push(idx);
  });

  if (candidates.length === 0) {
    return row.step < editorMessages.length ? row.step : null;
  }
  if (candidates.length === 1) {
    return candidates[0]!;
  }

  // Multiple interest variants share this logical step (e.g. Week 2 of lead_nurture).
  // 1. Exact subject match when both carry a static subject.
  const rowSubj = normText(row.subject);
  if (rowSubj) {
    const bySubj = candidates.find((idx) => {
      const tplSubj = normText(editorMessages[idx]?.subject);
      return tplSubj.length > 0 && !tplSubj.includes("[") && tplSubj === rowSubj;
    });
    if (bySubj !== undefined) return bySubj;
  }

  // 2. Match against the lead's recorded therapy interest (same precedence as pickForInterest).
  let otherIdx: number | undefined;
  for (const idx of candidates) {
    const kw = editorMessages[idx]?.matchInterest?.trim();
    if (!kw) continue;
    if (kw.toLowerCase() === OTHER_INTEREST) {
      if (otherIdx === undefined) otherIdx = idx;
      continue;
    }
    if (interestMatches(kw, leadInterest)) return idx;
  }
  if (otherIdx !== undefined) return otherIdx;

  // 3. Channel match fallback, then first candidate.
  const byChannel = candidates.find((idx) => editorMessages[idx]?.channel === row.channel);
  return byChannel ?? candidates[0]!;
}

/**
 * Resolve which editor message index (`0..N-1`) an `automation_log` row
 * belongs to, handling both new rows (`messagePosition != null`) and legacy
 * rows (such as 24h vs 2h appointment reminders).
 */
export function resolveLogRowMessageIndex(
  triggerKey: string,
  row: {
    messagePosition?: number | null;
    triggerName: string;
    channel: string;
    subject: string | null;
  },
  editorMessages: Pick<MessageInput, "channel" | "subject">[],
): number {
  if (row.messagePosition != null && row.messagePosition >= 0) {
    return row.messagePosition;
  }
  if (triggerKey === "appointment_reminder") {
    const subj = row.subject ?? "";
    const name = row.triggerName ?? "";
    if (/\b2h\b/i.test(subj) || /\(2h\)/i.test(name)) return 1;
    return 0;
  }
  if (triggerKey === "appointment_confirmed" || editorMessages.length <= 1) {
    return 0;
  }
  const rowSubj = normText(row.subject);
  if (rowSubj) {
    const exact = editorMessages.findIndex((m) => {
      const tpl = normText(m.subject);
      return tpl.length > 0 && !tpl.includes("[") && tpl === rowSubj;
    });
    if (exact >= 0) return exact;
  }
  const byChannel = editorMessages.findIndex((m) => m.channel === row.channel);
  return byChannel >= 0 ? byChannel : 0;
}

/** Match a legacy WhatsApp automation_log row to the closest outbound client_messages row (within 90s). */
export function matchClientMessageBody(
  logSentAtMs: number,
  clientMsgs: { sentAtMs: number; content: string }[],
  windowMs = 90_000,
): string | null {
  let best: { diff: number; content: string } | null = null;
  for (const m of clientMsgs) {
    const diff = Math.abs(m.sentAtMs - logSentAtMs);
    if (diff <= windowMs && (!best || diff < best.diff)) {
      best = { diff, content: m.content };
    }
  }
  return best?.content ?? null;
}

export function summarizeHistory(entries: Pick<AutomationHistoryEntry, "status">[]): AutomationHistorySummary {
  const summary: AutomationHistorySummary = {
    total: entries.length,
    sent: 0,
    queued: 0,
    failed: 0,
    cancelled: 0,
    held: 0,
  };
  for (const e of entries) {
    if (e.status === "sent") summary.sent++;
    else if (e.status === "queued") summary.queued++;
    else if (e.status === "failed") summary.failed++;
    else if (e.status === "cancelled") summary.cancelled++;
    else if (e.status === "held") summary.held++;
  }
  return summary;
}
