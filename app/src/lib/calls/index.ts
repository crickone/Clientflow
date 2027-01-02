import "server-only";

import { getBusinessProfile } from "@/lib/businessProfile";
import { buildCallIcs, buildGoogleCalendarUrl } from "./ics";
import {
  callTimeZoneForTenant,
  currentCallAdapters,
  withCallAdapters,
  type CallAdapters,
  type CallEmailRequest,
} from "./ports";
import {
  buildIceServers,
  cleanCallEmails,
  isValidRoomCode,
  type CallTeammateOption,
  type PublicCallInfo,
  type VideoCallRecord,
  type VideoCallStatus,
} from "./model";
import { dispatchDueCallReminders, removeCallFromDiary, syncCallToDiary } from "./calendarSync";
import { sendCallInviteEmails } from "./inviteEmail";
import {
  createCallRoom,
  deleteCallForTenant,
  ensureCallTables,
  getCallAudioFilePath,
  getCallForTenant,
  getPublicCallInfo,
  listCallsForTenant,
  listDueCallReminders,
  listTenantTeammates,
  markCallReminderSent,
  recordGuestParticipant,
  saveAndTranscribeCallRecording,
  updateCallForTenant,
} from "./store";

/**
 * Video calls (CONTEXT.md): the single server-side module owning room creation,
 * scheduling/rescheduling/unscheduling, invitee management, Diary synchronization,
 * recording transcription/summarization, and 15-minute reminders.
 */

/** Build the public `/meet/<code>` join URL from either request headers or an explicit base URL. */
export function buildCallJoinUrl(
  code: string,
  source: { headers?: { get(name: string): string | null }; baseUrl?: string },
): string {
  if (source.baseUrl) {
    return `${source.baseUrl.replace(/\/+$/, "")}/meet/${code}`;
  }
  const proto = source.headers?.get("x-forwarded-proto") || "https";
  const host =
    source.headers?.get("x-forwarded-host") ||
    source.headers?.get("host") ||
    "app.adonisagent.ie";
  return `${proto}://${host}/meet/${code}`;
}

export interface CreateCallInput {
  tenantId: number;
  tenantName: string;
  userId?: number;
  hostName: string;
  hostEmail: string;
  title?: string;
  description?: string;
  recordEnabled?: boolean;
  guestAllowed?: boolean;
  scheduledFor?: number | null;
  durationMin?: number | null;
  invitedEmails?: string[];
  sendInvites?: boolean;
  linkedClientId?: number | null;
  linkedLeadId?: number | null;
  joinBase?: { headers?: { get(name: string): string | null }; baseUrl?: string };
}

export interface CreateCallResult {
  call: VideoCallRecord;
  joinUrl: string;
  invitesSent: number;
  inviteError: string | null;
}

/**
 * Create a new video call room, sync its Diary entry if scheduled, and send
 * initial invite emails when requested.
 */
export async function createCall(input: CreateCallInput): Promise<CreateCallResult> {
  let businessName = input.tenantName;
  try {
    businessName = getBusinessProfile().businessName || input.tenantName;
  } catch {
    // fallback to tenant name
  }

  const scheduledFor =
    typeof input.scheduledFor === "number" && Number.isFinite(input.scheduledFor) && input.scheduledFor > 0
      ? Math.round(input.scheduledFor)
      : null;

  let call = createCallRoom({
    tenantId: input.tenantId,
    businessName,
    title: typeof input.title === "string" ? input.title : scheduledFor ? "Scheduled Call" : "Quick Call",
    description: typeof input.description === "string" ? input.description : "",
    hostName: input.hostName.trim() || input.hostEmail,
    hostEmail: input.hostEmail,
    recordEnabled: input.recordEnabled !== false,
    guestAllowed: input.guestAllowed !== false,
    scheduledFor,
    durationMin: typeof input.durationMin === "number" ? input.durationMin : scheduledFor ? 30 : null,
    invitedEmails: input.invitedEmails ?? [],
    linkedClientId: input.linkedClientId ?? null,
    linkedLeadId: input.linkedLeadId ?? null,
  });

  const joinUrl = buildCallJoinUrl(call.code, input.joinBase ?? {});

  if (call.scheduledFor) {
    syncCallToDiary({ call, joinUrl, userId: input.userId });
    call = getCallForTenant(input.tenantId, call.code) ?? call;
  }

  let invitesSent = 0;
  let inviteError: string | null = null;
  if (input.sendInvites && call.invitedEmails.length > 0) {
    const res = await sendCallInviteEmails({
      tenantId: input.tenantId,
      call,
      emails: call.invitedEmails,
      senderName: input.hostName.trim() || input.hostEmail,
      senderEmail: input.hostEmail,
      joinUrl,
      kind: "invite",
    });
    invitesSent = res.sent;
    inviteError = res.sent === 0 ? res.lastError : null;
  }

  return { call, joinUrl, invitesSent, inviteError };
}

export interface UpdateCallInput {
  tenantId: number;
  code: string;
  userId?: number;
  actorName: string;
  actorEmail: string;
  title?: string;
  description?: string;
  status?: VideoCallStatus;
  recordEnabled?: boolean;
  scheduledFor?: number | null;
  durationMin?: number | null;
  invitedEmails?: string[];
  resendInvites?: boolean;
  startedAt?: number;
  endedAt?: number;
  durationSec?: number;
  addParticipant?: string;
  participants?: string[];
  joinBase?: { headers?: { get(name: string): string | null }; baseUrl?: string };
}

export interface UpdateCallResult {
  call: VideoCallRecord;
  joinUrl: string;
  invitesSent: number;
}

