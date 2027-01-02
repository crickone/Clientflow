import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { controlSqlite } from "@/lib/db/control";
import { BUDGET_OPEN_MODEL, MODELS } from "@/lib/ai/client";
import { meteredText } from "@/lib/ai/metered";
import { transcribeAudio, transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import {
  cleanCallEmails,
  formatRoomCodeFromBytes,
  isValidRoomCode,
  parseSummaryJson,
  type CallTeammateOption,
  type PublicCallInfo,
  type VideoCallRecord,
  type VideoCallStatus,
} from "./model";
import { currentCallAdapters } from "./ports";

const DATA_DIR = path.join(process.cwd(), "data");
const CALLS_AUDIO_DIR = path.join(DATA_DIR, "calls");

let ensured = false;

export function ensureCallTables() {
  if (ensured) return;
  controlSqlite.exec(`
    CREATE TABLE IF NOT EXISTS video_call_rooms (
      code TEXT PRIMARY KEY,
      tenant_id INTEGER NOT NULL,
      business_name TEXT NOT NULL,
      title TEXT NOT NULL,
      host_name TEXT NOT NULL,
      host_email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'lobby',
      record_enabled INTEGER NOT NULL DEFAULT 1,
      guest_allowed INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      ended_at INTEGER,
      duration_sec INTEGER,
      participants_json TEXT NOT NULL DEFAULT '[]',
      transcript TEXT,
      summary TEXT,
      action_items_json TEXT NOT NULL DEFAULT '[]',
      recording_file TEXT,
      linked_client_id INTEGER,
      linked_lead_id INTEGER,
      scheduled_for INTEGER,
      duration_min INTEGER,
      description TEXT NOT NULL DEFAULT '',
      invited_emails_json TEXT NOT NULL DEFAULT '[]',
      calendar_event_id INTEGER,
      reminder_sent_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_video_call_rooms_tenant_created
      ON video_call_rooms(tenant_id, created_at DESC);
  `);

  // Safe additive migrations for existing production databases.
  const cols = new Set(
    (
      controlSqlite
        .prepare("PRAGMA table_info(video_call_rooms)")
        .all() as Array<{ name: string }>
    ).map((c) => c.name),
  );
  const migrations: Array<[string, string]> = [
    ["scheduled_for", "ALTER TABLE video_call_rooms ADD COLUMN scheduled_for INTEGER"],
    ["duration_min", "ALTER TABLE video_call_rooms ADD COLUMN duration_min INTEGER"],
    ["description", "ALTER TABLE video_call_rooms ADD COLUMN description TEXT NOT NULL DEFAULT ''"],
    ["invited_emails_json", "ALTER TABLE video_call_rooms ADD COLUMN invited_emails_json TEXT NOT NULL DEFAULT '[]'"],
    ["calendar_event_id", "ALTER TABLE video_call_rooms ADD COLUMN calendar_event_id INTEGER"],
    ["reminder_sent_at", "ALTER TABLE video_call_rooms ADD COLUMN reminder_sent_at INTEGER"],
  ];
  for (const [col, sql] of migrations) {
    if (!cols.has(col)) controlSqlite.exec(sql);
  }
  controlSqlite.exec(
    "CREATE INDEX IF NOT EXISTS idx_video_call_rooms_scheduled ON video_call_rooms(status, scheduled_for)",
  );
  ensured = true;
}

interface RawCallRow {
  code: string;
  tenant_id: number;
  business_name: string;
  title: string;
  host_name: string;
  host_email: string;
  status: string;
  record_enabled: number;
  guest_allowed: number;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  duration_sec: number | null;
  participants_json: string | null;
  transcript: string | null;
  summary: string | null;
  action_items_json: string | null;
  recording_file: string | null;
  linked_client_id: number | null;
  linked_lead_id: number | null;
  scheduled_for: number | null;
  duration_min: number | null;
  description: string | null;
  invited_emails_json: string | null;
  calendar_event_id: number | null;
  reminder_sent_at: number | null;
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
  } catch {
    return [];
  }
}

function cleanEmailList(emails: string[] | undefined): string[] {
  return cleanCallEmails(emails, 20);
}

