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
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { getAppBaseUrl } from "@/lib/appUrl";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { db, schema } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import {
  getEmailSenderForTenant,
  isEmailConfiguredForTenant,
  sendEmailForTenant,
  type SendOpts,
} from "@/lib/email";
import {
  getGmailConnection,
  isGmailConnected,
  syncGmailInbox,
} from "@/lib/gmail";
import { shouldSyncNow } from "@/lib/gmailSync";
import {
  getImapConnection,
  isImapConnected,
  syncImapInbox,
} from "@/lib/imapEmail";
import { isAutoReply } from "@/lib/leadFlows/autoReply";
import {
  OUTREACH_HARD_DAILY_CAP,
  OUTREACH_MAX_CONSECUTIVE_FAILURES,
  OUTREACH_SPACING_MS,
  classifyInboundReply,
  isWithinBusinessSendWindow,
  normalizeEmail,
  renderOutreachEmail,
} from "./model";
import { promoteProspectToCrm } from "./promote";
import {
  addSuppression,
  cancelPendingProspectMessages,
  countSentTodayForCampaign,
  countSentTodayForTenant,
  getOutreachProspect,
  isSuppressed,
  lastSentAtForCampaign,
  markMessageFailed,
  markMessageSent,
  promoteNextFollowUp,
  updateOutreachCampaign,
  updateOutreachProspect,
} from "./store";
import { signOutreachUnsubscribeToken } from "./token";

export type OutreachSendResult =
  | { ok: true; id: string; threadId?: string | null }
  | { ok: false; error: string };

export type SendEmailFn = (
  tenantId: number,
  opts: SendOpts,
) => Promise<OutreachSendResult>;

export interface OutreachTickOptions {
  nowMs?: number;
  baseUrl?: string;
  send?: SendEmailFn;
}

export interface OutreachTickResult {
  repliesHandled: number;
  sent: number;
  pausedCampaigns: number;
}

const ELIGIBLE_SEND_PROSPECT_STATUSES = new Set<string>([
  "approved",
  "sending",
  "sent",
]);

const INELIGIBLE_CANCEL_PROSPECT_STATUSES = new Set<string>([
  "skipped",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
  "call_list",
]);

const OUTREACH_INBOX_SYNC_MIN_GAP_MS = 5 * 60 * 1000;
const COMPLETED_PROSPECT_REPLY_WINDOW_MS = 30 * 86_400_000;

const inFlightTenants = new Set<number>();

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style>|$)/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractReplySnippet(
  snippet: string | null,
  bodyText: string,
): string | undefined {
  const raw = snippet?.trim() || bodyText.trim();
  if (!raw) return undefined;
  const compact = raw.replace(/\s+/g, " ").trim();
  return compact ? compact.slice(0, 300) : undefined;
}

function isRfc5322MessageId(value: string | null | undefined): value is string {
  const trimmed = value?.trim();
  return Boolean(trimmed && trimmed.includes("@"));
}

async function maybeSyncOutreachInbox(
  tenantId: number,
  nowMs: number,
): Promise<void> {
  try {
    if (isGmailConnected(tenantId)) {
      const gmailConn = getGmailConnection(tenantId);
      if (
        gmailConn &&
        shouldSyncNow(
          gmailConn.lastSyncAt,
          nowMs,
          OUTREACH_INBOX_SYNC_MIN_GAP_MS,
        )
      ) {
        await syncGmailInbox(tenantId, { days: 7, max: 20 });
      }
      return;
    }

    if (isImapConnected(tenantId)) {
      const imapConn = getImapConnection(tenantId);
      if (
        imapConn &&
        shouldSyncNow(
          imapConn.lastSyncAt,
          nowMs,
          OUTREACH_INBOX_SYNC_MIN_GAP_MS,
        )
      ) {
        await syncImapInbox(tenantId, { days: 7, max: 20 });
      }
    }
  } catch (err) {
    console.error("[outreach/runner] best-effort inbox sync failed:", err);
  }
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsExactEmail(text: string, email: string): boolean {
  if (!text) return false;
  const pattern = new RegExp(
    `(?:^|[^a-z0-9._%+-])${escapeRegExp(email)}(?=$|[^a-z0-9.-])`,
    "i",
  );
  return pattern.test(text);
}

function resolveSenderBusinessName(tenantId: number): string {
  try {
    const profile = getBusinessProfileForTenant(tenantId);
    if (profile.businessName.trim()) return profile.businessName.trim();
  } catch {
    // Fall through to sender / default name.
  }
  try {
    const sender = getEmailSenderForTenant(tenantId);
    if (sender.fromName.trim()) return sender.fromName.trim();
  } catch {
    // Fall through to default name.
  }
  return "our team";
}

function collectTenantSelfEmails(tenantId: number): Set<string> {
  const selfEmails = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const norm = normalizeEmail(raw);
    if (norm) selfEmails.add(norm);
  };

  try {
    add(getGmailConnection(tenantId)?.email);
  } catch {
    // Gmail connection lookup is optional.
  }
  try {
    add(getImapConnection(tenantId)?.email);
  } catch {
    // IMAP connection lookup is optional.
  }
  try {
    const sender = getEmailSenderForTenant(tenantId);
    add(sender.fromEmail);
    add(sender.replyTo);
  } catch {
    // Sender config lookup is optional.
  }
  try {
    add(getBusinessProfileForTenant(tenantId).email);
  } catch {
    // Business profile lookup is optional.
  }

  return selfEmails;
}

