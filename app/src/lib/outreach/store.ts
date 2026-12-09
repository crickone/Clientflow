import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { dublinDay, rangeBoundsMs } from "@/lib/cashModel";
import { db, schema } from "@/lib/db";
import type {
  OutreachCampaign,
  OutreachMessage,
  OutreachProspect,
  OutreachSuppression,
} from "@/lib/db/schema";
import {
  OUTREACH_HARD_DAILY_CAP,
  OUTREACH_MAX_KEYWORDS,
  addBusinessDaysMs,
  isFreeWebmailDomain,
  normalizeDomain,
  normalizeEmail,
  suppressionKeysForEmail,
} from "./model";
import {
  CONTACTED_OR_TERMINAL_STATUSES,
  PENDING_MESSAGE_STATUSES,
  SELECTABLE_PROSPECT_STATUSES,
  SKIPPABLE_PROSPECT_STATUSES,
  canApproveProspectStatus,
  canDraftProspect,
  isContactedOrTerminalStatus,
  isEmailSequenceBlockedStatus,
  isPendingMessageStatus,
} from "./state";

export type OutreachCampaignStatus = "draft" | "active" | "paused" | "complete";
export type OutreachProspectChannel = "email" | "call";
export type OutreachEnrichStatus = "pending" | "enriched" | "no_email" | "failed";
export type OutreachCallStatus =
  | "to_call"
  | "left_message"
  | "spoke"
  | "interested"
  | "not_interested";
export type OutreachProspectStatus =
  | "discovered"
  | "selected"
  | "skipped"
  | "drafted"
  | "approved"
  | "sending"
  | "sent"
  | "replied"
  | "call_list"
  | "promoted"
  | "unsubscribed"
  | "bounced";
export type OutreachMessageStatus =
  | "draft"
  | "approved"
  | "queued"
  | "sent"
  | "cancelled"
  | "failed";
export type OutreachSuppressionReason =
  | "unsubscribed"
  | "replied_no"
  | "bounced"
  | "manual";

export interface OutreachSocialLinks {
  instagram?: string;
  facebook?: string;
  linkedin?: string;
}

const MAX_KEYWORDS_PER_CAMPAIGN = OUTREACH_MAX_KEYWORDS;

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbExecutor = typeof db | DbTx;

function clampInt(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeKeywords(keywords: readonly string[] | undefined): string[] {
  if (!keywords) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of keywords) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= MAX_KEYWORDS_PER_CAMPAIGN) break;
  }
  return out;
}

