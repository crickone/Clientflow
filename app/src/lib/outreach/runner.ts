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
import { getGmailConnection } from "@/lib/gmail";
import { getImapConnection } from "@/lib/imapEmail";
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

function extractReplyText(row: {
  bodyText: string | null;
  bodyHtml: string | null;
  snippet: string | null;
}): string {
  if (row.bodyText && row.bodyText.trim()) return row.bodyText;
  if (row.bodyHtml && row.bodyHtml.trim()) return stripHtmlToText(row.bodyHtml);
  return row.snippet ?? "";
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

  const inReplyTo =
    latestSent?.providerMessageId?.trim() ||
    firstSent?.providerMessageId?.trim() ||
    undefined;
  const references =
    providerIds.length > 0
      ? providerIds.join(" ")
      : (priorThreadKey ?? undefined);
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

/**
 * Pass 1: Detect inbound email replies, bounces, and opt-outs for prospects
 * currently in "sending" or "sent" status.
 */
async function processOutreachReplies(
  tenantId: number,
  nowMs: number,
): Promise<number> {
  const contacted = db
    .select({ id: schema.outreachProspects.id })
    .from(schema.outreachProspects)
    .where(
      and(
        inArray(schema.outreachProspects.status, ["sending", "sent"]),
        isNotNull(schema.outreachProspects.email),
        isNotNull(schema.outreachProspects.lastContactedAt),
      ),
    )
    .orderBy(asc(schema.outreachProspects.id))
    .all();

  if (contacted.length === 0) return 0;

  const selfEmails = collectTenantSelfEmails(tenantId);
  let repliesHandled = 0;

  for (const stub of contacted) {
    // Re-read live state so corporate-domain suppression triggered by an earlier
    // prospect in this loop immediately skips sibling prospects at the same firm.
    const prospect = getOutreachProspect(stub.id);
    if (
      !prospect ||
      (prospect.status !== "sending" && prospect.status !== "sent") ||
      prospect.lastContactedAt == null
    ) {
      continue;
    }

    const prospectEmail = normalizeEmail(prospect.email);
    if (!prospectEmail) continue;

    const sentRows = db
      .select({
        sentAt: schema.outreachMessages.sentAt,
        providerMessageId: schema.outreachMessages.providerMessageId,
        threadKey: schema.outreachMessages.threadKey,
      })
      .from(schema.outreachMessages)
      .where(
        and(
          eq(schema.outreachMessages.prospectId, prospect.id),
          eq(schema.outreachMessages.status, "sent"),
        ),
      )
      .all();

    let earliestSentAt = prospect.lastContactedAt;
    const threadKeySet = new Set<string>();
    const sentProviderIds: string[] = [];
    for (const row of sentRows) {
      if (row.sentAt != null && row.sentAt < earliestSentAt) {
        earliestSentAt = row.sentAt;
      }
      const tk = row.threadKey?.trim();
      if (tk) threadKeySet.add(tk);
      const pid = row.providerMessageId?.trim();
      if (pid) sentProviderIds.push(pid);
    }

    if (sentProviderIds.length > 0) {
      const syncedRows = db
        .select({ gmailThreadId: schema.emailMessages.gmailThreadId })
        .from(schema.emailMessages)
        .where(
          and(
            inArray(schema.emailMessages.gmailMessageId, sentProviderIds),
            isNotNull(schema.emailMessages.gmailThreadId),
          ),
        )
        .all();
      for (const sr of syncedRows) {
        const tk = sr.gmailThreadId?.trim();
        if (tk) threadKeySet.add(tk);
      }
    }

    const replyWindowStart = new Date(Math.floor(earliestSentAt / 1000) * 1000);
    const threadKeys = [...threadKeySet];
    const emailLike = `%${prospectEmail}%`;

    const matchConditions = [
      eq(sql`lower(trim(${schema.emailMessages.fromEmail}))`, prospectEmail),
      and(
        or(
          sql`lower(coalesce(${schema.emailMessages.fromEmail}, '')) like '%mailer-daemon%'`,
          sql`lower(coalesce(${schema.emailMessages.fromEmail}, '')) like '%postmaster%'`,
          sql`lower(coalesce(${schema.emailMessages.subject}, '')) like '%undeliverable%'`,
          sql`lower(coalesce(${schema.emailMessages.subject}, '')) like '%delivery status notification%'`,
          sql`lower(coalesce(${schema.emailMessages.subject}, '')) like '%delivery has failed%'`,
          sql`lower(coalesce(${schema.emailMessages.subject}, '')) like '%mail delivery failed%'`,
          sql`lower(coalesce(${schema.emailMessages.subject}, '')) like '%returned mail%'`,
        ),
        or(
          sql`lower(coalesce(${schema.emailMessages.bodyText}, '')) like ${emailLike}`,
          sql`lower(coalesce(${schema.emailMessages.bodyHtml}, '')) like ${emailLike}`,
          sql`lower(coalesce(${schema.emailMessages.snippet}, '')) like ${emailLike}`,
          sql`lower(coalesce(${schema.emailMessages.subject}, '')) like ${emailLike}`,
        ),
      ),
    ];
    if (threadKeys.length > 0) {
      matchConditions.push(inArray(schema.emailMessages.gmailThreadId, threadKeys));
    }

    const inboundRows = db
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
          gte(schema.emailMessages.internalDate, replyWindowStart),
          or(...matchConditions),
        ),
      )
      .orderBy(desc(schema.emailMessages.internalDate), desc(schema.emailMessages.id))
      .all();

    if (inboundRows.length === 0) continue;

    // Inspect newest-first, skipping tenant self-copies and OOO auto-replies so
    // a later OOO never masks an actionable human reply, opt-out, or bounce.
    for (const msg of inboundRows) {
      const normFrom = (msg.fromEmail ?? "").trim().toLowerCase();
      const normalizedSender = normalizeEmail(normFrom);
      if (
        (normFrom && selfEmails.has(normFrom)) ||
        (normalizedSender && selfEmails.has(normalizedSender))
      ) {
        continue;
      }

      const directFromMatch = normFrom === prospectEmail;
      const directThreadMatch =
        msg.gmailThreadId != null && threadKeySet.has(msg.gmailThreadId.trim());
      const bodyText = extractReplyText(msg);

      if (!directFromMatch && !directThreadMatch) {
        const htmlPlain = msg.bodyHtml ? stripHtmlToText(msg.bodyHtml) : "";
        const haystack = `${msg.subject ?? ""}\n${msg.bodyText ?? ""}\n${htmlPlain}\n${msg.snippet ?? ""}`;
        if (!mentionsExactEmail(haystack, prospectEmail)) {
          continue;
        }
      }

      const kind = classifyInboundReply({
        fromEmail: msg.fromEmail ?? "",
        subject: msg.subject ?? "",
        bodyText,
        isAutoReplyFlag: isAutoReply(null, msg.subject),
      });

      if (!directFromMatch && !directThreadMatch && kind !== "bounce") {
        continue;
      }

      if (kind === "ooo") {
        continue;
      }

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
        break;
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
        break;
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
      break;
    }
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
      const repliesHandled = await processOutreachReplies(tenantId, nowMs);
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
