/**
 * Pure models and helpers for Adonis Calls (client + server safe).
 */

export type VideoCallStatus = "scheduled" | "lobby" | "live" | "ended";

export const CALL_DURATIONS = [15, 30, 45, 60, 90] as const;

export interface VideoCallRecord {
  code: string;
  tenantId: number;
  businessName: string;
  title: string;
  description: string;
  hostName: string;
  hostEmail: string;
  status: VideoCallStatus;
  recordEnabled: boolean;
  guestAllowed: boolean;
  createdAt: number;
  scheduledFor: number | null;
  durationMin: number | null;
  invitedEmails: string[];
  calendarEventId: number | null;
  reminderSentAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  durationSec: number | null;
  participants: string[];
  transcript: string | null;
  summary: string | null;
  actionItems: string[];
  hasAudio: boolean;
  linkedClientId: number | null;
  linkedLeadId: number | null;
}

export interface PublicCallInfo {
  code: string;
  title: string;
  description: string;
  businessName: string;
  hostName: string;
  status: VideoCallStatus;
  recordEnabled: boolean;
  guestAllowed: boolean;
  scheduledFor: number | null;
  durationMin: number | null;
}

export interface CallTeammateOption {
  id: number;
  name: string;
  email: string;
  role: string;
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const ROOM_CODE_RE = /^[a-z0-9]{3,4}-[a-z0-9]{4}-[a-z0-9]{3,4}$/;
export const CALL_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanCallEmails(emails: readonly string[] | undefined, max = 20): string[] {
  if (!emails) return [];
  return Array.from(
    new Set(
      emails
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => CALL_EMAIL_RE.test(e)),
    ),
  ).slice(0, max);
}

export function isValidRoomCode(code: string | null | undefined): boolean {
  if (!code) return false;
  return ROOM_CODE_RE.test(code.trim().toLowerCase());
}

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function formatRoomCodeFromBytes(bytes: Uint8Array): string {
  const chars: string[] = [];
  for (let i = 0; i < 10; i++) {
    chars.push(CODE_ALPHABET[bytes[i % bytes.length] % CODE_ALPHABET.length]);
  }
  return `${chars.slice(0, 3).join("")}-${chars.slice(3, 7).join("")}-${chars.slice(7, 10).join("")}`;
}

export function formatCallDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "0:00";
  const whole = Math.floor(sec);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function callInitials(nameOrEmail: string): string {
  const cleaned = nameOrEmail.trim();
  if (!cleaned) return "AD";
  const base = cleaned.includes("@") ? cleaned.split("@")[0].replace(/[._-]+/g, " ") : cleaned;
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return base.slice(0, 2).toUpperCase();
}

export function buildIceServers(env: Record<string, string | undefined>): IceServerConfig[] {
  const servers: IceServerConfig[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
  ];

  const turnUrl = env.CALLS_TURN_URL?.trim();
  if (turnUrl) {
    const urls = turnUrl
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      const entry: IceServerConfig = { urls: urls.length === 1 ? urls[0] : urls };
      if (env.CALLS_TURN_USERNAME?.trim()) entry.username = env.CALLS_TURN_USERNAME.trim();
      if (env.CALLS_TURN_CREDENTIAL?.trim()) entry.credential = env.CALLS_TURN_CREDENTIAL.trim();
      servers.push(entry);
    }
  }

  return servers;
}

export function parseSummaryJson(raw: string): { summary: string; actionItems: string[] } {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as { summary?: unknown; actionItems?: unknown; action_items?: unknown };
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    const rawItems = Array.isArray(parsed.actionItems)
      ? parsed.actionItems
      : Array.isArray(parsed.action_items)
        ? parsed.action_items
        : [];
    const actionItems = rawItems
      .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      .map((x) => x.trim())
      .slice(0, 8);
    if (summary) return { summary, actionItems };
  } catch {
    // Fallback to plain text summary
  }
  return {
    summary: trimmed.slice(0, 1200),
    actionItems: [],
  };
}

/** True when a call is scheduled and hasn't ended yet (includes up to 2h grace past start). */
export function isUpcomingCall(
  call: Pick<VideoCallRecord, "status" | "scheduledFor" | "durationMin">,
  nowMs = Date.now(),
): boolean {
  if (call.status === "ended") return false;
  if (call.status === "live") return Boolean(call.scheduledFor);
  if (!call.scheduledFor) return false;
  const durationMs = Math.max(15, call.durationMin ?? 30) * 60_000;
  return call.scheduledFor + durationMs + 60 * 60_000 >= nowMs;
}

/** Compact relative countdown label for an upcoming scheduled call. */
export function formatCountdownLabel(scheduledFor: number, nowMs = Date.now()): string {
  const diffMin = Math.round((scheduledFor - nowMs) / 60_000);
  if (diffMin <= -5) return "In progress";
  if (diffMin <= 2) return "Starting now";
  if (diffMin < 60) return `In ${diffMin} min`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `In ${diffHours}h`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays === 1) return "Tomorrow";
  if (diffDays < 7) return `In ${diffDays} days`;
  return `In ${Math.round(diffDays / 7)}w`;
}

/** Format date/time range cleanly in Ireland/UK timezone (or browser local when called on client). */
export function formatScheduledRange(
  scheduledFor: number,
  durationMin: number | null | undefined,
  timeZone?: string,
): { dateLabel: string; timeRange: string; monthShort: string; dayNum: string } {
  const start = new Date(scheduledFor);
  const end = new Date(scheduledFor + Math.max(15, durationMin ?? 30) * 60_000);
  const tzOpt = timeZone ? { timeZone } : {};
  const dateLabel = new Intl.DateTimeFormat("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...tzOpt,
  }).format(start);
  const fmtTime = new Intl.DateTimeFormat("en-IE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...tzOpt,
  });
  const monthShort = new Intl.DateTimeFormat("en-IE", { month: "short", ...tzOpt })
    .format(start)
    .toUpperCase();
  const dayNum = new Intl.DateTimeFormat("en-IE", { day: "2-digit", ...tzOpt }).format(start);
  return {
    dateLabel,
    timeRange: `${fmtTime.format(start)} - ${fmtTime.format(end)}`,
    monthShort,
    dayNum,
  };
}