/**
 * Update a call room and enforce Diary invariants:
 *  - when scheduled and schedule/title/description/invitees change (or no Diary row exists),
 *    upsert the Diary entry in the tenant's time zone;
 *  - when unscheduled (`scheduledFor` cleared to null), remove any linked Diary row
 *    and clear `calendarEventId`.
 */
export async function updateCall(input: UpdateCallInput): Promise<UpdateCallResult | null> {
  const before = getCallForTenant(input.tenantId, input.code);
  if (!before) return null;

  let updated = updateCallForTenant(input.tenantId, input.code, {
    title: input.title,
    description: input.description,
    status: input.status,
    recordEnabled: input.recordEnabled,
    scheduledFor: input.scheduledFor,
    durationMin: input.durationMin,
    invitedEmails: input.invitedEmails,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    durationSec: input.durationSec,
    addParticipant: input.addParticipant,
    participants: input.participants,
  });
  if (!updated) return null;

  const joinUrl = buildCallJoinUrl(updated.code, input.joinBase ?? {});

  if (updated.scheduledFor) {
    const needsDiarySync =
      updated.calendarEventId == null ||
      input.scheduledFor !== undefined ||
      input.durationMin !== undefined ||
      input.title !== undefined ||
      input.description !== undefined ||
      input.invitedEmails !== undefined;
    if (needsDiarySync) {
      syncCallToDiary({ call: updated, joinUrl, userId: input.userId });
      updated = getCallForTenant(input.tenantId, updated.code) ?? updated;
    }
  } else if (before.calendarEventId != null) {
    // Unscheduled: remove the stale Diary row and clear the link.
    removeCallFromDiary(before.calendarEventId);
    updated = updateCallForTenant(input.tenantId, updated.code, { calendarEventId: null }) ?? updated;
  }

  let invitesSent = 0;
  if (input.resendInvites && updated.invitedEmails.length > 0) {
    const timeChanged =
      input.scheduledFor !== undefined && input.scheduledFor !== before.scheduledFor;
    const res = await sendCallInviteEmails({
      tenantId: input.tenantId,
      call: updated,
      emails: updated.invitedEmails,
      senderName: input.actorName.trim() || input.actorEmail,
      senderEmail: input.actorEmail,
      joinUrl,
      kind: timeChanged ? "rescheduled" : "invite",
    });
    invitesSent = res.sent;
  }

  return { call: updated, joinUrl, invitesSent };
}

export interface InviteToCallInput {
  tenantId: number;
  code: string;
  userId?: number;
  senderName: string;
  senderEmail: string;
  emails: string[];
  note?: string;
  joinBase?: { headers?: { get(name: string): string | null }; baseUrl?: string };
}

export type InviteToCallResult =
  | { ok: true; sent: number; joinUrl: string; call: VideoCallRecord }
  | { ok: false; status: 400 | 404 | 502; error: string };

/**
 * Invite additional email recipients to an existing call, keep its Diary entry
 * in sync when scheduled, and dispatch invite emails.
 */
export async function inviteToCall(input: InviteToCallInput): Promise<InviteToCallResult> {
  const call = getCallForTenant(input.tenantId, input.code);
  if (!call) return { ok: false, status: 404, error: "Call not found." };

  const emails = cleanCallEmails(input.emails, 12);
  if (emails.length === 0) {
    return { ok: false, status: 400, error: "Enter at least one valid email address." };
  }

  let updated = updateCallForTenant(input.tenantId, input.code, { addInvitedEmails: emails }) ?? call;
  const joinUrl = buildCallJoinUrl(updated.code, input.joinBase ?? {});

  if (updated.scheduledFor) {
    syncCallToDiary({ call: updated, joinUrl, userId: input.userId });
    updated = getCallForTenant(input.tenantId, updated.code) ?? updated;
  }

  const note = (input.note ?? "").trim().slice(0, 300);
  const res = await sendCallInviteEmails({
    tenantId: input.tenantId,
    call: updated,
    emails,
    senderName: input.senderName.trim() || input.senderEmail,
    senderEmail: input.senderEmail,
    joinUrl,
    note: note || undefined,
    kind: "invite",
  });

  if (res.sent === 0) {
    return {
      ok: false,
      status: 502,
      error: res.lastError || "Could not send invite email. You can still copy and share the call link.",
    };
  }

  return { ok: true, sent: res.sent, joinUrl, call: updated };
}

/** Delete a call room, its stored recording file, and any linked Diary entry. */
export function deleteCall(tenantId: number, code: string): boolean {
  const existing = getCallForTenant(tenantId, code);
  const ok = deleteCallForTenant(tenantId, code);
  if (!ok) return false;
  if (existing?.calendarEventId) {
    removeCallFromDiary(existing.calendarEventId);
  }
  return true;
}

export const processCallRecording = saveAndTranscribeCallRecording;

export {
  buildCallIcs,
  buildGoogleCalendarUrl,
  buildIceServers,
  callTimeZoneForTenant,
  cleanCallEmails,
  createCallRoom,
  currentCallAdapters,
  deleteCallForTenant,
  dispatchDueCallReminders,
  ensureCallTables,
  getCallAudioFilePath,
  getCallForTenant,
  getPublicCallInfo,
  isValidRoomCode,
  listCallsForTenant,
  listDueCallReminders,
  listTenantTeammates,
  markCallReminderSent,
  recordGuestParticipant,
  removeCallFromDiary,
  saveAndTranscribeCallRecording,
  sendCallInviteEmails,
  syncCallToDiary,
  updateCallForTenant,
  withCallAdapters,
  type CallAdapters,
  type CallEmailRequest,
  type CallTeammateOption,
  type PublicCallInfo,
  type VideoCallRecord,
  type VideoCallStatus,
};
