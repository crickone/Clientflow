import "server-only";

import { and, desc, eq, gte, inArray, isNotNull, lte, ne, or, sql } from "drizzle-orm";

import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import {
  adonisActions,
  clientMessages,
  leadMessages,
  settings,
  type AdonisAction,
} from "@/lib/db/schema";
import { conversationRecords } from "@/lib/messaging/conversationOwner";
import { conversationThread } from "@/lib/conversation";
import { dmLabel, dmSendRefusal, humanAgentApproved, replyWindow } from "@/lib/social/dm";
import { localDateAndTime } from "./morningBriefModel";
import {
  isProactiveDomain,
  parseGuardrailReasons,
  parsePayloadJson,
  type ProactiveActionPayload,
  type ProactiveActionRecord,
  type ProactiveActionStatus,
  type ProactiveDomain,
  type ProactiveTargetType,
} from "./proactiveModel";
import type { AutonomyTier } from "./autonomyPolicy";

const DISMISSED_TRUST_KEY = "adonis_trust_prompts_dismissed";
const LAST_SCAN_KEY = "adonis_proactive_last_scan_ms";
const LAST_ATTR_KEY = "adonis_proactive_last_attr_ms";
const LAST_AD_SCAN_DATE_KEY = "adonis_proactive_last_ad_scan_date";

export interface CreateProactiveActionInput {
  domain: ProactiveDomain;
  dedupeKey: string;
  status: ProactiveActionStatus;
  priority?: number;
  confidence?: number;
  targetType: ProactiveTargetType;
  targetId: string;
  targetLabel: string;
  title: string;
  rationale: string;
  previewText: string;
  payload: ProactiveActionPayload;
  expectedValueCents?: number;
  minutesSaved?: number;
  autonomyTier: AutonomyTier;
  guardrailReasons?: string[];
  createdAt?: number;
  expiresAt?: number | null;
}

export function rowToProactiveRecord(row: AdonisAction): ProactiveActionRecord | null {
  if (!isProactiveDomain(row.domain)) return null;
  const payload = parsePayloadJson(row.payloadJson);
  if (!payload) return null;
  return {
    id: row.id,
    domain: row.domain,
    dedupeKey: row.dedupeKey,
    status: row.status as ProactiveActionStatus,
    priority: row.priority,
    confidence: row.confidence,
    targetType: row.targetType as ProactiveTargetType,
    targetId: row.targetId,
    targetLabel: row.targetLabel,
    title: row.title,
    rationale: row.rationale,
    previewText: row.previewText,
    editedText: row.editedText ?? null,
    payload,
    expectedValueCents: row.expectedValueCents,
    verifiedValueCents: row.verifiedValueCents ?? null,
    verifiedReason: row.verifiedReason ?? null,
    verifiedAt: row.verifiedAt ?? null,
    minutesSaved: row.minutesSaved,
    autonomyTier: row.autonomyTier as AutonomyTier,
    guardrailReasons: parseGuardrailReasons(row.guardrailReasonsJson),
    outcomeError: row.outcomeError ?? null,
    decidedByUserId: row.decidedByUserId ?? null,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt ?? null,
    executedAt: row.executedAt ?? null,
    expiresAt: row.expiresAt ?? null,
  };
}

export function createProactiveAction(
  tenantId: number,
  input: CreateProactiveActionInput,
): ProactiveActionRecord {
  const db = getTenantDbById(tenantId);
  const now = input.createdAt ?? Date.now();
  const inserted = db
    .insert(adonisActions)
    .values({
      domain: input.domain,
      dedupeKey: input.dedupeKey,
      status: input.status,
      priority: Math.max(0, Math.min(100, Math.round(input.priority ?? 50))),
      confidence: Math.max(0, Math.min(1, input.confidence ?? 0.9)),
      targetType: input.targetType,
      targetId: input.targetId,
      targetLabel: input.targetLabel.slice(0, 140),
      title: input.title.slice(0, 180),
      rationale: input.rationale.slice(0, 400),
      previewText: input.previewText.slice(0, 2000),
      editedText: null,
      payloadJson: JSON.stringify(input.payload),
      expectedValueCents: Math.max(0, Math.round(input.expectedValueCents ?? 0)),
      verifiedValueCents: null,
      verifiedReason: null,
      verifiedAt: null,
      minutesSaved: Math.max(1, Math.round(input.minutesSaved ?? 4)),
      autonomyTier: input.autonomyTier,
      guardrailReasonsJson: JSON.stringify(input.guardrailReasons ?? []),
      outcomeError: null,
      decidedByUserId: null,
      createdAt: now,
      decidedAt: null,
      executedAt: null,
      expiresAt: input.expiresAt ?? null,
    })
    .returning()
    .get();

  const rec = rowToProactiveRecord(inserted);
  if (!rec) throw new Error("Failed to serialize created proactive action.");
  return rec;
}