function lookupSyncedThreadId(providerMessageIds: readonly string[]): string | null {
  if (providerMessageIds.length === 0) return null;
  const row = db
    .select({ gmailThreadId: schema.emailMessages.gmailThreadId })
    .from(schema.emailMessages)
    .where(
      and(
        inArray(schema.emailMessages.gmailMessageId, [...providerMessageIds]),
        isNotNull(schema.emailMessages.gmailThreadId),
      ),
    )
    .limit(1)
    .get();
  const tid = row?.gmailThreadId?.trim();
  return tid || null;
}

function buildFollowUpThreadContext(
  prospectId: number,
  currentStep: number,
): { gmailThread: SendOpts["gmailThread"] | undefined; priorThreadKey: string | null } {
  const priorSent = db
    .select({
      step: schema.outreachMessages.step,
      providerMessageId: schema.outreachMessages.providerMessageId,
      threadKey: schema.outreachMessages.threadKey,
    })
    .from(schema.outreachMessages)
    .where(
      and(
        eq(schema.outreachMessages.prospectId, prospectId),
        eq(schema.outreachMessages.status, "sent"),
        lt(schema.outreachMessages.step, currentStep),
      ),
    )
    .orderBy(asc(schema.outreachMessages.step))
    .all();

  if (priorSent.length === 0) {
    return { gmailThread: undefined, priorThreadKey: null };
  }

  const providerIds: string[] = [];
  const seenProviderIds = new Set<string>();
  for (const row of priorSent) {
    const id = row.providerMessageId?.trim();
    if (id && !seenProviderIds.has(id)) {
      seenProviderIds.add(id);
      providerIds.push(id);
    }
  }

  const syncedThreadId = lookupSyncedThreadId(providerIds);
  const firstSent = priorSent[0];
  const latestSent = priorSent[priorSent.length - 1];
  const priorThreadKey =
    syncedThreadId ??
    firstSent?.threadKey?.trim() ??
    latestSent?.threadKey?.trim() ??
    null;

  const rfcMessageIds = providerIds.filter((id) => isRfc5322MessageId(id));
  const inReplyTo = rfcMessageIds[rfcMessageIds.length - 1];
  const references =
    rfcMessageIds.length > 0
      ? rfcMessageIds.join(" ")
      : isRfc5322MessageId(priorThreadKey)
        ? priorThreadKey.trim()
        : undefined;
  const threadId =
    priorThreadKey &&
    !priorThreadKey.includes("@") &&
    !priorThreadKey.includes("<")
      ? priorThreadKey
      : undefined;

  if (!threadId && !inReplyTo && !references) {
    return { gmailThread: undefined, priorThreadKey };
  }

  return {
    gmailThread: {
      ...(threadId ? { threadId } : {}),
      ...(inReplyTo ? { inReplyTo } : {}),
      ...(references ? { references } : {}),
    },
    priorThreadKey,
  };
}

interface ProspectReplyInfo {
  id: number;
  email: string;
  earliestSentAt: number;
  replyWindowStartMs: number;
  threadKeys: Set<string>;
}