function normalizeEmailCandidates(
  candidates: readonly string[] | undefined,
): string[] {
  if (!candidates) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const norm = normalizeEmail(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function buildDublinWeekStartIso(todayIso: string): string {
  const [y, m, d] = todayIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

// ── Campaigns ──────────────────────────────────────────────────────────────

export interface CreateOutreachCampaignInput {
  name: string;
  locationQuery: string;
  lat?: number | null;
  lng?: number | null;
  radiusKm?: number;
  keywords?: readonly string[];
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
  status?: OutreachCampaignStatus;
  pipelineId?: number | null;
}

/** Create a new corporate outreach campaign (defaults to draft status). */
export function createOutreachCampaign(
  input: CreateOutreachCampaignInput,
): OutreachCampaign {
  const now = Date.now();
  return db
    .insert(schema.outreachCampaigns)
    .values({
      name: input.name.trim(),
      locationQuery: input.locationQuery.trim(),
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      radiusKm: clampInt(input.radiusKm, 1, 50, 15),
      keywordsJson: JSON.stringify(normalizeKeywords(input.keywords)),
      offerPitch: input.offerPitch?.trim() ?? "",
      followUpCount: clampInt(input.followUpCount, 0, 2, 2),
      followUpGapDays: clampInt(input.followUpGapDays, 2, 14, 4),
      dailySendCap: clampInt(input.dailySendCap, 1, OUTREACH_HARD_DAILY_CAP, 15),
      status: input.status ?? "draft",
      consecutiveFailures: 0,
      pauseReason: null,
      pipelineId: input.pipelineId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
}

export function getOutreachCampaign(id: number): OutreachCampaign | null {
  return (
    db
      .select()
      .from(schema.outreachCampaigns)
      .where(eq(schema.outreachCampaigns.id, id))
      .get() ?? null
  );
}

export function listOutreachCampaigns(opts?: {
  status?: OutreachCampaignStatus;
}): OutreachCampaign[] {
  return db
    .select()
    .from(schema.outreachCampaigns)
    .where(
      opts?.status
        ? eq(schema.outreachCampaigns.status, opts.status)
        : undefined,
    )
    .orderBy(
      desc(schema.outreachCampaigns.createdAt),
      desc(schema.outreachCampaigns.id),
    )
    .all();
}

export interface UpdateOutreachCampaignPatch {
  name?: string;
  locationQuery?: string;
  lat?: number | null;
  lng?: number | null;
  radiusKm?: number;
  keywords?: readonly string[];
  offerPitch?: string;
  followUpCount?: number;
  followUpGapDays?: number;
  dailySendCap?: number;
  status?: OutreachCampaignStatus;
  consecutiveFailures?: number;
  pauseReason?: string | null;
  pipelineId?: number | null;
}

export function updateOutreachCampaign(
  id: number,
  patch: UpdateOutreachCampaignPatch,
): OutreachCampaign | null {
  const existing = getOutreachCampaign(id);
  if (!existing) return null;

  const set: Partial<typeof schema.outreachCampaigns.$inferInsert> = {
    updatedAt: Date.now(),
  };
  if (patch.name !== undefined) set.name = patch.name.trim();
  let locationChanged = false;
  if (patch.locationQuery !== undefined) {
    const nextLocation = patch.locationQuery.trim();
    set.locationQuery = nextLocation;
    locationChanged =
      nextLocation.toLowerCase() !==
      existing.locationQuery.trim().toLowerCase();
  }
  const hasExplicitCoords =
    patch.lat !== undefined && patch.lng !== undefined;
  if (locationChanged && !hasExplicitCoords) {
    set.lat = null;
    set.lng = null;
  } else {
    if (patch.lat !== undefined) set.lat = patch.lat;
    if (patch.lng !== undefined) set.lng = patch.lng;
  }
  if (patch.radiusKm !== undefined) {
    set.radiusKm = clampInt(patch.radiusKm, 1, 50, existing.radiusKm);
  }
  if (patch.keywords !== undefined) {
    set.keywordsJson = JSON.stringify(normalizeKeywords(patch.keywords));
  }
  if (patch.offerPitch !== undefined) set.offerPitch = patch.offerPitch.trim();
  if (patch.followUpCount !== undefined) {
    set.followUpCount = clampInt(
      patch.followUpCount,
      0,
      2,
      existing.followUpCount,
    );
  }
  if (patch.followUpGapDays !== undefined) {
    set.followUpGapDays = clampInt(
      patch.followUpGapDays,
      2,
      14,
      existing.followUpGapDays,
    );
  }
  if (patch.dailySendCap !== undefined) {
    set.dailySendCap = clampInt(
      patch.dailySendCap,
      1,
      OUTREACH_HARD_DAILY_CAP,
      existing.dailySendCap,
    );
  }
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.consecutiveFailures !== undefined) {
    set.consecutiveFailures = Math.max(
      0,
      Math.round(patch.consecutiveFailures),
    );
  }
  if (patch.pauseReason !== undefined) set.pauseReason = patch.pauseReason;
  if (patch.pipelineId !== undefined) set.pipelineId = patch.pipelineId;

  return (
    db
      .update(schema.outreachCampaigns)
      .set(set)
      .where(eq(schema.outreachCampaigns.id, id))
      .returning()
      .get() ?? null
  );
}

export function deleteOutreachCampaign(id: number): boolean {
  return db.transaction((tx) => {
    tx.delete(schema.outreachMessages)
      .where(eq(schema.outreachMessages.campaignId, id))
      .run();
    tx.delete(schema.outreachProspects)
      .where(eq(schema.outreachProspects.campaignId, id))
      .run();
    const res = tx
      .delete(schema.outreachCampaigns)
      .where(eq(schema.outreachCampaigns.id, id))
      .run();
    return res.changes > 0;
  });
}

// ── Prospects ──────────────────────────────────────────────────────────────

export interface UpsertOutreachProspectInput {
  campaignId: number;
  placeId: string;
  businessName: string;
  category?: string;
  address?: string;
  distanceKm?: number | null;
  rating?: number | null;
  reviewCount?: number | null;
  phone?: string | null;
  websiteUrl?: string | null;
  websiteDomain?: string | null;
  googleMapsUrl?: string | null;
  email?: string | null;
  emailCandidates?: readonly string[];
  emailCandidatesJson?: string;
  contactPageUrl?: string | null;
  socialLinks?: OutreachSocialLinks;
  socialLinksJson?: string;
  siteSummary?: string;
  enrichStatus?: OutreachEnrichStatus;
  enrichError?: string | null;
  channel?: OutreachProspectChannel;
  status?: OutreachProspectStatus;
  callStatus?: OutreachCallStatus | null;
  callNotes?: string;
}

/**
 * Insert a new prospect for (campaignId, placeId), or refresh Places discovery
 * metadata on conflict without overwriting operator/enrichment/sending state.
 */
export function upsertOutreachProspect(
  input: UpsertOutreachProspectInput,
): { prospect: OutreachProspect; created: boolean } {
  const now = Date.now();
  const normalizedDomain =
    normalizeDomain(input.websiteDomain) ?? normalizeDomain(input.websiteUrl);
  const normalizedEmail =
    input.email !== undefined ? normalizeEmail(input.email) : null;

  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(schema.outreachProspects)
      .where(
        and(
          eq(schema.outreachProspects.campaignId, input.campaignId),
          eq(schema.outreachProspects.placeId, input.placeId),
        ),
      )
      .get();

    if (existing) {
      const updated = tx
        .update(schema.outreachProspects)
        .set({
          businessName: input.businessName.trim(),
          category:
            input.category !== undefined ? input.category : existing.category,
          address:
            input.address !== undefined ? input.address : existing.address,
          distanceKm: input.distanceKm ?? existing.distanceKm,
          rating: input.rating ?? existing.rating,
          reviewCount: input.reviewCount ?? existing.reviewCount,
          phone: input.phone ?? existing.phone,
          websiteUrl: input.websiteUrl ?? existing.websiteUrl,
          websiteDomain: normalizedDomain ?? existing.websiteDomain,
          googleMapsUrl: input.googleMapsUrl ?? existing.googleMapsUrl,
          updatedAt: now,
        })
        .where(eq(schema.outreachProspects.id, existing.id))
        .returning()
        .get();
      return { prospect: updated, created: false };
    }

    const channel: OutreachProspectChannel =
      input.channel ?? (input.websiteUrl || normalizedEmail ? "email" : "call");
    const status: OutreachProspectStatus =
      input.status ?? (channel === "call" ? "call_list" : "discovered");
    const callStatus: OutreachCallStatus | null =
      input.callStatus !== undefined
        ? input.callStatus
        : channel === "call"
          ? "to_call"
          : null;
    const enrichStatus: OutreachEnrichStatus =
      input.enrichStatus ?? (normalizedEmail ? "enriched" : "pending");
    const emailCandidatesJson =
      input.emailCandidates !== undefined
        ? JSON.stringify(normalizeEmailCandidates(input.emailCandidates))
        : (input.emailCandidatesJson ?? "[]");
    const socialLinksJson =
      input.socialLinks !== undefined
        ? JSON.stringify(input.socialLinks)
        : (input.socialLinksJson ?? "{}");

    const inserted = tx
      .insert(schema.outreachProspects)
      .values({
        campaignId: input.campaignId,
        placeId: input.placeId,
        businessName: input.businessName.trim(),
        category: input.category ?? "",
        address: input.address ?? "",
        distanceKm: input.distanceKm ?? null,
        rating: input.rating ?? null,
        reviewCount: input.reviewCount ?? null,
        phone: input.phone ?? null,
        websiteUrl: input.websiteUrl ?? null,
        websiteDomain: normalizedDomain,
        googleMapsUrl: input.googleMapsUrl ?? null,
        email: normalizedEmail,
        emailCandidatesJson,
        contactPageUrl: input.contactPageUrl ?? null,
        socialLinksJson,
        siteSummary: input.siteSummary ?? "",
        enrichStatus,
        enrichError: input.enrichError ?? null,
        channel,
        status,
        callStatus,
        callNotes: input.callNotes ?? "",
        promotedLeadId: null,
        lastContactedAt: null,
        repliedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();

    return { prospect: inserted, created: true };
  });
}

export function getOutreachProspect(id: number): OutreachProspect | null {
  return (
    db
      .select()
      .from(schema.outreachProspects)
      .where(eq(schema.outreachProspects.id, id))
      .get() ?? null
  );
}

export function listOutreachProspects(
  campaignId: number,
  opts?: {
    status?: OutreachProspectStatus | readonly OutreachProspectStatus[];
    channel?: OutreachProspectChannel;
    enrichStatus?: OutreachEnrichStatus;
  },
): OutreachProspect[] {
  const statusFilter = opts?.status
    ? Array.isArray(opts.status)
      ? inArray(schema.outreachProspects.status, [...opts.status])
      : eq(
          schema.outreachProspects.status,
          opts.status as OutreachProspectStatus,
        )
    : undefined;

  return db
    .select()
    .from(schema.outreachProspects)
    .where(
      and(
        eq(schema.outreachProspects.campaignId, campaignId),
        statusFilter,
        opts?.channel
          ? eq(schema.outreachProspects.channel, opts.channel)
          : undefined,
        opts?.enrichStatus
          ? eq(schema.outreachProspects.enrichStatus, opts.enrichStatus)
          : undefined,
      ),
    )
    .orderBy(
      sql`CASE WHEN ${schema.outreachProspects.distanceKm} IS NULL THEN 1 ELSE 0 END`,
      asc(schema.outreachProspects.distanceKm),
      asc(schema.outreachProspects.id),
    )
    .all();
}

export interface UpdateOutreachProspectPatch {
  businessName?: string;
  category?: string;
  address?: string;
  distanceKm?: number | null;
  rating?: number | null;
  reviewCount?: number | null;
  phone?: string | null;
  websiteUrl?: string | null;
  websiteDomain?: string | null;
  googleMapsUrl?: string | null;
  email?: string | null;
  emailCandidates?: readonly string[];
  emailCandidatesJson?: string;
  contactPageUrl?: string | null;
  socialLinks?: OutreachSocialLinks;
  socialLinksJson?: string;
  siteSummary?: string;
  enrichStatus?: OutreachEnrichStatus;
  enrichError?: string | null;
  channel?: OutreachProspectChannel;
  status?: OutreachProspectStatus;
  callStatus?: OutreachCallStatus | null;
  callNotes?: string;
  promotedLeadId?: number | null;
  lastContactedAt?: number | null;
  repliedAt?: number | null;
}

export function updateOutreachProspect(
  id: number,
  patch: UpdateOutreachProspectPatch,
): OutreachProspect | null {
  const existing = getOutreachProspect(id);
  if (!existing) return null;

  const set: Partial<typeof schema.outreachProspects.$inferInsert> = {
    updatedAt: Date.now(),
  };
  if (patch.businessName !== undefined) {
    set.businessName = patch.businessName.trim();
  }
  if (patch.category !== undefined) set.category = patch.category;
  if (patch.address !== undefined) set.address = patch.address;
  if (patch.distanceKm !== undefined) set.distanceKm = patch.distanceKm;
  if (patch.rating !== undefined) set.rating = patch.rating;
  if (patch.reviewCount !== undefined) set.reviewCount = patch.reviewCount;
  if (patch.phone !== undefined) set.phone = patch.phone;
  if (patch.websiteUrl !== undefined) set.websiteUrl = patch.websiteUrl;
  if (patch.websiteDomain !== undefined) {
    set.websiteDomain =
      patch.websiteDomain === null
        ? null
        : normalizeDomain(patch.websiteDomain);
  } else if (patch.websiteUrl !== undefined) {
    set.websiteDomain = normalizeDomain(patch.websiteUrl);
  }
  if (patch.googleMapsUrl !== undefined) {
    set.googleMapsUrl = patch.googleMapsUrl;
  }
  if (patch.email !== undefined) {
    set.email = patch.email === null ? null : normalizeEmail(patch.email);
  }
  if (patch.emailCandidates !== undefined) {
    set.emailCandidatesJson = JSON.stringify(
      normalizeEmailCandidates(patch.emailCandidates),
    );
  } else if (patch.emailCandidatesJson !== undefined) {
    set.emailCandidatesJson = patch.emailCandidatesJson;
  }
  if (patch.contactPageUrl !== undefined) {
    set.contactPageUrl = patch.contactPageUrl;
  }
  if (patch.socialLinks !== undefined) {
    set.socialLinksJson = JSON.stringify(patch.socialLinks);
  } else if (patch.socialLinksJson !== undefined) {
    set.socialLinksJson = patch.socialLinksJson;
  }
  if (patch.siteSummary !== undefined) set.siteSummary = patch.siteSummary;
  if (patch.enrichStatus !== undefined) set.enrichStatus = patch.enrichStatus;
  if (patch.enrichError !== undefined) set.enrichError = patch.enrichError;
  if (patch.channel !== undefined) set.channel = patch.channel;
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.callStatus !== undefined) set.callStatus = patch.callStatus;
  if (patch.callNotes !== undefined) set.callNotes = patch.callNotes;
  if (patch.promotedLeadId !== undefined) {
    set.promotedLeadId = patch.promotedLeadId;
  }
  if (patch.lastContactedAt !== undefined) {
    set.lastContactedAt = patch.lastContactedAt;
  }
  if (patch.repliedAt !== undefined) set.repliedAt = patch.repliedAt;

  return (
    db
      .update(schema.outreachProspects)
      .set(set)
      .where(eq(schema.outreachProspects.id, id))
      .returning()
      .get() ?? null
  );
}

/** Move eligible never-contacted "discovered" prospects to "selected". */
export function selectOutreachProspects(
  prospectIds: readonly number[],
): number {
  const ids = [...new Set(prospectIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return 0;

  const res = db
    .update(schema.outreachProspects)
    .set({ status: "selected", updatedAt: Date.now() })
    .where(
      and(
        inArray(schema.outreachProspects.id, ids),
        inArray(schema.outreachProspects.status, [...SELECTABLE_PROSPECT_STATUSES]),
        isNull(schema.outreachProspects.lastContactedAt),
      ),
    )
    .run();
  return res.changes;
}

/** Mark skippable prospects as "skipped" and cancel their pending draft/approved/queued messages. */
export function skipOutreachProspects(
  prospectIds: readonly number[],
): number {
  const ids = [...new Set(prospectIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return 0;

  const now = Date.now();
  return db.transaction((tx) => {
    const skipped = tx
      .update(schema.outreachProspects)
      .set({ status: "skipped", updatedAt: now })
      .where(
        and(
          inArray(schema.outreachProspects.id, ids),
          inArray(schema.outreachProspects.status, [...SKIPPABLE_PROSPECT_STATUSES]),
        ),
      )
      .returning({ id: schema.outreachProspects.id })
      .all();

    if (skipped.length > 0) {
      cancelPendingMessagesForProspectsTx(
        tx,
        skipped.map((row) => row.id),
        now,
      );
    }
    return skipped.length;
  });
}

/**
 * Return sets of placeIds and normalized websiteDomains from other campaigns
 * where the prospect has already been contacted or reached a post-send state.
 */
export function listPriorContactedKeys(excludeCampaignId?: number): {
  placeIds: Set<string>;
  domains: Set<string>;
} {
  const contactedCond = or(
    isNotNull(schema.outreachProspects.lastContactedAt),
    inArray(schema.outreachProspects.status, [...CONTACTED_OR_TERMINAL_STATUSES]),
  );

  const whereCond =
    excludeCampaignId !== undefined
      ? and(
          ne(schema.outreachProspects.campaignId, excludeCampaignId),
          contactedCond,
        )
      : contactedCond;

  const rows = db
    .select({
      placeId: schema.outreachProspects.placeId,
      websiteDomain: schema.outreachProspects.websiteDomain,
    })
    .from(schema.outreachProspects)
    .where(whereCond)
    .all();

  const placeIds = new Set<string>();
  const domains = new Set<string>();
  for (const row of rows) {
    if (row.placeId) placeIds.add(row.placeId);
    const normDomain = normalizeDomain(row.websiteDomain);
    if (normDomain) domains.add(normDomain);
  }
  return { placeIds, domains };
}

// ── Messages ───────────────────────────────────────────────────────────────

function listProspectMessagesTx(
  executor: DbExecutor,
  prospectId: number,
): OutreachMessage[] {
  return executor
    .select()
    .from(schema.outreachMessages)
    .where(eq(schema.outreachMessages.prospectId, prospectId))
    .orderBy(asc(schema.outreachMessages.step))
    .all();
}

function cancelPendingMessagesForProspectsTx(
  tx: DbTx,
  prospectIds: readonly number[],
  nowMs: number,
  reason?: string,
): number {
  if (prospectIds.length === 0) return 0;
  const set: Partial<typeof schema.outreachMessages.$inferInsert> = {
    status: "cancelled",
    scheduledFor: null,
    updatedAt: nowMs,
  };
  if (reason !== undefined) {
    set.error = reason;
  }
  const res = tx
    .update(schema.outreachMessages)
    .set(set)
    .where(
      and(
        inArray(schema.outreachMessages.prospectId, [...prospectIds]),
        inArray(schema.outreachMessages.status, [...PENDING_MESSAGE_STATUSES]),
      ),
    )
    .run();
  return res.changes;
}

export interface DraftMessageStepInput {
  step: number;
  subject: string;
  bodyText: string;
}

/**
 * Save generated sequence drafts for a prospect (upserting per (prospectId, step),
 * preserving any already-sent steps, and setting prospect status to "drafted").
 */
export function saveDraftMessages(
  campaignId: number,
  prospectId: number,
  steps: readonly DraftMessageStepInput[],
  nowMs = Date.now(),
): OutreachMessage[] {
  return db.transaction((tx) => {
    const prospect = tx
      .select()
      .from(schema.outreachProspects)
      .where(
        and(
          eq(schema.outreachProspects.id, prospectId),
          eq(schema.outreachProspects.campaignId, campaignId),
        ),
      )
      .get();
    if (!prospect) {
      throw new Error(
        `Prospect ${prospectId} not found in campaign ${campaignId}.`,
      );
    }
    if (prospect.status === "skipped") {
      throw new Error(
        "Cannot draft emails for a skipped prospect. Restore the prospect first.",
      );
    }
    if (
      !canDraftProspect(prospect.status, {
        allowDrafted: true,
        allowApproved: true,
      })
    ) {
      throw new Error(
        `Cannot save draft messages for prospect in status "${prospect.status}".`,
      );
    }

    const dedupedByStep = new Map<number, DraftMessageStepInput>();
    for (const item of steps) {
      if (!Number.isInteger(item.step) || item.step < 1 || item.step > 3) {
        throw new Error(`Invalid outreach message step: ${item.step}`);
      }
      dedupedByStep.set(item.step, item);
    }

    const existingRows = listProspectMessagesTx(tx, prospectId);
    const existingByStep = new Map(existingRows.map((m) => [m.step, m]));

    for (const item of dedupedByStep.values()) {
      const existing = existingByStep.get(item.step);
      if (existing?.status === "sent") continue;

      const subject = item.subject.trim();
      const bodyText = item.bodyText.trim();
      if (existing) {
        tx.update(schema.outreachMessages)
          .set({
            subject,
            bodyText,
            status: "draft",
            scheduledFor: null,
            error: null,
            updatedAt: nowMs,
          })
          .where(eq(schema.outreachMessages.id, existing.id))
          .run();
      } else {
        const inserted = tx
          .insert(schema.outreachMessages)
          .values({
            campaignId,
            prospectId,
            step: item.step,
            subject,
            bodyText,
            status: "draft",
            scheduledFor: null,
            sentAt: null,
            providerMessageId: null,
            threadKey: null,
            error: null,
            createdAt: nowMs,
            updatedAt: nowMs,
          })
          .returning()
          .get();
        existingByStep.set(item.step, inserted);
      }
    }

    // Drop stale unsent steps if follow-up count decreased on regeneration.
    for (const old of existingRows) {
      if (!dedupedByStep.has(old.step) && old.status !== "sent") {
        tx.delete(schema.outreachMessages)
          .where(eq(schema.outreachMessages.id, old.id))
          .run();
      }
    }

    if (
      dedupedByStep.size > 0 &&
      !isContactedOrTerminalStatus(prospect.status)
    ) {
      tx.update(schema.outreachProspects)
        .set({ status: "drafted", updatedAt: nowMs })
        .where(eq(schema.outreachProspects.id, prospectId))
        .run();
    }

    return listProspectMessagesTx(tx, prospectId);
  });
}

export function listCampaignMessages(
  campaignId: number,
  opts?: {
    status?: OutreachMessageStatus | readonly OutreachMessageStatus[];
  },
): OutreachMessage[] {
  const statusFilter = opts?.status
    ? Array.isArray(opts.status)
      ? inArray(schema.outreachMessages.status, [...opts.status])
      : eq(
          schema.outreachMessages.status,
          opts.status as OutreachMessageStatus,
        )
    : undefined;

  return db
    .select()
    .from(schema.outreachMessages)
    .where(and(eq(schema.outreachMessages.campaignId, campaignId), statusFilter))
    .orderBy(
      asc(schema.outreachMessages.prospectId),
      asc(schema.outreachMessages.step),
    )
    .all();
}

export function getOutreachMessage(id: number): OutreachMessage | null {
  return (
    db
      .select()
      .from(schema.outreachMessages)
      .where(eq(schema.outreachMessages.id, id))
      .get() ?? null
  );
}

export function listProspectMessages(prospectId: number): OutreachMessage[] {
  return listProspectMessagesTx(db, prospectId);
}

/**
 * Edit an unsent message's subject or body under canonical state guards.
 * Rejects non-pending messages (sent/cancelled/failed) and prospects in
 * email-sequence-blocked statuses. Any edited approved/queued message reverts
 * to "draft" (and reverts an "approved" prospect to "drafted") so no
 * unreviewed edit can ever be sent without re-approval.
 */
export function updateMessageDraft(
  messageId: number,
  patch: { subject?: string; bodyText?: string; campaignId?: number },
  nowMs = Date.now(),
): OutreachMessage | null {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(schema.outreachMessages)
      .where(eq(schema.outreachMessages.id, messageId))
      .get();
    if (!existing) return null;
    if (
      patch.campaignId !== undefined &&
      existing.campaignId !== patch.campaignId
    ) {
      return null;
    }
    if (!isPendingMessageStatus(existing.status)) {
      throw new Error(`Cannot edit a message in status "${existing.status}".`);
    }

    const prospect = tx
      .select()
      .from(schema.outreachProspects)
      .where(eq(schema.outreachProspects.id, existing.prospectId))
      .get();
    if (
      !prospect ||
      (patch.campaignId !== undefined &&
        prospect.campaignId !== patch.campaignId) ||
      isEmailSequenceBlockedStatus(prospect.status)
    ) {
      throw new Error(
        "Cannot edit drafts for a skipped, call-list, replied, promoted, or suppressed prospect.",
      );
    }

    const nextSubject =
      patch.subject !== undefined ? patch.subject.trim() : undefined;
    if (nextSubject !== undefined && !nextSubject) {
      throw new Error("Subject line cannot be empty.");
    }
    const nextBodyText =
      patch.bodyText !== undefined ? patch.bodyText.trim() : undefined;
    if (nextBodyText !== undefined && !nextBodyText) {
      throw new Error("Email body cannot be empty.");
    }

    const wasApprovedOrQueued =
      existing.status === "approved" || existing.status === "queued";

    const updated = tx
      .update(schema.outreachMessages)
      .set({
        ...(nextSubject !== undefined ? { subject: nextSubject } : {}),
        ...(nextBodyText !== undefined ? { bodyText: nextBodyText } : {}),
        ...(wasApprovedOrQueued ? { status: "draft", scheduledFor: null } : {}),
        updatedAt: nowMs,
      })
      .where(eq(schema.outreachMessages.id, messageId))
      .returning()
      .get();

    if (wasApprovedOrQueued) {
      tx.update(schema.outreachProspects)
        .set({ status: "drafted", updatedAt: nowMs })
        .where(
          and(
            eq(schema.outreachProspects.id, existing.prospectId),
            eq(schema.outreachProspects.status, "approved"),
          ),
        )
        .run();
    }

    return updated;
  });
}

function isSuppressedInDb(
  executor: DbExecutor,
  email?: string | null,
  domain?: string | null,
): boolean {
  const normEmail = normalizeEmail(email);
  const domainsToCheck = new Set<string>();

  if (normEmail) {
    const keys = suppressionKeysForEmail(normEmail);
    if (keys.domain) domainsToCheck.add(keys.domain);
  }
  const explicitDomain = normalizeDomain(domain);
  if (explicitDomain && !isFreeWebmailDomain(explicitDomain)) {
    domainsToCheck.add(explicitDomain);
  }

  const conditions = [];
  if (normEmail) {
    conditions.push(eq(schema.outreachSuppressions.email, normEmail));
  }
  if (domainsToCheck.size > 0) {
    conditions.push(
      inArray(schema.outreachSuppressions.domain, [...domainsToCheck]),
    );
  }
  if (conditions.length === 0) return false;

  const hit = executor
    .select({ id: schema.outreachSuppressions.id })
    .from(schema.outreachSuppressions)
    .where(conditions.length === 1 ? conditions[0] : or(...conditions))
    .limit(1)
    .get();
  return hit !== undefined;
}

function approveProspectMessagesTx(
  tx: DbTx,
  prospect: OutreachProspect,
  nowMs: number,
): OutreachMessage[] {
  const email = normalizeEmail(prospect.email);
  if (!email) {
    throw new Error("Prospect has no valid email address.");
  }
  if (isSuppressedInDb(tx, email, prospect.websiteDomain)) {
    throw new Error("Prospect email or domain is on the suppression list.");
  }
  if (!canApproveProspectStatus(prospect.status)) {
    throw new Error(
      `Cannot approve messages for prospect in status "${prospect.status}".`,
    );
  }

  const messages = listProspectMessagesTx(tx, prospect.id);
  if (messages.length === 0) {
    throw new Error("No drafted messages found for this prospect.");
  }

  const hasDraft = messages.some((m) => m.status === "draft");
  const hasPending = messages.some(
    (m) => m.status === "queued" || m.status === "approved",
  );
  if (!hasDraft && !hasPending) {
    throw new Error("No drafted messages available to approve.");
  }

  let followUpGapDays: number | null = null;
  const loadFollowUpGapDays = (): number => {
    if (followUpGapDays === null) {
      const campaign = tx
        .select({ followUpGapDays: schema.outreachCampaigns.followUpGapDays })
        .from(schema.outreachCampaigns)
        .where(eq(schema.outreachCampaigns.id, prospect.campaignId))
        .get();
      followUpGapDays = campaign?.followUpGapDays ?? 4;
    }
    return followUpGapDays;
  };

  for (const msg of messages) {
    if (msg.status !== "draft") continue;
    if (msg.step === 1) {
      tx.update(schema.outreachMessages)
        .set({ status: "queued", scheduledFor: nowMs, updatedAt: nowMs })
        .where(eq(schema.outreachMessages.id, msg.id))
        .run();
    } else {
      const prev = messages.find((m) => m.step === msg.step - 1);
      if (prev?.status === "sent") {
        const gapDays = loadFollowUpGapDays();
        tx.update(schema.outreachMessages)
          .set({
            status: "queued",
            scheduledFor: addBusinessDaysMs(prev.sentAt ?? nowMs, gapDays),
            updatedAt: nowMs,
          })
          .where(eq(schema.outreachMessages.id, msg.id))
          .run();
      } else {
        tx.update(schema.outreachMessages)
          .set({ status: "approved", scheduledFor: null, updatedAt: nowMs })
          .where(eq(schema.outreachMessages.id, msg.id))
          .run();
      }
    }
  }

  if (!isContactedOrTerminalStatus(prospect.status)) {
    tx.update(schema.outreachProspects)
      .set({ status: "approved", updatedAt: nowMs })
      .where(eq(schema.outreachProspects.id, prospect.id))
      .run();
  }

  return listProspectMessagesTx(tx, prospect.id);
}

/**
 * Approve all draft sequence steps for a single prospect:
 * verifies prospect is unsuppressed with a valid email, moves Step 1 from
 * draft -> queued (scheduledFor = nowMs), moves Steps 2-3 from draft -> approved
 * (scheduledFor = null), and updates prospect status to "approved".
 */
export function approveProspectMessages(
  prospectId: number,
  nowMs = Date.now(),
): OutreachMessage[] {
  return db.transaction((tx) => {
    const prospect = tx
      .select()
      .from(schema.outreachProspects)
      .where(eq(schema.outreachProspects.id, prospectId))
      .get();
    if (!prospect) {
      throw new Error(`Prospect ${prospectId} not found.`);
    }
    return approveProspectMessagesTx(tx, prospect, nowMs);
  });
}

/**
 * Approve all drafted prospects in a campaign, skipping any whose email is
 * invalid, suppressed, or lacks draft messages.
 */
export function approveAllDraftedInCampaign(
  campaignId: number,
  nowMs = Date.now(),
): { approved: number; skipped: number } {
  return db.transaction((tx) => {
    const prospects = tx
      .select()
      .from(schema.outreachProspects)
      .where(
        and(
          eq(schema.outreachProspects.campaignId, campaignId),
          eq(schema.outreachProspects.status, "drafted"),
        ),
      )
      .orderBy(asc(schema.outreachProspects.id))
      .all();

    let approved = 0;
    let skipped = 0;
    for (const prospect of prospects) {
      const email = normalizeEmail(prospect.email);
      if (!email || isSuppressedInDb(tx, email, prospect.websiteDomain)) {
        skipped++;
        continue;
      }
      const msgs = listProspectMessagesTx(tx, prospect.id);
      if (!msgs.some((m) => m.status === "draft")) {
        skipped++;
        continue;
      }
      approveProspectMessagesTx(tx, prospect, nowMs);
      approved++;
    }

    return { approved, skipped };
  });
}

export function cancelPendingProspectMessages(
  prospectId: number,
  reason?: string,
): number {
  return db.transaction((tx) =>
    cancelPendingMessagesForProspectsTx(tx, [prospectId], Date.now(), reason),
  );
}

/**
 * Promote step `completedStep + 1` from "approved" to "queued" with
 * `scheduledFor = addBusinessDaysMs(sentAtMs, gapDays)`.
 */
export function promoteNextFollowUp(
  prospectId: number,
  completedStep: number,
  sentAtMs: number,
  gapDays: number,
): OutreachMessage | null {
  const nextStep = completedStep + 1;
  const scheduledFor = addBusinessDaysMs(sentAtMs, gapDays);
  return (
    db
      .update(schema.outreachMessages)
      .set({
        status: "queued",
        scheduledFor,
        updatedAt: Date.now(),
      })
      .where(
        and(
          eq(schema.outreachMessages.prospectId, prospectId),
          eq(schema.outreachMessages.step, nextStep),
          eq(schema.outreachMessages.status, "approved"),
        ),
      )
      .returning()
      .get() ?? null
  );
}

export function markMessageSent(
  messageId: number,
  opts: {
    sentAtMs?: number;
    providerMessageId?: string | null;
    threadKey?: string | null;
  } = {},
): OutreachMessage | null {
  const sentAtMs = opts.sentAtMs ?? Date.now();
  return (
    db
      .update(schema.outreachMessages)
      .set({
        status: "sent",
        sentAt: sentAtMs,
        providerMessageId: opts.providerMessageId ?? null,
        threadKey: opts.threadKey ?? null,
        error: null,
        updatedAt: sentAtMs,
      })
      .where(eq(schema.outreachMessages.id, messageId))
      .returning()
      .get() ?? null
  );
}

export function markMessageFailed(
  messageId: number,
  error: string,
  nowMs = Date.now(),
): OutreachMessage | null {
  return (
    db
      .update(schema.outreachMessages)
      .set({
        status: "failed",
        error,
        scheduledFor: null,
        updatedAt: nowMs,
      })
      .where(eq(schema.outreachMessages.id, messageId))
      .returning()
      .get() ?? null
  );
}

function countSentOnDublinDay(nowMs: number, campaignId?: number): number {
  const today = dublinDay(nowMs);
  const { from, to } = rangeBoundsMs(today, today);
  const rows = db
    .select({ sentAt: schema.outreachMessages.sentAt })
    .from(schema.outreachMessages)
    .where(
      and(
        campaignId !== undefined
          ? eq(schema.outreachMessages.campaignId, campaignId)
          : undefined,
        eq(schema.outreachMessages.status, "sent"),
        isNotNull(schema.outreachMessages.sentAt),
        gte(schema.outreachMessages.sentAt, from),
        lte(schema.outreachMessages.sentAt, to),
      ),
    )
    .all();

  let count = 0;
  for (const row of rows) {
    if (row.sentAt != null && dublinDay(row.sentAt) === today) {
      count++;
    }
  }
  return count;
}

export function countSentTodayForCampaign(
  campaignId: number,
  nowMs = Date.now(),
): number {
  return countSentOnDublinDay(nowMs, campaignId);
}

export function countSentTodayForTenant(nowMs = Date.now()): number {
  return countSentOnDublinDay(nowMs);
}

export function lastSentAtForCampaign(campaignId: number): number | null {
  const row = db
    .select({
      maxSentAt: sql<number | null>`max(${schema.outreachMessages.sentAt})`,
    })
    .from(schema.outreachMessages)
    .where(
      and(
        eq(schema.outreachMessages.campaignId, campaignId),
        eq(schema.outreachMessages.status, "sent"),
      ),
    )
    .get();
  return row?.maxSentAt ?? null;
}

// ── Suppressions ───────────────────────────────────────────────────────────

export function isSuppressed(
  email?: string | null,
  domain?: string | null,
): boolean {
  return isSuppressedInDb(db, email, domain);
}

export interface AddSuppressionInput {
  email?: string | null;
  domain?: string | null;
  reason: OutreachSuppressionReason;
  sourceProspectId?: number | null;
}

/**
 * Add a permanent Do-Not-Contact suppression entry (deduplicated) and
 * transactionally cancel pending messages for matching prospects while
 * updating their status to "bounced" or "unsubscribed".
 */
export function addSuppression(
  input: AddSuppressionInput,
  nowMs = Date.now(),
): OutreachSuppression {
  const normEmail = normalizeEmail(input.email);
  let targetEmail: string | null = null;
  let targetDomain: string | null = null;

  if (normEmail) {
    const keys = suppressionKeysForEmail(normEmail);
    targetEmail = keys.email;
    targetDomain = keys.domain;
    if (!targetDomain && input.domain) {
      const explicitDomain = normalizeDomain(input.domain);
      if (explicitDomain && !isFreeWebmailDomain(explicitDomain)) {
        targetDomain = explicitDomain;
      }
    }
  } else if (input.domain) {
    const explicitDomain = normalizeDomain(input.domain);
    if (explicitDomain) {
      if (isFreeWebmailDomain(explicitDomain)) {
        throw new Error(
          "Cannot suppress a free webmail domain; suppress the specific email address instead.",
        );
      }
      targetDomain = explicitDomain;
    }
  }

  if (!targetEmail && !targetDomain) {
    throw new Error(
      "A valid email address or domain is required to add a suppression.",
    );
  }

  return db.transaction((tx) => {
    let suppression: OutreachSuppression | undefined;

    if (targetEmail) {
      const existingByEmail = tx
        .select()
        .from(schema.outreachSuppressions)
        .where(eq(schema.outreachSuppressions.email, targetEmail))
        .limit(1)
        .get();
      if (existingByEmail) {
        if (targetDomain && !existingByEmail.domain) {
          suppression = tx
            .update(schema.outreachSuppressions)
            .set({ domain: targetDomain })
            .where(eq(schema.outreachSuppressions.id, existingByEmail.id))
            .returning()
            .get();
        } else {
          suppression = existingByEmail;
        }
      }
    } else if (targetDomain) {
      suppression = tx
        .select()
        .from(schema.outreachSuppressions)
        .where(eq(schema.outreachSuppressions.domain, targetDomain))
        .limit(1)
        .get();
    }

    if (!suppression && targetEmail && targetDomain) {
      const domainOnly = tx
        .select()
        .from(schema.outreachSuppressions)
        .where(
          and(
            sql`${schema.outreachSuppressions.email} is null`,
            eq(schema.outreachSuppressions.domain, targetDomain),
          ),
        )
        .limit(1)
        .get();
      if (domainOnly) {
        suppression = tx
          .update(schema.outreachSuppressions)
          .set({
            email: targetEmail,
            sourceProspectId:
              input.sourceProspectId ?? domainOnly.sourceProspectId,
          })
          .where(eq(schema.outreachSuppressions.id, domainOnly.id))
          .returning()
          .get();
      }
    }

    if (!suppression) {
      suppression = tx
        .insert(schema.outreachSuppressions)
        .values({
          email: targetEmail,
          domain: targetDomain,
          reason: input.reason,
          sourceProspectId: input.sourceProspectId ?? null,
          createdAt: nowMs,
        })
        .returning()
        .get();
    }

    const matchConditions = [];
    if (targetEmail) {
      matchConditions.push(
        eq(sql`lower(${schema.outreachProspects.email})`, targetEmail),
      );
    }
    if (targetDomain) {
      matchConditions.push(
        eq(sql`lower(${schema.outreachProspects.websiteDomain})`, targetDomain),
      );
      matchConditions.push(
        sql`lower(${schema.outreachProspects.email}) like ${`%@${targetDomain}`}`,
      );
    }

    const matchingIds = tx
      .select({ id: schema.outreachProspects.id })
      .from(schema.outreachProspects)
      .where(
        matchConditions.length === 1
          ? matchConditions[0]
          : or(...matchConditions),
      )
      .all()
      .map((r) => r.id);

    if (matchingIds.length > 0) {
      cancelPendingMessagesForProspectsTx(tx, matchingIds, nowMs);
      const nextStatus: OutreachProspectStatus =
        input.reason === "bounced" ? "bounced" : "unsubscribed";
      tx.update(schema.outreachProspects)
        .set({ status: nextStatus, updatedAt: nowMs })
        .where(inArray(schema.outreachProspects.id, matchingIds))
        .run();
    }

    return suppression;
  });
}

export function removeSuppression(id: number): boolean {
  const res = db
    .delete(schema.outreachSuppressions)
    .where(eq(schema.outreachSuppressions.id, id))
    .run();
  return res.changes > 0;
}

export function listSuppressions(): OutreachSuppression[] {
  return db
    .select()
    .from(schema.outreachSuppressions)
    .orderBy(
      desc(schema.outreachSuppressions.createdAt),
      desc(schema.outreachSuppressions.id),
    )
    .all();
}

// ── Hub Stats ──────────────────────────────────────────────────────────────

export interface OutreachCampaignStats {
  campaignId: number;
  totalProspects: number;
  emailReadyCount: number;
  selectedCount: number;
  draftedCount: number;
  approvedCount: number;
  sendingCount: number;
  sentProspectCount: number;
  repliedCount: number;
  promotedCount: number;
  callListCount: number;
  callListOpenCount: number;
  suppressedCount: number;
  emailsSentTotal: number;
  emailsSentToday: number;
}

export interface OutreachHubStats {
  activeCampaigns: number;
  totalCampaigns: number;
  contactedThisWeek: number;
  repliesTotal: number;
  callListRemaining: number;
  sentTodayTenant: number;
  hardDailyCap: number;
  suppressionCount: number;
  byCampaign: Record<number, OutreachCampaignStats>;
}

function emptyCampaignStats(campaignId: number): OutreachCampaignStats {
  return {
    campaignId,
    totalProspects: 0,
    emailReadyCount: 0,
    selectedCount: 0,
    draftedCount: 0,
    approvedCount: 0,
    sendingCount: 0,
    sentProspectCount: 0,
    repliedCount: 0,
    promotedCount: 0,
    callListCount: 0,
    callListOpenCount: 0,
    suppressedCount: 0,
    emailsSentTotal: 0,
    emailsSentToday: 0,
  };
}

export function getOutreachHubStats(nowMs = Date.now()): OutreachHubStats {
  const todayIso = dublinDay(nowMs);
  const weekStartIso = buildDublinWeekStartIso(todayIso);

  const campaigns = db
    .select({
      id: schema.outreachCampaigns.id,
      status: schema.outreachCampaigns.status,
    })
    .from(schema.outreachCampaigns)
    .all();

  const byCampaign: Record<number, OutreachCampaignStats> = {};
  let activeCampaigns = 0;
  for (const c of campaigns) {
    byCampaign[c.id] = emptyCampaignStats(c.id);
    if (c.status === "active") activeCampaigns++;
  }

  const prospects = db
    .select({
      campaignId: schema.outreachProspects.campaignId,
      channel: schema.outreachProspects.channel,
      email: schema.outreachProspects.email,
      status: schema.outreachProspects.status,
      callStatus: schema.outreachProspects.callStatus,
      lastContactedAt: schema.outreachProspects.lastContactedAt,
      repliedAt: schema.outreachProspects.repliedAt,
    })
    .from(schema.outreachProspects)
    .all();

  let contactedThisWeek = 0;
  let repliesTotal = 0;
  let callListRemaining = 0;

  for (const p of prospects) {
    const bucket = (byCampaign[p.campaignId] ??= emptyCampaignStats(p.campaignId));
    bucket.totalProspects++;

    if (p.channel === "email" && p.email) {
      bucket.emailReadyCount++;
    }

    switch (p.status) {
      case "selected":
        bucket.selectedCount++;
        break;
      case "drafted":
        bucket.draftedCount++;
        break;
      case "approved":
        bucket.approvedCount++;
        break;
      case "sending":
        bucket.sendingCount++;
        break;
      case "sent":
        bucket.sentProspectCount++;
        break;
      case "replied":
        break;
      case "promoted":
        bucket.promotedCount++;
        break;
      case "unsubscribed":
      case "bounced":
        bucket.suppressedCount++;
        break;
      case "call_list":
        break;
    }

    if (p.status === "replied" || p.repliedAt != null) {
      bucket.repliedCount++;
      repliesTotal++;
    }

    if (p.channel === "call" || p.status === "call_list") {
      bucket.callListCount++;
      const isOpenCall =
        p.status === "call_list" &&
        (p.callStatus == null ||
          p.callStatus === "to_call" ||
          p.callStatus === "left_message" ||
          p.callStatus === "spoke");
      if (isOpenCall) {
        bucket.callListOpenCount++;
        callListRemaining++;
      }
    }

    if (p.lastContactedAt != null) {
      const contactedDay = dublinDay(p.lastContactedAt);
      if (contactedDay >= weekStartIso && contactedDay <= todayIso) {
        contactedThisWeek++;
      }
    }
  }

  const sentMessages = db
    .select({
      campaignId: schema.outreachMessages.campaignId,
      sentAt: schema.outreachMessages.sentAt,
    })
    .from(schema.outreachMessages)
    .where(eq(schema.outreachMessages.status, "sent"))
    .all();

  let sentTodayTenant = 0;
  for (const m of sentMessages) {
    const bucket = (byCampaign[m.campaignId] ??= emptyCampaignStats(m.campaignId));
    bucket.emailsSentTotal++;
    if (m.sentAt != null && dublinDay(m.sentAt) === todayIso) {
      bucket.emailsSentToday++;
      sentTodayTenant++;
    }
  }

  const supRow = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.outreachSuppressions)
    .get();

  return {
    activeCampaigns,
    totalCampaigns: campaigns.length,
    contactedThisWeek,
    repliesTotal,
    callListRemaining,
    sentTodayTenant,
    hardDailyCap: OUTREACH_HARD_DAILY_CAP,
    suppressionCount: supRow?.count ?? 0,
    byCampaign,
  };
}