export function getProactiveActionById(
  tenantId: number,
  actionId: number,
): ProactiveActionRecord | null {
  const row = getTenantDbById(tenantId)
    .select()
    .from(adonisActions)
    .where(eq(adonisActions.id, actionId))
    .get();
  return row ? rowToProactiveRecord(row) : null;
}

/**
 * Returns true if an active (`pending`, `held`, `shadow`) action with the same
 * `(domain, dedupeKey)` exists, OR if one was created within `windowMs`.
 */
export function hasActiveOrRecentDedupe(
  tenantId: number,
  domain: ProactiveDomain,
  dedupeKey: string,
  windowMs = 7 * 86_400_000,
  nowMs = Date.now(),
): boolean {
  const cutoff = nowMs - windowMs;
  const row = getTenantDbById(tenantId)
    .select({ id: adonisActions.id })
    .from(adonisActions)
    .where(
      and(
        eq(adonisActions.domain, domain),
        eq(adonisActions.dedupeKey, dedupeKey),
        or(
          inArray(adonisActions.status, ["pending", "held", "shadow"]),
          gte(adonisActions.createdAt, cutoff),
        ),
      ),
    )
    .limit(1)
    .get();
  return Boolean(row);
}

/**
 * Enforces the 7-day per-client / per-lead proactive outreach cooldown:
 * returns true if this person already has a pending, held, or executed
 * proactive outreach item within the last `days` days.
 */
export function wasContactedProactivelyWithinDays(
  tenantId: number,
  targetType: "client" | "lead",
  targetId: string,
  days = 7,
  nowMs = Date.now(),
): boolean {
  const cutoff = nowMs - days * 86_400_000;
  const row = getTenantDbById(tenantId)
    .select({ id: adonisActions.id })
    .from(adonisActions)
    .where(
      and(
        eq(adonisActions.targetType, targetType),
        eq(adonisActions.targetId, targetId),
        inArray(adonisActions.domain, ["slot_fill_outreach", "churn_recovery", "lead_rescue"]),
        inArray(adonisActions.status, ["pending", "held", "approved", "edited_approved", "auto_executed"]),
        sql`COALESCE(${adonisActions.executedAt}, ${adonisActions.createdAt}) >= ${cutoff}`,
      ),
    )
    .limit(1)
    .get();
  return Boolean(row);
}

/** Count proactive customer outreach messages sent today (Dublin local day). */
export function countProactiveOutreachToday(
  tenantId: number,
  nowMs = Date.now(),
  timeZone = "Europe/Dublin",
): number {
  const { dateIso } = localDateAndTime(nowMs, timeZone);
  const startOfDayMs = Date.parse(`${dateIso}T00:00:00Z`) - 3_600_000;
  const rows = getTenantDbById(tenantId)
    .select({ executedAt: adonisActions.executedAt })
    .from(adonisActions)
    .where(
      and(
        inArray(adonisActions.domain, ["slot_fill_outreach", "churn_recovery", "lead_rescue"]),
        inArray(adonisActions.status, ["approved", "edited_approved", "auto_executed"]),
        gte(adonisActions.executedAt, startOfDayMs),
      ),
    )
    .all();

  let n = 0;
  for (const r of rows) {
    if (r.executedAt != null && localDateAndTime(r.executedAt, timeZone).dateIso === dateIso) {
      n++;
    }
  }
  return n;
}

const INBOX_REPLY_STALE_WINDOW_MS = 14 * 86_400_000;
const OUTREACH_DOMAINS: ProactiveDomain[] = [
  "inbox_replies",
  "lead_rescue",
  "churn_recovery",
  "slot_fill_outreach",
];

function timestampMsOf(d: Date | number | null | undefined): number {
  if (d instanceof Date) return d.getTime();
  return typeof d === "number" && Number.isFinite(d) ? d : 0;
}

