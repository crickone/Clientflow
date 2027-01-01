import "server-only";

import { eq } from "drizzle-orm";

import { controlDb } from "@/lib/db/control";
import { getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { fillMissingDmNamesIfStale } from "@/lib/social/dm";
import { tenants } from "@/lib/db/schema";
import { getAppBaseUrl } from "@/lib/appUrl";
import { dispatchDueEmailCampaigns } from "@/lib/marketing/schedule";
import { dispatchDueScheduledPosts, failStuckPosts } from "@/lib/social/schedule";
import { dispatchDueAutomationQueue } from "@/lib/automations/nurture";
import { dispatchDueWorkflowRuns } from "@/lib/workflows/engine";
import { publishDueScheduledPosts } from "@/lib/cms/blog";
import { syncGoogleReviewsIfStale } from "@/lib/google/business";
import { syncEmailInboxIfStale } from "@/lib/email/autoSync";
import { syncInBodyIfStale } from "@/lib/inbody/scans";
import { sweepLegacyUploads } from "@/lib/video/uploadSweep";
import { listTenants } from "@/lib/tenants";
import { dispatchDueBroadcasts } from "@/lib/whatsappBroadcasts";
import { dispatchReminders } from "@/lib/reminders";
import { dispatchAppointmentReminders } from "@/lib/appointments/notifications";
import { dispatchMissedClassRecovery } from "@/lib/classes/missedRecovery";
import { syncWearablesIfStale } from "@/lib/wearables/store";
import { scoreLeadsIfDue } from "@/lib/leadScore";
import { processDueLeads } from "@/lib/facebook/leadQueue";
import { checkMetaCountsIfDue, processDueCapiEvents } from "@/lib/facebook/capi";
import { resealAllSecrets } from "@/lib/security/resealSecrets";
import { dispatchDueVoucherGifts } from "@/lib/vouchers/deliver";
import { dispatchMorningBriefIfDue } from "@/lib/adonis/morningBriefDelivery";
import { runProactiveScanIfDue } from "@/lib/adonis/proactiveEngine";
import { runProactiveAttributionIfDue } from "@/lib/adonis/proactiveAttribution";
import { dispatchDueCustomRoutines } from "@/lib/adonis/customRoutinesRunner";
import { autoCompleteDueAppointments } from "@/lib/appointments/complete";
import { completeExpiredCampaigns } from "@/lib/campaigns/store";
import { runOutreachTickForTenant } from "@/lib/outreach/runner";
import { dispatchDueCallReminders } from "@/lib/calls/calendarSync";
import { runWithConcurrency } from "@/lib/jobs/queueModel";

/**
 * The dispatch ticker: everything that was booked for a time, sent when that
 * time comes.
 *
 *   - email campaigns with a scheduled send (lib/marketing/schedule.ts)
 *   - social posts booked for a slot (lib/social/schedule.ts)
 *   - blog posts scheduled to go live (lib/cms/blog.ts)
 *   - the campaign nurture sequence's delayed messages (lib/automations/nurture.ts)
 *   - gift vouchers bought for a date, emailed at 09:00 Irish time (lib/vouchers/deliver.ts)
 *
 * A minute-granularity loop of its own, like the voice dialler and unlike
 * the daily scheduler: a post booked for 9:00 that goes at 9:30 is late in a
 * way an operator notices. One process runs every tenant (Railway keeps
 * this app up as one `next start`), so the loop walks the active tenants
 * and enters each one's scope before touching its data -- the same shape as
 * lib/voice/runner.ts, and self-started the same way from the root layout.
 *
 * Boring by construction: one tenant at a time, one tick at a time (a slow
 * tick simply delays the next), every tenant's failure caught so it cannot
 * take the others down with it.
 */
let started = false;
let running = false;
const TICK_MS = 60_000;

export interface DispatchSummary {
  tenants: number;
  emailsStarted: number;
  postsPublished: number;
  blogsPublished: number;
  nurtureSent: number;
  vouchersSent: number;
}

/**
 * One tenant's whole dispatch pass. Exported so a test can drive a single
 * scratch tenant: runDispatchOnce walks every active business, which in a
 * development control plane means the real ones, and that is neither fast
 * nor something a test should touch.
 */
export async function runDispatchForTenant(
  tenantId: number,
  baseUrl: string = getAppBaseUrl(),
): Promise<DispatchSummary> {
  const summary = emptySummary();
  summary.tenants = 1;
  await runTenant(tenantId, baseUrl, summary);
  // Scheduled Adonis video calls: send 15-minute reminders with the join link.
  try {
    await dispatchDueCallReminders(baseUrl);
  } catch (err) {
    console.error("[dispatch] scheduled call reminders failed:", err);
  }
  return summary;
}

function emptySummary(): DispatchSummary {
  return { tenants: 0, emailsStarted: 0, postsPublished: 0, blogsPublished: 0, nurtureSent: 0, vouchersSent: 0 };
}

async function runTenant(tenantId: number, baseUrl: string, summary: DispatchSummary): Promise<void> {
  await runWithTenant(tenantId, async () => {
    try {
      summary.emailsStarted += await dispatchDueEmailCampaigns(tenantId, baseUrl);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} email campaigns failed:`, err);
    }
    // A post left in "posting" by a restart mid-post fails with a reason instead of sitting there.
    try {
      failStuckPosts(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} stuck posts failed:`, err);
    }
    try {
      summary.postsPublished += await dispatchDueScheduledPosts(tenantId, baseUrl);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} scheduled posts failed:`, err);
    }
    // New Google reviews, at most every half hour per tenant (a no-op for a
    // tenant without a Google listing).
    await syncGoogleReviewsIfStale(tenantId, 15_000).catch(() => undefined);
    // Inbound emails (Gmail or IMAP), at most every 3 minutes per tenant (a
    // fast no-op when neither is connected).
    await syncEmailInboxIfStale(tenantId, { timeoutMs: 20_000, days: 7, max: 25 }).catch(() => undefined);
    // InBody scans the webhook missed, and results still waiting, at most
    // hourly (a no-op for a tenant without an InBody connection).
    await syncInBodyIfStale(tenantId).catch((err) => console.error(`[dispatch] tenant ${tenantId} inbody sync failed:`, err));
    // Scheduled blog posts. The machinery has existed since the schema
    // gained publishState "scheduled", but the only caller was the DAILY
    // scheduler, which runs once a day and not before 08:00 UTC — so a post
    // booked for 9am typically went live the following morning, because at
    // 08:00 it was not yet due and there was no later pass that day. The
    // same lateness this ticker was built to fix for emails and social.
    // Tenant-explicit db (not the request-scoped proxy) exactly as the daily
    // path does it, and idempotent, so the daily backstop remains harmless.
    try {
      summary.blogsPublished += publishDueScheduledPosts(getTenantDbById(tenantId), Date.now());
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} scheduled blog posts failed:`, err);
    }
    try {
      summary.nurtureSent += await dispatchDueAutomationQueue(tenantId, Date.now(), baseUrl);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} nurture queue failed:`, err);
    }
    try {
      await dispatchDueWorkflowRuns(tenantId, Date.now(), baseUrl);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} workflows failed:`, err);
    }
    // Gift vouchers bought for a date: emailed at 09:00 Irish time that day.
    // Not gated on the store flag, so a voucher already paid for is still
    // delivered if the store is later switched off.
    try {
      summary.vouchersSent += await dispatchDueVoucherGifts(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} voucher gifts failed:`, err);
    }
    // Members' wearables: each connection pulled at most hourly (Garmin pushes instead).
    await syncWearablesIfStale(tenantId).catch((err) => console.error(`[dispatch] tenant ${tenantId} wearables failed:`, err));
    // Member reminders by push notification: classes, check-ins, habits
    // (a no-op until a member turns notifications on).
    try {
      await dispatchReminders(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} reminders failed:`, err);
    }
    // 1-to-1 clinic appointment reminders (24h & 2h before via WhatsApp/email).
    try {
      await dispatchAppointmentReminders(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} appointment reminders failed:`, err);
    }
    // Auto-recovery on missed classes: ~2h after a no-show, offer the next open
    // same-day or next-day class via a friendly 1-tap rebook link.
    try {
      await dispatchMissedClassRecovery(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} missed-class recovery failed:`, err);
    }
    // WhatsApp broadcasts: a few messages a minute, daytime only (a no-op
    // without a broadcast in flight).
    try {
      await dispatchDueBroadcasts(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} whatsapp broadcasts failed:`, err);
    }
    // Messenger leads that arrived without a name: look it up again, at most
    // every six hours (a no-op once every lead has one).
    try {
      await fillMissingDmNamesIfStale(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} dm names failed:`, err);
    }
    // Lead scores from Jev: new or changed leads, and a daily refresh (a no-op
    // without AI_GATEWAY_API_KEY).
    try {
      await scoreLeadsIfDue(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} lead scores failed:`, err);
    }
    // Auto-complete past scheduled/confirmed appointments 15 minutes after
    // their end time so package credits deduct automatically unless staff
    // marks them No-show or Cancelled.
    try {
      await autoCompleteDueAppointments(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} auto-complete appointments failed:`, err);
    }
    // Auto-complete active marketing campaigns once their ends_on date has
    // passed in Europe/Dublin time (a fast no-op when none have ended).
    try {
      completeExpiredCampaigns();
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} auto-complete campaigns failed:`, err);
    }
    // Corporate outreach: check inbound email replies/bounces and send at most
    // one paced weekday email per active outreach campaign when due.
    try {
      await runOutreachTickForTenant(tenantId, { baseUrl });
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} corporate outreach failed:`, err);
    }
    // Scheduled Morning Operations Brief to the owner's WhatsApp (a no-op unless
    // enabled in Autonomy Policy with morningBriefPhone configured).
    try {
      await dispatchMorningBriefIfDue(tenantId, baseUrl);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} morning brief failed:`, err);
    }
    // Phase A 24/7 Proactive Operator: 15-min deterministic-first scan across
    // open slots, at-risk members, quiet leads, Google reviews, and Meta ads,
    // plus hourly strict 7-day DB revenue attribution.
    try {
      await runProactiveScanIfDue(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} proactive scan failed:`, err);
    }
    try {
      runProactiveAttributionIfDue(tenantId);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} proactive attribution failed:`, err);
    }
    // Phase D: Owner-defined custom plain-English scheduled routines (a fast
    // no-op when none are configured or due).
    try {
      await dispatchDueCustomRoutines(tenantId, baseUrl);
    } catch (err) {
      console.error(`[dispatch] tenant ${tenantId} custom routines failed:`, err);
    }
  });
}

/** One pass over every active tenant. Exported so a cron route or a test can drive it. */
export async function runDispatchOnce(): Promise<DispatchSummary> {
  const summary = emptySummary();
  const baseUrl = getAppBaseUrl();
  const active = controlDb.select({ id: tenants.id }).from(tenants).where(eq(tenants.isActive, true)).all();
  const TENANT_CONCURRENCY = 4;
  await runWithConcurrency(active, TENANT_CONCURRENCY, async (t) => {
    summary.tenants++;
    try {
      await runTenant(t.id, baseUrl, summary);
    } catch (err) {
      console.error(`[dispatch] tenant ${t.id} failed (retrying next tick):`, err);
    }
  });
  // Facebook lead ads whose first fetch failed. Not per tenant: the queue is
  // control-plane, since a lead's business is only known once its Page is.
  try {
    await processDueLeads();
  } catch (err) {
    console.error("[dispatch] facebook lead retries failed:", err);
  }
  // Meta Conversions API events (leads, purchases, conversion leads).
  try {
    await processDueCapiEvents();
  } catch (err) {
    console.error("[dispatch] conversions api send failed:", err);
  }
  // Once a day per Pixel: are Meta's own counts showing the events we send?
  try {
    await checkMetaCountsIfDue();
  } catch (err) {
    console.error("[dispatch] meta count check failed:", err);
  }
  // Scheduled Adonis video calls: send 15-minute reminders with the join link.
  try {
    await dispatchDueCallReminders(baseUrl);
  } catch (err) {
    console.error("[dispatch] scheduled call reminders failed:", err);
  }
  return summary;
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runDispatchOnce();
  } catch (err) {
    console.error("[dispatch] tick failed:", err);
  } finally {
    running = false;
  }
}

export function startDispatchTicker(): void {
  const g = globalThis as { __adonisDispatchTicker?: boolean };
  if (started || g.__adonisDispatchTicker) return;
  started = true;
  g.__adonisDispatchTicker = true;
  // A short delay after boot so the DBs are open and migrations have run,
  // then every minute.
  //
  // Both timers are unref'd: a pending timer otherwise keeps the Node event
  // loop alive by itself, and this module starts one the moment it is
  // imported. Under `next start` that is invisible, because the HTTP server
  // holds the process open anyway and unref'd timers still fire on schedule.
  // It matters everywhere else: a script or a test that imports anything from
  // this file would never exit, which is exactly what happened when a test
  // first reached for runDispatchForTenant.
  setTimeout(() => void tick(), 75_000).unref();
  // An EMAIL_TOKEN_SECRET rotation in progress: re-encrypt what is still under
  // the previous key (lib/security/resealSecrets.ts). A no-op otherwise.
  if (process.env.EMAIL_TOKEN_SECRET_PREVIOUS) {
    setTimeout(() => {
      try {
        resealAllSecrets();
      } catch (err) {
        console.error("[security] reseal failed:", err);
      }
    }, 60_000).unref();
  }
  // Once per process: move any video files still in the old shared uploads
  // folders into their tenants' own (lib/video/uploadPaths). Idempotent.
  setTimeout(() => {
    try {
      const moved = sweepLegacyUploads(listTenants().map((t) => t.id));
      if (moved) console.log(`[uploads] moved ${moved} file(s) into tenant folders`);
    } catch (err) {
      console.error("[uploads] sweep failed:", err);
    }
  }, 45_000).unref();
  setInterval(() => void tick(), TICK_MS).unref();
}

if (process.env.NEXT_PHASE !== "phase-production-build") {
  startDispatchTicker();
}