function toRecord(r: RawCallRow): VideoCallRecord {
  const status: VideoCallStatus =
    r.status === "scheduled" || r.status === "live" || r.status === "ended" ? r.status : "lobby";
  return {
    code: r.code,
    tenantId: r.tenant_id,
    businessName: r.business_name,
    title: r.title,
    description: r.description ?? "",
    hostName: r.host_name,
    hostEmail: r.host_email,
    status,
    recordEnabled: Boolean(r.record_enabled),
    guestAllowed: Boolean(r.guest_allowed),
    createdAt: r.created_at,
    scheduledFor: r.scheduled_for ?? null,
    durationMin: r.duration_min ?? null,
    invitedEmails: parseJsonStringArray(r.invited_emails_json),
    calendarEventId: r.calendar_event_id ?? null,
    reminderSentAt: r.reminder_sent_at ?? null,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    durationSec: r.duration_sec,
    participants: parseJsonStringArray(r.participants_json),
    transcript: r.transcript,
    summary: r.summary,
    actionItems: parseJsonStringArray(r.action_items_json),
    hasAudio: Boolean(r.recording_file),
    linkedClientId: r.linked_client_id,
    linkedLeadId: r.linked_lead_id,
  };
}

function generateUniqueCode(): string {
  ensureCallTables();
  for (let i = 0; i < 8; i++) {
    const code = formatRoomCodeFromBytes(crypto.randomBytes(12));
    const exists = controlSqlite
      .prepare("SELECT 1 FROM video_call_rooms WHERE code = ?")
      .get(code);
    if (!exists) return code;
  }
  return formatRoomCodeFromBytes(crypto.randomBytes(16));
}