/**
 * Single write helper for resolving an inbound message's `autoReplyStatus`
 * once a reply has been sent or detected. Keeps `proactiveStore` and
 * `proactiveExecutor` on one consistent rule.
 */
export function resolveMessageDraftStatus(
  tenantId: number,
  ownerType: "lead" | "client",
  messageId: number,
  status: "approved" | "auto_sent",
  opts: { onlyPending?: boolean } = {},
): void {
  const db = getTenantDbById(tenantId);
  if (ownerType === "lead") {
    const cond = opts.onlyPending
      ? and(eq(leadMessages.id, messageId), inArray(leadMessages.autoReplyStatus, ["drafted", "held"]))
      : eq(leadMessages.id, messageId);
    db.update(leadMessages).set({ autoReplyStatus: status }).where(cond).run();
  } else {
    const cond = opts.onlyPending
      ? and(eq(clientMessages.id, messageId), inArray(clientMessages.autoReplyStatus, ["drafted", "held"]))
      : eq(clientMessages.id, messageId);
    db.update(clientMessages).set({ autoReplyStatus: status }).where(cond).run();
  }
}

/**
 * Returns true if any REAL non-failed outbound reply exists in this person's
 * unified Conversation (excluding unsent AI drafts, staff notes, manual/system
 * rows, and spanning linked lead+client records) strictly after `afterMs`.
 */
function hasOutboundReplyAfter(
  tenantId: number,
  ownerType: "lead" | "client",
  ownerId: number,
  afterMs: number,
): boolean {
  return runWithTenant(tenantId, () => {
    const thread = conversationThread({ type: ownerType, id: ownerId });
    for (const msg of thread) {
      if (!msg.real) continue;
      if (msg.direction !== "outbound") continue;
      if (msg.status === "failed") continue;
      const msgMs = timestampMsOf(msg.sentAt) || timestampMsOf(msg.createdAt);
      if (msgMs > afterMs) return true;
    }
    return false;
  });
}

export type StaleCheckReason = "already_replied" | "window_expired" | null;

/**
 * Checks whether an open proactive messaging action has already been superseded
 * by a real human reply in the person's Conversation or whether its delivery
 * window (including Meta's 24h / human-agent DM window) has closed.
 */
export function checkProactiveActionStale(
  tenantId: number,
  action: ProactiveActionRecord,
  nowMs = Date.now(),
): StaleCheckReason {
  const db = getTenantDbById(tenantId);
  const p = action.payload;

  if (p.kind === "inbox_reply") {
    const trigger =
      p.ownerType === "lead"
        ? db
            .select({
              id: leadMessages.id,
              autoReplyStatus: leadMessages.autoReplyStatus,
              sentAt: leadMessages.sentAt,
              createdAt: leadMessages.createdAt,
            })
            .from(leadMessages)
            .where(eq(leadMessages.id, p.messageId))
            .get()
        : db
            .select({
              id: clientMessages.id,
              autoReplyStatus: clientMessages.autoReplyStatus,
              sentAt: clientMessages.sentAt,
              createdAt: clientMessages.createdAt,
            })
            .from(clientMessages)
            .where(eq(clientMessages.id, p.messageId))
            .get();

    if (!trigger) return "already_replied";
    if (
      trigger.autoReplyStatus === "approved" ||
      trigger.autoReplyStatus === "auto_sent"
    ) {
      return "already_replied";
    }

    const triggerMs = timestampMsOf(trigger.sentAt) || timestampMsOf(trigger.createdAt) || action.createdAt;
    if (hasOutboundReplyAfter(tenantId, p.ownerType, p.ownerId, triggerMs)) {
      return "already_replied";
    }

    if (p.channel === "messenger" || p.channel === "instagram") {
      const win = replyWindow(triggerMs || null, nowMs);
      const refusal = dmSendRefusal(win, {
        label: dmLabel(p.channel),
        aiGenerated: false,
        humanAgentApproved: humanAgentApproved(),
      });
      if (refusal !== null) return "window_expired";
    } else if (triggerMs > 0 && nowMs - triggerMs > INBOX_REPLY_STALE_WINDOW_MS) {
      return "window_expired";
    }
    return null;
  }

  if (p.kind === "lead_message") {
    if (hasOutboundReplyAfter(tenantId, "lead", p.leadId, action.createdAt)) {
      return "already_replied";
    }
    return null;
  }

  if (p.kind === "client_message") {
    if (hasOutboundReplyAfter(tenantId, "client", p.clientId, action.createdAt)) {
      return "already_replied";
    }
    return null;
  }

  return null;
}

