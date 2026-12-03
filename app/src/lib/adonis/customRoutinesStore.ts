import "server-only";

import crypto from "node:crypto";
import { eq } from "drizzle-orm";

import { getTenantDbById } from "@/lib/db/tenant";
import { settings } from "@/lib/db/schema";
import {
  MAX_CUSTOM_ROUTINES,
  parseStoredCustomRoutines,
  validateCustomRoutineInput,
  type CustomRoutine,
  type CustomRoutineInput,
} from "./customRoutinesModel";

const CUSTOM_ROUTINES_KEY = "adonis_custom_routines_v1";

function readAll(tenantId: number): CustomRoutine[] {
  const row = getTenantDbById(tenantId)
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, CUSTOM_ROUTINES_KEY))
    .get();
  if (!row) return [];
  try {
    return parseStoredCustomRoutines(JSON.parse(row.value));
  } catch {
    return [];
  }
}

function writeAll(tenantId: number, routines: CustomRoutine[]): void {
  getTenantDbById(tenantId)
    .insert(settings)
    .values({ key: CUSTOM_ROUTINES_KEY, value: JSON.stringify(routines) })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: JSON.stringify(routines) },
    })
    .run();
}

export function listCustomRoutines(tenantId: number): CustomRoutine[] {
  return readAll(tenantId);
}

export function getCustomRoutineById(tenantId: number, id: string): CustomRoutine | null {
  return readAll(tenantId).find((r) => r.id === id) ?? null;
}

export function createCustomRoutine(
  tenantId: number,
  input: CustomRoutineInput,
  ownerUserId: number | null,
): { ok: true; routine: CustomRoutine } | { ok: false; error: string } {
  const existing = readAll(tenantId);
  if (existing.length >= MAX_CUSTOM_ROUTINES) {
    return { ok: false, error: `You can have up to ${MAX_CUSTOM_ROUTINES} custom routines per studio.` };
  }
  const check = validateCustomRoutineInput(input);
  if (!check.ok) return check;

  const nowIso = new Date().toISOString();
  const routine: CustomRoutine = {
    id: `cr_${crypto.randomBytes(6).toString("hex")}`,
    ...check.value,
    ownerUserId,
    createdAt: nowIso,
    updatedAt: nowIso,
    lastRunLocalKey: null,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunSummary: null,
    lastConversationId: null,
    lastPendingCount: 0,
    lastError: null,
  };
  writeAll(tenantId, [...existing, routine]);
  return { ok: true, routine };
}

export function updateCustomRoutine(
  tenantId: number,
  id: string,
  patch: Partial<CustomRoutineInput>,
): { ok: true; routine: CustomRoutine } | { ok: false; error: string } {
  const all = readAll(tenantId);
  const idx = all.findIndex((r) => r.id === id);
  if (idx === -1) return { ok: false, error: "Custom routine not found." };
  const current = all[idx]!;
  const merged = {
    name: patch.name ?? current.name,
    prompt: patch.prompt ?? current.prompt,
    cadence: patch.cadence ?? current.cadence,
    timeHm: patch.timeHm ?? current.timeHm,
    dayOfWeek: patch.dayOfWeek ?? current.dayOfWeek,
    dayOfMonth: patch.dayOfMonth ?? current.dayOfMonth,
    enabled: patch.enabled ?? current.enabled,
    notifyAdmin: patch.notifyAdmin ?? current.notifyAdmin,
    deliverWhatsApp: patch.deliverWhatsApp ?? current.deliverWhatsApp,
  };
  const check = validateCustomRoutineInput(merged);
  if (!check.ok) return check;

  const updated: CustomRoutine = {
    ...current,
    ...check.value,
    updatedAt: new Date().toISOString(),
  };
  const next = [...all];
  next[idx] = updated;
  writeAll(tenantId, next);
  return { ok: true, routine: updated };
}

export function deleteCustomRoutine(tenantId: number, id: string): boolean {
  const all = readAll(tenantId);
  const next = all.filter((r) => r.id !== id);
  if (next.length === all.length) return false;
  writeAll(tenantId, next);
  return true;
}

/**
 * Stamp `lastRunLocalKey` before running a scheduled slot so two adjacent
 * minute ticks can never start the same routine twice.
 */
export function claimCustomRoutineSlot(tenantId: number, id: string, slotKey: string): boolean {
  const all = readAll(tenantId);
  const idx = all.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  const cur = all[idx]!;
  if (cur.lastRunLocalKey === slotKey) return false;
  const next = [...all];
  next[idx] = { ...cur, lastRunLocalKey: slotKey, lastRunAt: Date.now() };
  writeAll(tenantId, next);
  return true;
}

export function recordCustomRoutineOutcome(
  tenantId: number,
  id: string,
  outcome: {
    status: "ok" | "error";
    summary: string | null;
    conversationId: string | null;
    pendingCount: number;
    error: string | null;
    nowMs?: number;
  },
): CustomRoutine | null {
  const all = readAll(tenantId);
  const idx = all.findIndex((r) => r.id === id);
  if (idx === -1) return null;
  const updated: CustomRoutine = {
    ...all[idx]!,
    lastRunAt: outcome.nowMs ?? Date.now(),
    lastRunStatus: outcome.status,
    lastRunSummary: outcome.summary ? outcome.summary.slice(0, 260) : null,
    lastConversationId: outcome.conversationId ?? all[idx]!.lastConversationId,
    lastPendingCount: Math.max(0, outcome.pendingCount),
    lastError: outcome.error ? outcome.error.slice(0, 240) : null,
  };
  const next = [...all];
  next[idx] = updated;
  writeAll(tenantId, next);
  return updated;
}