export function createCallRoom(input: {
  tenantId: number;
  businessName: string;
  title?: string;
  description?: string;
  hostName: string;
  hostEmail: string;
  recordEnabled?: boolean;
  guestAllowed?: boolean;
  scheduledFor?: number | null;
  durationMin?: number | null;
  invitedEmails?: string[];
  calendarEventId?: number | null;
  linkedClientId?: number | null;
  linkedLeadId?: number | null;
}): VideoCallRecord {
  ensureCallTables();
  const code = generateUniqueCode();
  const now = Date.now();
  const title = (input.title || "Quick Call").trim().slice(0, 100) || "Quick Call";
  const description = (input.description || "").trim().slice(0, 2000);
  const participants = [input.hostName.trim() || input.hostEmail];
  const scheduledFor =
    typeof input.scheduledFor === "number" && Number.isFinite(input.scheduledFor) && input.scheduledFor > 0
      ? Math.round(input.scheduledFor)
      : null;
  const durationMin = scheduledFor
    ? Math.min(240, Math.max(15, Math.round(input.durationMin ?? 30)))
    : null;
  const invitedEmails = cleanEmailList(input.invitedEmails);
  const status: VideoCallStatus = scheduledFor ? "scheduled" : "lobby";

  controlSqlite
    .prepare(
      `INSERT INTO video_call_rooms (
        code, tenant_id, business_name, title, description, host_name, host_email,
        status, record_enabled, guest_allowed, created_at,
        scheduled_for, duration_min, invited_emails_json, calendar_event_id,
        participants_json, linked_client_id, linked_lead_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      code,
      input.tenantId,
      input.businessName.trim() || "Adonis",
      title,
      description,
      input.hostName.trim() || input.hostEmail,
      input.hostEmail.trim(),
      status,
      input.recordEnabled === false ? 0 : 1,
      input.guestAllowed === false ? 0 : 1,
      now,
      scheduledFor,
      durationMin,
      JSON.stringify(invitedEmails),
      input.calendarEventId ?? null,
      JSON.stringify(participants),
      input.linkedClientId ?? null,
      input.linkedLeadId ?? null,
    );

  return getCallForTenant(input.tenantId, code)!;
}

export function listCallsForTenant(tenantId: number, limit = 100): VideoCallRecord[] {
  ensureCallTables();
  const rows = controlSqlite
    .prepare(
      `SELECT * FROM video_call_rooms
       WHERE tenant_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(tenantId, limit) as RawCallRow[];
  return rows.map(toRecord);
}

export function getCallForTenant(tenantId: number, code: string): VideoCallRecord | null {
  if (!isValidRoomCode(code)) return null;
  ensureCallTables();
  const row = controlSqlite
    .prepare("SELECT * FROM video_call_rooms WHERE code = ? AND tenant_id = ?")
    .get(code.toLowerCase(), tenantId) as RawCallRow | undefined;
  return row ? toRecord(row) : null;
}

export function getPublicCallInfo(code: string): PublicCallInfo | null {
  if (!isValidRoomCode(code)) return null;
  ensureCallTables();
  const row = controlSqlite
    .prepare("SELECT * FROM video_call_rooms WHERE code = ?")
    .get(code.toLowerCase()) as RawCallRow | undefined;
  if (!row) return null;
  const rec = toRecord(row);
  return {
    code: rec.code,
    title: rec.title,
    description: rec.description,
    businessName: rec.businessName,
    hostName: rec.hostName,
    status: rec.status,
    recordEnabled: rec.recordEnabled,
    guestAllowed: rec.guestAllowed,
    scheduledFor: rec.scheduledFor,
    durationMin: rec.durationMin,
  };
}

export function updateCallForTenant(
  tenantId: number,
  code: string,
  patch: {
    title?: string;
    description?: string;
    status?: VideoCallStatus;
    recordEnabled?: boolean;
    scheduledFor?: number | null;
    durationMin?: number | null;
    invitedEmails?: string[];
    addInvitedEmails?: string[];
    calendarEventId?: number | null;
    reminderSentAt?: number | null;
    startedAt?: number;
    endedAt?: number;
    durationSec?: number;
    addParticipant?: string;
    participants?: string[];
  },
): VideoCallRecord | null {
  const existing = getCallForTenant(tenantId, code);
  if (!existing) return null;

  const nextTitle = patch.title !== undefined ? (patch.title.trim().slice(0, 100) || existing.title) : existing.title;
  const nextDescription =
    patch.description !== undefined ? patch.description.trim().slice(0, 2000) : existing.description;
  const nextStatus = patch.status ?? existing.status;
  const nextRecord = patch.recordEnabled !== undefined ? (patch.recordEnabled ? 1 : 0) : (existing.recordEnabled ? 1 : 0);
  const nextScheduledFor =
    patch.scheduledFor !== undefined
      ? patch.scheduledFor && Number.isFinite(patch.scheduledFor)
        ? Math.round(patch.scheduledFor)
        : null
      : existing.scheduledFor;
  const nextDurationMin =
    patch.durationMin !== undefined
      ? patch.durationMin
        ? Math.min(240, Math.max(15, Math.round(patch.durationMin)))
        : null
      : existing.durationMin;
  // Reset reminder timestamp if the call is rescheduled to a different time
  const rescheduled =
    patch.scheduledFor !== undefined && nextScheduledFor !== existing.scheduledFor;
  const nextReminderSentAt =
    patch.reminderSentAt !== undefined
      ? patch.reminderSentAt
      : rescheduled
        ? null
        : existing.reminderSentAt;
  const nextCalendarEventId =
    patch.calendarEventId !== undefined ? patch.calendarEventId : existing.calendarEventId;
  const nextStarted = patch.startedAt ?? existing.startedAt;
  const nextEnded = patch.endedAt ?? existing.endedAt;
  const nextDuration =
    patch.durationSec !== undefined
      ? Math.max(0, Math.round(patch.durationSec))
      : existing.durationSec;

  const invitedSet = new Set(
    patch.invitedEmails !== undefined ? cleanEmailList(patch.invitedEmails) : existing.invitedEmails,
  );
  for (const em of cleanEmailList(patch.addInvitedEmails)) invitedSet.add(em);

  const partSet = new Set(patch.participants ?? existing.participants);
  if (patch.addParticipant && patch.addParticipant.trim()) {
    partSet.add(patch.addParticipant.trim().slice(0, 80));
  }

  controlSqlite
    .prepare(
      `UPDATE video_call_rooms
       SET title = ?, description = ?, status = ?, record_enabled = ?,
           scheduled_for = ?, duration_min = ?, invited_emails_json = ?,
           calendar_event_id = ?, reminder_sent_at = ?,
           started_at = ?, ended_at = ?, duration_sec = ?, participants_json = ?
       WHERE code = ? AND tenant_id = ?`,
    )
    .run(
      nextTitle,
      nextDescription,
      nextStatus,
      nextRecord,
      nextScheduledFor,
      nextDurationMin,
      JSON.stringify(Array.from(invitedSet)),
      nextCalendarEventId,
      nextReminderSentAt,
      nextStarted,
      nextEnded,
      nextDuration,
      JSON.stringify(Array.from(partSet)),
      existing.code,
      tenantId,
    );

  return getCallForTenant(tenantId, existing.code);
}

/** Find scheduled calls starting within the next ~16 minutes whose reminder hasn't fired yet. */
export function listDueCallReminders(nowMs = Date.now()): VideoCallRecord[] {
  ensureCallTables();
  const windowEnd = nowMs + 16 * 60_000;
  const windowStart = nowMs - 2 * 60_000;
  const rows = controlSqlite
    .prepare(
      `SELECT * FROM video_call_rooms
       WHERE status = 'scheduled'
         AND scheduled_for IS NOT NULL
         AND reminder_sent_at IS NULL
         AND scheduled_for >= ?
         AND scheduled_for <= ?
       ORDER BY scheduled_for ASC
       LIMIT 25`,
    )
    .all(windowStart, windowEnd) as RawCallRow[];
  return rows.map(toRecord);
}

export function markCallReminderSent(tenantId: number, code: string, sentAt = Date.now()): void {
  ensureCallTables();
  controlSqlite
    .prepare("UPDATE video_call_rooms SET reminder_sent_at = ? WHERE code = ? AND tenant_id = ?")
    .run(sentAt, code.toLowerCase(), tenantId);
}

export function recordGuestParticipant(code: string, guestName: string): void {
  if (!isValidRoomCode(code)) return;
  const clean = guestName.trim().slice(0, 80);
  if (!clean) return;
  ensureCallTables();
  const row = controlSqlite
    .prepare("SELECT participants_json FROM video_call_rooms WHERE code = ?")
    .get(code.toLowerCase()) as { participants_json: string | null } | undefined;
  if (!row) return;
  const parts = new Set(parseJsonStringArray(row.participants_json));
  parts.add(clean);
  controlSqlite
    .prepare("UPDATE video_call_rooms SET participants_json = ? WHERE code = ?")
    .run(JSON.stringify(Array.from(parts)), code.toLowerCase());
}

export function deleteCallForTenant(tenantId: number, code: string): boolean {
  if (!isValidRoomCode(code)) return false;
  ensureCallTables();
  const row = controlSqlite
    .prepare("SELECT recording_file FROM video_call_rooms WHERE code = ? AND tenant_id = ?")
    .get(code.toLowerCase(), tenantId) as { recording_file: string | null } | undefined;
  if (!row) return false;
  if (row.recording_file) {
    const customDelete = currentCallAdapters().deleteAudio;
    if (customDelete) {
      try {
        customDelete(tenantId, row.recording_file);
      } catch {
        // best effort cleanup
      }
    } else {
      try {
        const full = resolveAudioPath(tenantId, row.recording_file);
        if (full && fs.existsSync(full)) fs.unlinkSync(full);
      } catch {
        // best effort cleanup
      }
    }
  }
  const info = controlSqlite
    .prepare("DELETE FROM video_call_rooms WHERE code = ? AND tenant_id = ?")
    .run(code.toLowerCase(), tenantId);
  return info.changes > 0;
}

export function listTenantTeammates(tenantId: number, excludeUserId?: number): CallTeammateOption[] {
  const rows = controlSqlite
    .prepare(
      `SELECT u.id, u.name, u.email, m.role
       FROM memberships m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND m.is_active = 1 AND u.is_active = 1
       ORDER BY COALESCE(u.name, u.email) ASC`,
    )
    .all(tenantId) as Array<{ id: number; name: string | null; email: string; role: string }>;

  return rows
    .filter((r) => (excludeUserId ? r.id !== excludeUserId : true))
    .map((r) => ({
      id: r.id,
      name: (r.name || r.email.split("@")[0] || "Teammate").trim(),
      email: r.email,
      role: r.role,
    }));
}

function resolveAudioPath(tenantId: number, fileName: string): string | null {
  const safeBase = path.basename(fileName);
  if (!safeBase || safeBase !== fileName) return null;
  const dir = path.join(CALLS_AUDIO_DIR, String(tenantId));
  return path.join(dir, safeBase);
}

export function getCallAudioFilePath(tenantId: number, code: string): string | null {
  if (!isValidRoomCode(code)) return null;
  ensureCallTables();
  const row = controlSqlite
    .prepare("SELECT recording_file FROM video_call_rooms WHERE code = ? AND tenant_id = ?")
    .get(code.toLowerCase(), tenantId) as { recording_file: string | null } | undefined;
  if (!row?.recording_file) return null;
  const full = resolveAudioPath(tenantId, row.recording_file);
  if (!full || !fs.existsSync(full)) return null;
  return full;
}

export async function saveAndTranscribeCallRecording(input: {
  tenantId: number;
  code: string;
  audioBytes: Buffer;
  mimeType: string;
  durationSec?: number;
  participants?: string[];
}): Promise<{ ok: true; call: VideoCallRecord } | { ok: false; error: string }> {
  const existing = getCallForTenant(input.tenantId, input.code);
  if (!existing) return { ok: false, error: "Call not found." };

  const adapters = currentCallAdapters();
  const ext = input.mimeType.includes("mp4") ? "m4a" : input.mimeType.includes("ogg") ? "ogg" : "webm";
  const fileName = `${existing.code}.${ext}`;
  if (adapters.writeAudio) {
    adapters.writeAudio(input.tenantId, fileName, input.audioBytes);
  } else {
    const dir = path.join(CALLS_AUDIO_DIR, String(input.tenantId));
    fs.mkdirSync(dir, { recursive: true });
    const fullPath = path.join(dir, fileName);
    fs.writeFileSync(fullPath, input.audioBytes);
  }

  let transcript: string | null = existing.transcript;
  let summary: string | null = existing.summary;
  let actionItems: string[] = existing.actionItems;

  const canTranscribe = Boolean(adapters.transcribe) || transcribeConfigured();
  if (canTranscribe && input.audioBytes.byteLength >= 1024) {
    const tr = adapters.transcribe
      ? await adapters.transcribe(input.audioBytes, input.mimeType || "audio/webm", fileName)
      : await transcribeAudio(input.audioBytes, input.mimeType || "audio/webm", fileName);
    if (tr.ok && tr.text.trim()) {
      transcript = tr.text.trim();
      try {
        const nextSummary = adapters.summarize
          ? await adapters.summarize({
              tenantId: input.tenantId,
              title: existing.title,
              participants: input.participants ?? existing.participants,
              transcript,
            })
          : await (async () => {
              const ai = await meteredText(
                { tenantId: input.tenantId, agentKey: "calls" },
                () => ({
                  model: BUDGET_OPEN_MODEL,
                  fallbackModel: MODELS.haiku,
                  maxTokens: 500,
                  system:
                    "You summarize business video calls concisely in plain UK/Irish English. Return strict JSON: {\"summary\": string (2-4 crisp sentences), \"actionItems\": string[] (up to 6 concrete follow-up bullets, empty array if none)}. No markdown prose outside JSON.",
                  prompt: `Call title: ${existing.title}\nParticipants: ${(input.participants ?? existing.participants).join(", ")}\n\nTranscript:\n${transcript!.slice(0, 18000)}`,
                }),
              );
              return parseSummaryJson(ai.text);
            })();
        if (nextSummary?.summary) {
          summary = nextSummary.summary;
          actionItems = nextSummary.actionItems;
        }
      } catch (err) {
        console.warn("[calls] summary generation skipped:", err);
      }
    }
  }

  const now = adapters.now ? adapters.now() : Date.now();
  const nextParticipants = Array.from(new Set([...(existing.participants ?? []), ...(input.participants ?? [])]));
  const nextDuration =
    input.durationSec && input.durationSec > 0
      ? Math.round(input.durationSec)
      : existing.startedAt
        ? Math.max(1, Math.round((now - existing.startedAt) / 1000))
        : existing.durationSec;

  controlSqlite
    .prepare(
      `UPDATE video_call_rooms
       SET status = 'ended',
           ended_at = COALESCE(ended_at, ?),
           duration_sec = ?,
           participants_json = ?,
           recording_file = ?,
           transcript = ?,
           summary = ?,
           action_items_json = ?
       WHERE code = ? AND tenant_id = ?`,
    )
    .run(
      now,
      nextDuration,
      JSON.stringify(nextParticipants),
      fileName,
      transcript,
      summary,
      JSON.stringify(actionItems),
      existing.code,
      input.tenantId,
    );

  return { ok: true, call: getCallForTenant(input.tenantId, existing.code)! };
}