/**
 * Immediately expire open messaging actions for a person (and all linked
 * lead/client records) once staff send a reply in the inbox.
 */
export function expirePendingActionsForOwner(
  tenantId: number,
  ownerType: "lead" | "client",
  ownerId: number,
): number {
  return runWithTenant(tenantId, () => {
    const db = getTenantDbById(tenantId);
    const records = conversationRecords({ type: ownerType, id: ownerId });
    let cleared = 0;
    for (const rec of records) {
      const res = db
        .update(adonisActions)
        .set({ status: "expired" })
        .where(
          and(
            eq(adonisActions.targetType, rec.type),
            eq(adonisActions.targetId, String(rec.id)),
            inArray(adonisActions.domain, OUTREACH_DOMAINS),
            inArray(adonisActions.status, ["pending", "held", "failed"]),
          ),
        )
        .run();
      cleared += res.changes;
    }
    return cleared;
  });
}

/**
 * Auto-expire pending proposals whose slot/window has passed OR whose
 * conversation has already been replied to (in app, WhatsApp phone, or Meta).
 * Also clears stale `drafted`/`held` flags on already-replied trigger messages.
 */
export function expireStaleProactiveActions(tenantId: number, nowMs = Date.now()): number {
  const db = getTenantDbById(tenantId);
  let total = db
    .update(adonisActions)
    .set({ status: "expired" })
    .where(
      and(
        inArray(adonisActions.status, ["pending", "held", "failed"]),
        or(
          eq(adonisActions.domain, "slot_fill_outreach"),
          and(isNotNull(adonisActions.expiresAt), lte(adonisActions.expiresAt, nowMs)),
        ),
      ),
    )
    .run().changes;

  const openRows = db
    .select()
    .from(adonisActions)
    .where(
      and(
        inArray(adonisActions.status, ["pending", "held", "failed"]),
        inArray(adonisActions.domain, OUTREACH_DOMAINS),
      ),
    )
    .all();

  const expireIds: number[] = [];
  const clearLeadMsgIds: number[] = [];
  const clearClientMsgIds: number[] = [];

  for (const row of openRows) {
    const rec = rowToProactiveRecord(row);
    if (!rec) continue;
    const reason = checkProactiveActionStale(tenantId, rec, nowMs);
    if (!reason) continue;
    expireIds.push(rec.id);
    if (reason === "already_replied" && rec.payload.kind === "inbox_reply") {
      if (rec.payload.ownerType === "lead") clearLeadMsgIds.push(rec.payload.messageId);
      else clearClientMsgIds.push(rec.payload.messageId);
    }
  }

  if (expireIds.length > 0) {
    total += db
      .update(adonisActions)
      .set({ status: "expired" })
      .where(inArray(adonisActions.id, expireIds))
      .run().changes;
  }
  for (const id of clearLeadMsgIds) {
    resolveMessageDraftStatus(tenantId, "lead", id, "approved", { onlyPending: true });
  }
  for (const id of clearClientMsgIds) {
    resolveMessageDraftStatus(tenantId, "client", id, "approved", { onlyPending: true });
  }

  return total;
}

export type ProactiveListTab = "needs_review" | "shadow" | "executed";

export function listProactiveActions(
  tenantId: number,
  opts: { tab?: ProactiveListTab; domain?: string; limit?: number } = {},
): ProactiveActionRecord[] {
  const tab = opts.tab ?? "needs_review";
  const limit = Math.max(1, Math.min(200, opts.limit ?? 60));

  const statuses: ProactiveActionStatus[] =
    tab === "needs_review"
      ? ["pending", "held", "failed"]
      : tab === "shadow"
        ? ["shadow"]
        : ["approved", "edited_approved", "auto_executed", "dismissed"];

  const where = [inArray(adonisActions.status, statuses)];
  if (opts.domain && opts.domain !== "all" && isProactiveDomain(opts.domain)) {
    where.push(eq(adonisActions.domain, opts.domain));
  }

  const rows = getTenantDbById(tenantId)
    .select()
    .from(adonisActions)
    .where(and(...where))
    .orderBy(
      ...(tab === "needs_review"
        ? [desc(adonisActions.priority), desc(adonisActions.createdAt)]
        : [desc(adonisActions.executedAt), desc(adonisActions.createdAt)]),
    )
    .limit(limit)
    .all();

  const out: ProactiveActionRecord[] = [];
  for (const r of rows) {
    const rec = rowToProactiveRecord(r);
    if (rec) out.push(rec);
  }
  return out;
}