interface InboundEmailCandidate {
  id: number;
  gmailThreadId: string | null;
  fromEmail: string | null;
  subject: string | null;
  snippet: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  internalDate: Date | null;
}

interface MatchedReply {
  kind: "bounce" | "opt_out" | "human_reply";
  msg: InboundEmailCandidate;
  bodyText: string;
}

/**
 * Pass 1: Detect inbound email replies, bounces, and opt-outs for active
 * ("sending") prospects and recently completed ("sent" within 30 days) prospects.
 */
async function processOutreachReplies(
  tenantId: number,
  nowMs: number,
  opts?: { skipInboxSync?: boolean },
): Promise<number> {
  const completedCutoffMs = nowMs - COMPLETED_PROSPECT_REPLY_WINDOW_MS;
  const contacted = db
    .select({
      id: schema.outreachProspects.id,
      email: schema.outreachProspects.email,
      lastContactedAt: schema.outreachProspects.lastContactedAt,
    })
    .from(schema.outreachProspects)
    .where(
      and(
        or(
          eq(schema.outreachProspects.status, "sending"),
          and(
            eq(schema.outreachProspects.status, "sent"),
            gte(schema.outreachProspects.lastContactedAt, completedCutoffMs),
          ),
        ),
        isNotNull(schema.outreachProspects.email),
        isNotNull(schema.outreachProspects.lastContactedAt),
      ),
    )
    .orderBy(asc(schema.outreachProspects.id))
    .all();

  const prospectInfos: ProspectReplyInfo[] = [];
  const prospectInfoById = new Map<number, ProspectReplyInfo>();
  for (const row of contacted) {
    const normalizedEmail = normalizeEmail(row.email);
    if (!normalizedEmail || row.lastContactedAt == null) continue;
    const info: ProspectReplyInfo = {
      id: row.id,
      email: normalizedEmail,
      earliestSentAt: row.lastContactedAt,
      replyWindowStartMs: Math.floor(row.lastContactedAt / 1000) * 1000,
      threadKeys: new Set<string>(),
    };
    prospectInfos.push(info);
    prospectInfoById.set(info.id, info);
  }

  if (prospectInfos.length === 0) return 0;

  if (!opts?.skipInboxSync) {
    await maybeSyncOutreachInbox(tenantId, nowMs);
  }

  const prospectIds = prospectInfos.map((p) => p.id);
  const sentRows = db
    .select({
      prospectId: schema.outreachMessages.prospectId,
      sentAt: schema.outreachMessages.sentAt,
      providerMessageId: schema.outreachMessages.providerMessageId,
      threadKey: schema.outreachMessages.threadKey,
    })
    .from(schema.outreachMessages)
    .where(
      and(
        inArray(schema.outreachMessages.prospectId, prospectIds),
        eq(schema.outreachMessages.status, "sent"),
      ),
    )
    .all();

  const providerIdToProspectIds = new Map<string, number[]>();
  for (const row of sentRows) {
    const info = prospectInfoById.get(row.prospectId);
    if (!info) continue;
    if (row.sentAt != null && row.sentAt < info.earliestSentAt) {
      info.earliestSentAt = row.sentAt;
    }
    const tk = row.threadKey?.trim();
    if (tk) info.threadKeys.add(tk);
    const pid = row.providerMessageId?.trim();
    if (pid) {
      let list = providerIdToProspectIds.get(pid);
      if (!list) {
        list = [];
        providerIdToProspectIds.set(pid, list);
      }
      list.push(row.prospectId);
    }
  }

  if (providerIdToProspectIds.size > 0) {
    const syncedRows = db
      .select({
        gmailMessageId: schema.emailMessages.gmailMessageId,
        gmailThreadId: schema.emailMessages.gmailThreadId,
      })
      .from(schema.emailMessages)
      .where(
        and(
          inArray(schema.emailMessages.gmailMessageId, [
            ...providerIdToProspectIds.keys(),
          ]),
          isNotNull(schema.emailMessages.gmailThreadId),
        ),
      )
      .all();
    for (const sr of syncedRows) {
      const tk = sr.gmailThreadId?.trim();
      if (!tk) continue;
      const pids = providerIdToProspectIds.get(sr.gmailMessageId);
      if (!pids) continue;
      for (const pid of pids) {
        prospectInfoById.get(pid)?.threadKeys.add(tk);
      }
    }
  }

  let minEarliestSentAt = Infinity;
  const prospectsByEmail = new Map<string, ProspectReplyInfo[]>();
  const prospectsByThreadKey = new Map<string, ProspectReplyInfo[]>();

  for (const info of prospectInfos) {
    info.replyWindowStartMs = Math.floor(info.earliestSentAt / 1000) * 1000;
    if (info.earliestSentAt < minEarliestSentAt) {
      minEarliestSentAt = info.earliestSentAt;
    }
    let byEmail = prospectsByEmail.get(info.email);
    if (!byEmail) {
      byEmail = [];
      prospectsByEmail.set(info.email, byEmail);
    }
    byEmail.push(info);
    for (const tk of info.threadKeys) {
      let byThread = prospectsByThreadKey.get(tk);
      if (!byThread) {
        byThread = [];
        prospectsByThreadKey.set(tk, byThread);
      }
      byThread.push(info);
    }
  }

  const minReplyWindowStart = new Date(
    Math.floor(minEarliestSentAt / 1000) * 1000,
  );
  const inboundRows: InboundEmailCandidate[] = db
    .select({
      id: schema.emailMessages.id,
      gmailThreadId: schema.emailMessages.gmailThreadId,
      fromEmail: schema.emailMessages.fromEmail,
      subject: schema.emailMessages.subject,
      snippet: schema.emailMessages.snippet,
      bodyText: schema.emailMessages.bodyText,
      bodyHtml: schema.emailMessages.bodyHtml,
      internalDate: schema.emailMessages.internalDate,
    })
    .from(schema.emailMessages)
    .where(
      and(
        eq(schema.emailMessages.direction, "in"),
        gte(schema.emailMessages.internalDate, minReplyWindowStart),
      ),
    )
    .orderBy(desc(schema.emailMessages.internalDate), desc(schema.emailMessages.id))
    .all();

  if (inboundRows.length === 0) return 0;

  const selfEmails = collectTenantSelfEmails(tenantId);
  const matchedByProspectId = new Map<number, MatchedReply>();
  let unresolvedCount = prospectInfos.length;

  // Inspect candidate inbound rows newest-first in memory, skipping tenant
  // self-copies and OOO auto-replies so a later OOO never masks an actionable
  // human reply, opt-out, or bounce.
  for (const msg of inboundRows) {
    if (unresolvedCount <= 0) break;
    if (!msg.internalDate) continue;
    const rowTs = msg.internalDate.getTime();

    const normFrom = (msg.fromEmail ?? "").trim().toLowerCase();
    const normalizedSender = normalizeEmail(normFrom);
    if (
      (normFrom && selfEmails.has(normFrom)) ||
      (normalizedSender && selfEmails.has(normalizedSender))
    ) {
      continue;
    }

    const directProspects = new Set<ProspectReplyInfo>();
    const addEligibleDirect = (candidates: ProspectReplyInfo[] | undefined) => {
      if (!candidates) return;
      for (const p of candidates) {
        if (!matchedByProspectId.has(p.id) && rowTs >= p.replyWindowStartMs) {
          directProspects.add(p);
        }
      }
    };

    if (normFrom) addEligibleDirect(prospectsByEmail.get(normFrom));
    if (normalizedSender && normalizedSender !== normFrom) {
      addEligibleDirect(prospectsByEmail.get(normalizedSender));
    }
    const threadKey = msg.gmailThreadId?.trim();
    if (threadKey) addEligibleDirect(prospectsByThreadKey.get(threadKey));

    let cachedHtmlPlain: string | undefined;
    const getHtmlPlain = (): string => {
      if (cachedHtmlPlain === undefined) {
        cachedHtmlPlain = msg.bodyHtml ? stripHtmlToText(msg.bodyHtml) : "";
      }
      return cachedHtmlPlain;
    };

    let cachedBodyText: string | undefined;
    const getBodyText = (): string => {
      if (cachedBodyText === undefined) {
        if (msg.bodyText && msg.bodyText.trim()) {
          cachedBodyText = msg.bodyText;
        } else {
          const htmlPlain = getHtmlPlain();
          cachedBodyText = htmlPlain || (msg.snippet ?? "");
        }
      }
      return cachedBodyText;
    };

    let cachedKind: "bounce" | "ooo" | "opt_out" | "human_reply" | undefined;
    const getKind = () => {
      if (cachedKind === undefined) {
        cachedKind = classifyInboundReply({
          fromEmail: msg.fromEmail ?? "",
          subject: msg.subject ?? "",
          bodyText: getBodyText(),
          isAutoReplyFlag: isAutoReply(null, msg.subject),
        });
      }
      return cachedKind;
    };

    if (directProspects.size > 0) {
      const kind = getKind();
      if (kind !== "ooo") {
        const bodyText = getBodyText();
        for (const p of directProspects) {
          if (!matchedByProspectId.has(p.id)) {
            matchedByProspectId.set(p.id, { kind, msg, bodyText });
            unresolvedCount--;
          }
        }
      }
    }

    // For non-direct / non-thread bounce DSNs, classify first and only scan
    // contacted prospect emails against confirmed bounce rows.
    if (unresolvedCount > 0 && getKind() === "bounce") {
      const bodyText = getBodyText();
      const haystack = `${msg.subject ?? ""}\n${msg.bodyText ?? ""}\n${getHtmlPlain()}\n${msg.snippet ?? ""}`;
      for (const info of prospectInfos) {
        if (matchedByProspectId.has(info.id)) continue;
        if (rowTs < info.replyWindowStartMs) continue;
        if (mentionsExactEmail(haystack, info.email)) {
          matchedByProspectId.set(info.id, { kind: "bounce", msg, bodyText });
          unresolvedCount--;
        }
      }
    }
  }

  let repliesHandled = 0;

  for (const info of prospectInfos) {
    const match = matchedByProspectId.get(info.id);
    if (!match) continue;

    // Re-read live state so corporate-domain suppression triggered by an earlier
    // prospect in this loop immediately skips sibling prospects at the same firm.
    const prospect = getOutreachProspect(info.id);
    if (
      !prospect ||
      (prospect.status !== "sending" && prospect.status !== "sent") ||
      prospect.lastContactedAt == null
    ) {
      continue;
    }

    const prospectEmail = normalizeEmail(prospect.email);
    if (!prospectEmail || prospectEmail !== info.email) continue;

    const { kind, msg, bodyText } = match;

    if (kind === "bounce") {
      cancelPendingProspectMessages(prospect.id, "Recipient email bounced.");
      addSuppression(
        {
          email: prospectEmail,
          reason: "bounced",
          sourceProspectId: prospect.id,
        },
        nowMs,
      );
      updateOutreachProspect(prospect.id, { status: "bounced" });
      repliesHandled++;
      continue;
    }

    if (kind === "opt_out") {
      cancelPendingProspectMessages(
        prospect.id,
        "Recipient opted out via email reply.",
      );
      addSuppression(
        {
          email: prospectEmail,
          reason: "replied_no",
          sourceProspectId: prospect.id,
        },
        nowMs,
      );
      updateOutreachProspect(prospect.id, { status: "unsubscribed" });
      repliesHandled++;
      continue;
    }

    // kind === "human_reply"
    const replyAtMs = msg.internalDate ? msg.internalDate.getTime() : nowMs;
    cancelPendingProspectMessages(prospect.id, "Recipient replied.");
    updateOutreachProspect(prospect.id, {
      status: "replied",
      repliedAt: replyAtMs,
    });
    const replySnippet = extractReplySnippet(msg.snippet, bodyText);
    const promo = await promoteProspectToCrm(prospect.id, {
      reason: "email_reply",
      replySnippet,
      actor: "automation",
    });
    if (!promo.ok) {
      console.error(
        `[outreach/runner] promoteProspectToCrm(${prospect.id}) failed: ${promo.error}`,
      );
    }
    repliesHandled++;
  }

  return repliesHandled;
}

