import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { controlSqlite } from "@/lib/db/control";
import { BUDGET_OPEN_MODEL, MODELS } from "@/lib/ai/client";
import { meteredText } from "@/lib/ai/metered";
import { transcribeAudio, transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import {
  formatRoomCodeFromBytes,
  isValidRoomCode,
  parseSummaryJson,
  type CallTeammateOption,
  type PublicCallInfo,
  type VideoCallRecord,
  type VideoCallStatus,
} from "./model";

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
      linked_lead_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_video_call_rooms_tenant_created
      ON video_call_rooms(tenant_id, created_at DESC);
  `);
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

function toRecord(r: RawCallRow): VideoCallRecord {
  const status: VideoCallStatus =
    r.status === "live" || r.status === "ended" ? r.status : "lobby";
  return {
    code: r.code,
    tenantId: r.tenant_id,
    businessName: r.business_name,
    title: r.title,
    hostName: r.host_name,
    hostEmail: r.host_email,
    status,
    recordEnabled: Boolean(r.record_enabled),
    guestAllowed: Boolean(r.guest_allowed),
    createdAt: r.created_at,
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
  hostName: string;
  hostEmail: string;
  recordEnabled?: boolean;
  guestAllowed?: boolean;
  linkedClientId?: number | null;
  linkedLeadId?: number | null;
}): VideoCallRecord {
  ensureCallTables();
  const code = generateUniqueCode();
  const now = Date.now();
  const title = (input.title || "Quick Call").trim().slice(0, 100) || "Quick Call";
  const participants = [input.hostName.trim() || input.hostEmail];

  controlSqlite
    .prepare(
      `INSERT INTO video_call_rooms (
        code, tenant_id, business_name, title, host_name, host_email,
        status, record_enabled, guest_allowed, created_at, participants_json,
        linked_client_id, linked_lead_id
      ) VALUES (?, ?, ?, ?, ?, ?, 'lobby', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      code,
      input.tenantId,
      input.businessName.trim() || "Adonis",
      title,
      input.hostName.trim() || input.hostEmail,
      input.hostEmail.trim(),
      input.recordEnabled === false ? 0 : 1,
      input.guestAllowed === false ? 0 : 1,
      now,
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
    businessName: rec.businessName,
    hostName: rec.hostName,
    status: rec.status,
    recordEnabled: rec.recordEnabled,
    guestAllowed: rec.guestAllowed,
  };
}

export function updateCallForTenant(
  tenantId: number,
  code: string,
  patch: {
    title?: string;
    status?: VideoCallStatus;
    recordEnabled?: boolean;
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
  const nextStatus = patch.status ?? existing.status;
  const nextRecord = patch.recordEnabled !== undefined ? (patch.recordEnabled ? 1 : 0) : (existing.recordEnabled ? 1 : 0);
  const nextStarted = patch.startedAt ?? existing.startedAt;
  const nextEnded = patch.endedAt ?? existing.endedAt;
  const nextDuration =
    patch.durationSec !== undefined
      ? Math.max(0, Math.round(patch.durationSec))
      : existing.durationSec;

  const partSet = new Set(patch.participants ?? existing.participants);
  if (patch.addParticipant && patch.addParticipant.trim()) {
    partSet.add(patch.addParticipant.trim().slice(0, 80));
  }

  controlSqlite
    .prepare(
      `UPDATE video_call_rooms
       SET title = ?, status = ?, record_enabled = ?, started_at = ?, ended_at = ?, duration_sec = ?, participants_json = ?
       WHERE code = ? AND tenant_id = ?`,
    )
    .run(
      nextTitle,
      nextStatus,
      nextRecord,
      nextStarted,
      nextEnded,
      nextDuration,
      JSON.stringify(Array.from(partSet)),
      existing.code,
      tenantId,
    );

  return getCallForTenant(tenantId, existing.code);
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
    try {
      const full = resolveAudioPath(tenantId, row.recording_file);
      if (full && fs.existsSync(full)) fs.unlinkSync(full);
    } catch {
      // best effort cleanup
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

  const dir = path.join(CALLS_AUDIO_DIR, String(input.tenantId));
  fs.mkdirSync(dir, { recursive: true });
  const ext = input.mimeType.includes("mp4") ? "m4a" : input.mimeType.includes("ogg") ? "ogg" : "webm";
  const fileName = `${existing.code}.${ext}`;
  const fullPath = path.join(dir, fileName);
  fs.writeFileSync(fullPath, input.audioBytes);

  let transcript: string | null = existing.transcript;
  let summary: string | null = existing.summary;
  let actionItems: string[] = existing.actionItems;

  if (transcribeConfigured() && input.audioBytes.byteLength >= 1024) {
    const tr = await transcribeAudio(input.audioBytes, input.mimeType || "audio/webm", fileName);
    if (tr.ok && tr.text.trim()) {
      transcript = tr.text.trim();
      try {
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
        const parsed = parseSummaryJson(ai.text);
        if (parsed.summary) {
          summary = parsed.summary;
          actionItems = parsed.actionItems;
        }
      } catch (err) {
        console.warn("[calls] summary generation skipped:", err);
      }
    }
  }

  const now = Date.now();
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