/** Fast indexed COUNT(*) for the sidebar Adonis rail badge (never scans 30d history). */
export function countProactiveNeedsReview(tenantId: number): number {
  const row = getTenantDbById(tenantId)
    .select({ n: sql<number>`count(*)` })
    .from(adonisActions)
    .where(inArray(adonisActions.status, ["pending", "held", "failed"]))
    .get();
  return Number(row?.n ?? 0);
}

export function countProactiveBuckets(tenantId: number, nowMs = Date.now()): {
  needsReview: number;
  held: number;
  shadow: number;
  executed: number;
} {
  const cutoff30 = nowMs - 30 * 86_400_000;
  const rows = getTenantDbById(tenantId)
    .select({ status: adonisActions.status, createdAt: adonisActions.createdAt })
    .from(adonisActions)
    .where(
      or(
        inArray(adonisActions.status, ["pending", "held", "failed"]),
        gte(adonisActions.createdAt, cutoff30),
      ),
    )
    .all();

  let needsReview = 0;
  let held = 0;
  let shadow = 0;
  let executed = 0;
  for (const r of rows) {
    if (r.status === "pending" || r.status === "failed") needsReview++;
    else if (r.status === "held") {
      needsReview++;
      held++;
    } else if (r.status === "shadow") shadow++;
    else if (
      r.status === "approved" ||
      r.status === "edited_approved" ||
      r.status === "auto_executed"
    ) {
      executed++;
    }
  }
  return { needsReview, held, shadow, executed };
}

/** Load the last 60 days of rows + open queue items for Earned Trust and 30-day KPIs. */
export function listActionsForTrustAndKpis(tenantId: number, nowMs = Date.now()): AdonisAction[] {
  const cutoff60 = nowMs - 60 * 86_400_000;
  return getTenantDbById(tenantId)
    .select()
    .from(adonisActions)
    .where(
      or(
        inArray(adonisActions.status, ["pending", "held"]),
        gte(adonisActions.createdAt, cutoff60),
      ),
    )
    .all();
}

function readTenantSettingJson<T>(tenantId: number, key: string, fallback: T): T {
  const row = getTenantDbById(tenantId)
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

function writeTenantSettingJson(tenantId: number, key: string, value: unknown): void {
  getTenantDbById(tenantId)
    .insert(settings)
    .values({ key, value: JSON.stringify(value) })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: JSON.stringify(value) },
    })
    .run();
}

export function getDismissedTrustDomains(tenantId: number): Set<string> {
  const arr = readTenantSettingJson<unknown>(tenantId, DISMISSED_TRUST_KEY, []);
  if (!Array.isArray(arr)) return new Set();
  return new Set(arr.filter((x): x is string => typeof x === "string"));
}

export function dismissTrustDomain(tenantId: number, domain: ProactiveDomain): void {
  const cur = getDismissedTrustDomains(tenantId);
  cur.add(domain);
  writeTenantSettingJson(tenantId, DISMISSED_TRUST_KEY, [...cur]);
}

export function getLastProactiveScanAt(tenantId: number): number | null {
  const v = readTenantSettingJson<unknown>(tenantId, LAST_SCAN_KEY, null);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function setLastProactiveScanAt(tenantId: number, ms: number): void {
  writeTenantSettingJson(tenantId, LAST_SCAN_KEY, ms);
}

export function getLastAttributionAt(tenantId: number): number | null {
  const v = readTenantSettingJson<unknown>(tenantId, LAST_ATTR_KEY, null);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function setLastAttributionAt(tenantId: number, ms: number): void {
  writeTenantSettingJson(tenantId, LAST_ATTR_KEY, ms);
}

export function getLastAdScanDate(tenantId: number): string | null {
  const v = readTenantSettingJson<unknown>(tenantId, LAST_AD_SCAN_DATE_KEY, null);
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export function setLastAdScanDate(tenantId: number, dateIso: string): void {
  writeTenantSettingJson(tenantId, LAST_AD_SCAN_DATE_KEY, dateIso);
}