/**
 * Pass 2: Send at most one due queued outreach email per active campaign per tick,
 * respecting Europe/Dublin weekday business hours, per-campaign daily caps,
 * tenant hard daily cap, 10-minute spacing, live suppression checks, and
 * auto-pause after repeated consecutive send failures.
 */
async function dispatchDueOutreachMessages(
  tenantId: number,
  nowMs: number,
  opts?: OutreachTickOptions,
): Promise<{ sent: number; pausedCampaigns: number }> {
  if (!isWithinBusinessSendWindow(nowMs)) {
    return { sent: 0, pausedCampaigns: 0 };
  }

  let sentTodayTenant = countSentTodayForTenant(nowMs);
  if (sentTodayTenant >= OUTREACH_HARD_DAILY_CAP) {
    return { sent: 0, pausedCampaigns: 0 };
  }

  if (!opts?.send && !isEmailConfiguredForTenant(tenantId)) {
    return { sent: 0, pausedCampaigns: 0 };
  }

  const activeCampaigns = db
    .select()
    .from(schema.outreachCampaigns)
    .where(eq(schema.outreachCampaigns.status, "active"))
    .orderBy(asc(schema.outreachCampaigns.id))
    .all();

  if (activeCampaigns.length === 0) {
    return { sent: 0, pausedCampaigns: 0 };
  }

  const sendFn: SendEmailFn = opts?.send ?? sendEmailForTenant;
  const baseUrl = (opts?.baseUrl?.trim() || getAppBaseUrl()).replace(/\/+$/, "");
  const businessName = resolveSenderBusinessName(tenantId);

  let sent = 0;
  let pausedCampaigns = 0;

  for (const campaign of activeCampaigns) {
    if (sentTodayTenant >= OUTREACH_HARD_DAILY_CAP) break;

    const effectiveCap = Math.min(campaign.dailySendCap, OUTREACH_HARD_DAILY_CAP);
    if (countSentTodayForCampaign(campaign.id, nowMs) >= effectiveCap) {
      continue;
    }

    const lastSentAt = lastSentAtForCampaign(campaign.id);
    if (lastSentAt !== null && nowMs - lastSentAt < OUTREACH_SPACING_MS) {
      continue;
    }

    const dueMessages = db
      .select()
      .from(schema.outreachMessages)
      .where(
        and(
          eq(schema.outreachMessages.campaignId, campaign.id),
          eq(schema.outreachMessages.status, "queued"),
          or(
            isNull(schema.outreachMessages.scheduledFor),
            lte(schema.outreachMessages.scheduledFor, nowMs),
          ),
        ),
      )
      .orderBy(
        sql`coalesce(${schema.outreachMessages.scheduledFor}, ${schema.outreachMessages.createdAt}) asc`,
        asc(schema.outreachMessages.id),
      )
      .all();

    if (dueMessages.length === 0) continue;

    for (const msg of dueMessages) {
      const prospect = getOutreachProspect(msg.prospectId);
      if (!prospect) {
        db.update(schema.outreachMessages)
          .set({
            status: "cancelled",
            scheduledFor: null,
            error: "Prospect no longer exists.",
            updatedAt: nowMs,
          })
          .where(eq(schema.outreachMessages.id, msg.id))
          .run();
        continue;
      }

      const email = normalizeEmail(prospect.email);
      if (!email) {
        cancelPendingProspectMessages(
          prospect.id,
          "Prospect has no valid email address.",
        );
        continue;
      }

      if (isSuppressed(email, prospect.websiteDomain)) {
        cancelPendingProspectMessages(
          prospect.id,
          "Recipient email or domain is suppressed.",
        );
        if (
          prospect.status !== "bounced" &&
          prospect.status !== "unsubscribed" &&
          prospect.status !== "replied" &&
          prospect.status !== "promoted"
        ) {
          updateOutreachProspect(prospect.id, { status: "unsubscribed" });
        }
        continue;
      }

      if (INELIGIBLE_CANCEL_PROSPECT_STATUSES.has(prospect.status)) {
        cancelPendingProspectMessages(
          prospect.id,
          `Prospect is in status "${prospect.status}".`,
        );
        continue;
      }

      if (!ELIGIBLE_SEND_PROSPECT_STATUSES.has(prospect.status)) {
        continue;
      }

      const token = signOutreachUnsubscribeToken({
        tenantId,
        prospectId: prospect.id,
        email,
      });
      const unsubscribeUrl = token
        ? `${baseUrl}/api/outreach/unsubscribe?token=${encodeURIComponent(token)}`
        : null;

      const { text, html } = renderOutreachEmail({
        bodyText: msg.bodyText,
        businessName,
        unsubscribeUrl,
      });

      const { gmailThread, priorThreadKey } =
        msg.step > 1
          ? buildFollowUpThreadContext(prospect.id, msg.step)
          : { gmailThread: undefined, priorThreadKey: null };

      let res: OutreachSendResult;
      try {
        res = await sendFn(tenantId, {
          to: email,
          subject: msg.subject,
          html,
          text,
          ...(gmailThread ? { gmailThread } : {}),
        });
      } catch (err) {
        res = {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      if (res.ok) {
        const providerMessageId = res.id?.trim() || null;
        const explicitThreadId = res.threadId?.trim() || null;
        const syncedThreadId =
          !explicitThreadId && providerMessageId
            ? lookupSyncedThreadId([providerMessageId])
            : null;
        const threadKey =
          explicitThreadId ?? syncedThreadId ?? priorThreadKey ?? null;

        markMessageSent(msg.id, {
          sentAtMs: nowMs,
          providerMessageId,
          threadKey,
        });
        updateOutreachCampaign(campaign.id, {
          consecutiveFailures: 0,
          pauseReason: null,
        });

        // Re-read live prospect state after the async send so a mid-flight
        // unsubscribe, reply, bounce, skip, or promotion is never clobbered.
        const freshProspect = getOutreachProspect(prospect.id);
        if (freshProspect) {
          const freshEmail = normalizeEmail(freshProspect.email) ?? email;
          const nowSuppressed = isSuppressed(
            freshEmail,
            freshProspect.websiteDomain,
          );
          const stillEligible =
            ELIGIBLE_SEND_PROSPECT_STATUSES.has(freshProspect.status) &&
            !nowSuppressed;

          if (stillEligible) {
            const nextPromoted = promoteNextFollowUp(
              prospect.id,
              msg.step,
              nowMs,
              campaign.followUpGapDays,
            );
            updateOutreachProspect(prospect.id, {
              lastContactedAt: nowMs,
              status: nextPromoted ? "sending" : "sent",
            });
          } else {
            if (nowSuppressed) {
              cancelPendingProspectMessages(
                prospect.id,
                "Recipient email or domain is suppressed.",
              );
            }
            updateOutreachProspect(prospect.id, {
              lastContactedAt: nowMs,
              ...(nowSuppressed &&
              ELIGIBLE_SEND_PROSPECT_STATUSES.has(freshProspect.status)
                ? { status: "unsubscribed" as const }
                : {}),
            });
          }
        }

        sent++;
        sentTodayTenant++;
      } else {
        const errMsg = res.error?.trim() || "Repeated send failures";
        markMessageFailed(msg.id, errMsg, nowMs);
        const nextFailures = (campaign.consecutiveFailures ?? 0) + 1;
        if (nextFailures >= OUTREACH_MAX_CONSECUTIVE_FAILURES) {
          updateOutreachCampaign(campaign.id, {
            consecutiveFailures: nextFailures,
            status: "paused",
            pauseReason: errMsg,
          });
          pausedCampaigns++;
        } else {
          updateOutreachCampaign(campaign.id, {
            consecutiveFailures: nextFailures,
          });
        }
      }

      // Strictly at most one send attempt per active campaign per tick.
      break;
    }
  }

  return { sent, pausedCampaigns };
}

/**
 * Run one corporate outreach tick for a tenant:
 *   1. Scan inbound email_messages for replies, bounces, and opt-outs.
 *   2. Dispatch at most one paced weekday email per active campaign when due.
 */
export async function runOutreachTickForTenant(
  tenantId: number,
  opts?: OutreachTickOptions,
): Promise<OutreachTickResult> {
  if (inFlightTenants.has(tenantId)) {
    return { repliesHandled: 0, sent: 0, pausedCampaigns: 0 };
  }
  inFlightTenants.add(tenantId);
  try {
    const nowMs = opts?.nowMs ?? Date.now();
    return await runWithTenant(tenantId, async () => {
      const repliesHandled = await processOutreachReplies(tenantId, nowMs, {
        skipInboxSync: Boolean(opts?.send),
      });
      const { sent, pausedCampaigns } = await dispatchDueOutreachMessages(
        tenantId,
        nowMs,
        opts,
      );
      return { repliesHandled, sent, pausedCampaigns };
    });
  } finally {
    inFlightTenants.delete(tenantId);
  }
}
