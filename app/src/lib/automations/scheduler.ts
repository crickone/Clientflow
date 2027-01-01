import "server-only";

import { and, asc, eq, gte, ne } from "drizzle-orm";

import { claimDailyRun, controlDb, getCronState, isWeeklyDue, resetDailyClaim, setCronState } from "@/lib/db/control";
import { purgeOldVisitorHashes } from "@/lib/analytics/pageViews";
import { checkpointAllOpenConnections, getTenantDbById, runWithTenant } from "@/lib/db/tenant";
import { isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";
import { syncWhatsAppContacts } from "@/lib/whatsapp/contactsSync";
import { hasSocialConnection, recordFollowerSnapshot } from "@/lib/social/metrics";
import { automationLog, automationMessages, automationTriggers, clients, tenants } from "@/lib/db/schema";
import { applyShortcodes, DEFAULT_MESSAGES, isMessageLive, type Channel } from "@/lib/automationModel";
import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { listAllExercisesForBackfill, selectExercisesNeedingVideo, setExerciseVideoUrl } from "@/lib/exerciseLibrary";
import { getThemeForTenant } from "@/lib/settings";
import { seedMarketingSite } from "@/lib/cms/seedMarketingSite";
import { syncBundledSites } from "@/lib/cms/syncBundledSite";
import { renderEmailShell, sendEmailForTenant, textToParagraphs } from "@/lib/email";
import { searchExerciseVideoDetailed } from "@/lib/youtube";
import { publishDueScheduledPosts } from "@/lib/cms/blog";
import { dispatchDueVoucherGifts } from "@/lib/vouchers/deliver";
import { runBillingForDate } from "@/lib/billing/engine";
import { dublinToday } from "@/lib/billing/dates";
import { placesConfigured } from "@/lib/research/places";
import { refreshTenant } from "@/lib/research/refresh";
import { runDuePurges } from "@/lib/platform/lifecycle";
import { recordJobRun } from "@/lib/platform/jobRuns";
import { emitWorkflowEvent } from "@/lib/workflows/events";
import { isHandledByWorkflow } from "@/lib/workflows/store";
import { workflowRuns, workflows } from "@/lib/db/schema";

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** MM-DD values that count as "today" for birthdays (UTC). Feb-29 births are
 *  greeted on Feb-28 in non-leap years so they don't get skipped for 3 years. */
function birthdayMonthDays(): string[] {
  const d = new Date();
  const mmdd = `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  const set = [mmdd];
  if (mmdd === "02-28" && !isLeapYear(d.getUTCFullYear())) set.push("02-29");
  return set;
}

/** Fire the birthday automation for one tenant. Tenant-explicit (no request scope). */
async function runBirthdayForTenant(tenantId: number): Promise<number> {
  const tdb = getTenantDbById(tenantId);

  const mmdds = birthdayMonthDays();
  const bdayClients = tdb
    .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName, email: clients.email, dob: clients.dateOfBirth })
    .from(clients)
    .all()
    .filter((c) => c.dob && c.dob.length >= 10 && mmdds.includes(c.dob.slice(5, 10)));

  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();

  // Emit into unified workflow engine (idempotent per workflow + client + day,
  // excluding failed runs so transient errors retry cleanly).
  let workflowSent = 0;
  if (bdayClients.length > 0) {
    await runWithTenant(tenantId, async () => {
      const activeBirthdayWorkflows = tdb
        .select({ id: workflows.id })
        .from(workflows)
        .where(and(eq(workflows.triggerType, "client.birthday"), eq(workflows.status, "active")))
        .all();
      for (const wf of activeBirthdayWorkflows) {
        for (const c of bdayClients) {
          const alreadyRun = tdb
            .select({ id: workflowRuns.id })
            .from(workflowRuns)
            .where(
              and(
                eq(workflowRuns.workflowId, wf.id),
                eq(workflowRuns.triggerEvent, "client.birthday"),
                eq(workflowRuns.clientId, c.id),
                gte(workflowRuns.startedAt, todayStartMs),
                ne(workflowRuns.status, "failed"),
              ),
            )
            .get();
          if (alreadyRun) continue;
          const runs = await emitWorkflowEvent({
            type: "client.birthday",
            workflowId: wf.id,
            clientId: c.id,
          });
          workflowSent += runs.length;
        }
      }
    });
  }

  const handledByWf = runWithTenant(tenantId, () => isHandledByWorkflow("client_birthday"));
  if (handledByWf) return workflowSent;

  const state = tdb.select().from(automationTriggers).where(eq(automationTriggers.key, "client_birthday")).get();
  if (!state?.enabled) return workflowSent;

  const saved = tdb
    .select()
    .from(automationMessages)
    .where(eq(automationMessages.triggerKey, "client_birthday"))
    .orderBy(asc(automationMessages.position))
    .all();
  const messages: { position: number; channel: Channel; subject: string | null; template: string; delayValue: number }[] =
    saved.length > 0
      ? saved.map((m, idx) => ({ position: m.position ?? idx, channel: m.channel as Channel, subject: m.subject, template: m.template ?? "", delayValue: m.delayValue }))
      : (DEFAULT_MESSAGES["client_birthday"] ?? []).map((m, idx) => ({ position: idx, channel: m.channel, subject: m.subject, template: m.template, delayValue: m.delayValue }));
  const emailMessages = messages.filter((m) => isMessageLive(m) && m.template.trim());
  if (emailMessages.length === 0) return workflowSent;

  const emailClients = bdayClients.filter((c) => Boolean(c.email));
  if (emailClients.length === 0) return workflowSent;

  const businessName = getBusinessProfileForTenant(tenantId).businessName;
  const accent = getThemeForTenant(tenantId).accent;

  let sent = workflowSent;
  for (const c of emailClients) {
    // Per-client idempotency: skip only if we already SENT (not merely attempted)
    // a birthday email today — a failed attempt should still be retryable.
    const already = tdb
      .select({ id: automationLog.id })
      .from(automationLog)
      .where(and(eq(automationLog.triggerKey, "client_birthday"), eq(automationLog.sentTo, c.email!), eq(automationLog.status, "sent"), gte(automationLog.sentAt, todayStart)))
      .get();
    if (already) continue;

    const vars = { firstName: c.firstName, lastName: c.lastName, businessName };
    for (const m of emailMessages) {
      const subject = applyShortcodes((m.subject ?? "").trim() || `Happy birthday from ${businessName}`, vars);
      const bodyText = applyShortcodes(m.template, vars);
      const html = renderEmailShell({ businessName, accent, bodyHtml: textToParagraphs(bodyText), footer: `Sent by ${businessName}.` });
      const res = await sendEmailForTenant(tenantId, { to: c.email!, subject, html, text: bodyText });
      tdb.insert(automationLog).values({
        triggerKey: "client_birthday",
        triggerName: "Client's birthday",
        channel: "email",
        subject,
        sentTo: c.email,
        status: res.ok ? "sent" : "failed",
        messagePosition: m.position,
        body: bodyText,
        clientId: c.id,
        error: res.ok ? null : ("error" in res && typeof res.error === "string" ? res.error : "Send failed."),
        sentAt: new Date(),
      }).run();
      if (res.ok) sent++;
    }
  }
  return sent;
}

/**
 * Publish any due scheduled blog posts for one tenant. Tenant-explicit (no
 * request scope), mirroring runBirthdayForTenant above: resolve the tenant's
 * own DB by id and operate on it directly — never the request-scoped `db`
 * proxy, which publishDueScheduledPosts() itself is built to avoid.
 *
 * NO LONGER THE PRIMARY PATH. The minute dispatch ticker
 * (lib/dispatch/ticker.ts) publishes due posts now, so a post booked for 9am
 * goes live at 9am. This once ran alone and only after 08:00 UTC, which meant
 * that 9am post usually appeared the FOLLOWING morning — it was not due at
 * 08:00 and nothing looked again that day.
 *
 * Kept as a backstop: publishDueScheduledPosts only matches rows still in
 * publishState "scheduled", so running it twice cannot double-publish, and a
 * ticker that has died should not leave posts stranded until someone notices.
 */
function runBlogScheduleForTenant(tenantId: number): number {
  const tdb = getTenantDbById(tenantId);
  return publishDueScheduledPosts(tdb, Date.now());
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Auto-fill YouTube "how-to" videos for control-plane exercise_library rows
 * that don't have one yet, a batch at a time — ONE pass over the WHOLE
 * table (GEL Task 3): global rows (filled once, shared by every tenant)
 * PLUS every tenant's own customs. Deliberately NOT a per-tenant fan-out:
 * the library is now a single shared control table (GEL T1/T2 — see
 * docs/superpowers/specs/2026-08-24-global-exercise-library-design.md), so
 * looping this per tenant would re-derive mostly the same "missing" set
 * once per tenant and let quota fairness hinge on tenant iteration order
 * (whichever tenant's turn came first would exhaust the shared quota on
 * global rows before later tenants ever got a chance at their OWN customs),
 * instead of treating the ~100/day YOUTUBE_API_KEY quota as the single
 * shared resource it actually is. We cap per run and stop early once
 * searches start failing (quota/rate limit) — the daily scheduler resumes
 * where it left off until every row has a video.
 */
async function backfillVideos(max: number): Promise<number> {
  if (!process.env.YOUTUBE_API_KEY) return 0;
  const missing = selectExercisesNeedingVideo(listAllExercisesForBackfill()).slice(0, max);
  if (missing.length === 0) return 0;

  let filled = 0;
  let consecutiveThrottled = 0;
  for (const ex of missing) {
    const res = await searchExerciseVideoDetailed(ex.name);

    if (res.status === "ok" && res.hit) {
      setExerciseVideoUrl(ex.id, res.hit.url);
      filled++;
      consecutiveThrottled = 0;
    } else if (res.status === "quota") {
      break; // daily quota spent — resume tomorrow
    } else if (res.status === "rate") {
      // Sustained throttling means the key is capped for now. Bail after a few in
      // a row rather than sleeping 20s each — that made a run take 30+ minutes and
      // blow the request/gateway budget. The next daily tick resumes from here.
      if (++consecutiveThrottled >= 4) break;
    } else {
      consecutiveThrottled = 0; // "empty"/"error" for one exercise — keep going
    }
    await sleep(1200); // throttle to stay under the short-term rate limit
  }
  return filled;
}

/**
 * cron_state key namespacing ONE tenant's weekly competitor-refresh last-run
 * timestamp (ISO) from every other tenant's — see isWeeklyDue (lib/db/control.ts).
 * Scheduler-only: Task 11's manual "Rescan now" action must debounce
 * separately (its own, request-scoped guard) rather than reuse this key, so
 * an operator can always force a rescan without waiting out this weekly gate.
 */
function researchRefreshCronKey(tenantId: number): string {
  return `research_refresh_last_run:${tenantId}`;
}

/**
 * Weekly per-tenant competitor refresh (Task 9, Market Research P1) — keeps
 * the Marketing → Research dashboard "living" without an operator ever
 * clicking Rescan. The outer tick (startScheduler below) is still daily, so
 * this re-checks EVERY active tenant on every daily tick but only actually
 * calls out to Google for a tenant whose OWN last refresh is >= 7 days old
 * (isWeeklyDue) — this IS the concurrency/cost guard for the scheduled path
 * (per-tenant, not a single global claim, so tenants naturally stagger by
 * whenever they first started refreshing rather than all landing on Google
 * the same day).
 *
 * Fail-soft, matching every other file in lib/research: no
 * GOOGLE_PLACES_API_KEY configured skips the ENTIRE task before the tenant
 * list is even touched (zero cost, logged once) rather than looping and
 * having each tenant's refreshTenant() call fail individually.
 */
async function runWeeklyCompetitorRefresh(
  tenantIds: number[],
): Promise<{ tenantsRefreshed: number; competitorsRefreshed: number }> {
  if (!placesConfigured()) {
    console.log("[research-refresh] GOOGLE_PLACES_API_KEY not set — skipping weekly competitor refresh");
    return { tenantsRefreshed: 0, competitorsRefreshed: 0 };
  }

  const nowIso = new Date().toISOString();
  let tenantsRefreshed = 0;
  let competitorsRefreshed = 0;

  for (const tenantId of tenantIds) {
    const key = researchRefreshCronKey(tenantId);
    if (!isWeeklyDue(getCronState(key), nowIso)) continue;

    // Mark the attempt BEFORE calling out: guarantees at most one
    // Google-touching pass per tenant per week even if refreshTenant() itself
    // throws partway through — cost containment wins over retry-on-failure
    // for this task (a stuck tenant retries next week, not every day until
    // fixed).
    setCronState(key, nowIso);
    try {
      const result = await runWithTenant(tenantId, () => refreshTenant());
      if (result.ok) {
        tenantsRefreshed++;
        competitorsRefreshed += result.refreshed;
      } else {
        console.error(`[research-refresh] tenant ${tenantId} refresh failed:`, result.error);
      }
    } catch (err) {
      // One tenant's failure must not stop the rest.
      console.error(`[research-refresh] tenant ${tenantId} threw:`, err);
    }
  }

  return { tenantsRefreshed, competitorsRefreshed };
}

/** Run all daily (time-based) automations across every active tenant. */
export async function runDailyAutomations(): Promise<{ tenants: number; birthdaysSent: number; videosFilled: number; postsPublished: number; tenantsPurged: number }> {
  const list = controlDb.select({ id: tenants.id }).from(tenants).where(eq(tenants.isActive, true)).all();
  let birthdaysSent = 0;
  let postsPublished = 0;
  for (const t of list) {
    try {
      birthdaysSent += await runBirthdayForTenant(t.id);
    } catch {
      // one tenant failing must not stop the rest
    }
    try {
      const published = runBlogScheduleForTenant(t.id);
      if (published > 0) console.log(`[blog-schedule] tenant ${t.id}: published ${published} scheduled post(s)`);
      postsPublished += published;
    } catch (err) {
      console.error(`[blog-schedule] tenant ${t.id} failed (will retry next daily tick):`, err);
    }
    // Idempotent backstop alongside the minute dispatch ticker so a scheduled
    // gift voucher due today is never stranded if the ticker had not fired yet.
    try {
      const gifts = await dispatchDueVoucherGifts(t.id);
      if (gifts > 0) console.log(`[vouchers] daily backstop delivered ${gifts} scheduled gift(s) for tenant ${t.id}`);
    } catch (err) {
      console.error(`[vouchers] daily backstop failed for tenant ${t.id}:`, err);
    }
  }

  // Daily follower snapshot for the Social dashboard (recorder
  // social_followers). Only tenants with a connected Page; fail-soft per tenant.
  for (const t of list) {
    try {
      if (hasSocialConnection(t.id)) await runWithTenant(t.id, () => recordFollowerSnapshot(t.id));
    } catch (err) {
      console.error(`[recorder:social_followers] snapshot failed for tenant ${t.id}:`, err);
    }
  }

  // The business's WhatsApp contacts for the Contacts page (lib/whatsapp/contactsSync).
  // Only tenants with WhatsApp set up; fail-soft per tenant.
  for (const t of list) {
    try {
      if (isWhatsAppConfiguredForTenant(t.id)) await runWithTenant(t.id, () => syncWhatsAppContacts());
    } catch (err) {
      console.error(`[whatsapp contacts] daily import failed for tenant ${t.id}:`, err);
    }
  }

  // Daily purge of visitor hashes from earlier days (privacy: a quiet site
  // would otherwise keep them until its next hit).
  const hashDay = new Date().toISOString().slice(0, 10);
  for (const t of list) {
    try {
      purgeOldVisitorHashes(getTenantDbById(t.id), hashDay);
    } catch (err) {
      console.error(`[recorder:page_views] hash purge failed for tenant ${t.id}:`, err);
    }
  }

  // Video backfill (GEL Task 3): ONE pass over the whole control-plane
  // exercise_library, not part of the per-tenant loop above — see
  // backfillVideos's doc for why a per-tenant loop is wrong now that the
  // library is a single shared table. Best-effort, same as before: a
  // search/quota error stops this run; the next daily tick resumes.
  let videosFilled = 0;
  try {
    videosFilled = await backfillVideos(90);
  } catch {
    // video backfill is best-effort
  }

  // Platform billing: renewals + dunning. Own day-claim key, claimed AFTER a
  // clean pass (same crash-safety rule as the main claim).
  const billingKey = "billing_last_run";
  const today = dublinToday();
  if (getCronState(billingKey) !== today) {
    try {
      const summary = await recordJobRun("billing_run", "Billing run", () => runBillingForDate(today));
      setCronState(billingKey, today);
      console.log(`[billing] daily run:`, summary);
    } catch (err) {
      console.error("[billing] daily run failed (will retry on next tick):", err);
    }
  }

  // Weekly per-tenant competitor refresh (Task 9, Market Research P1). Own
  // per-tenant cron_state gate (isWeeklyDue), independent of the once-a-day
  // claim in startScheduler below — see runWeeklyCompetitorRefresh's doc.
  // Reuses the SAME active-tenant list as the loop above (no extra query).
  try {
    const summary = await runWeeklyCompetitorRefresh(list.map((t) => t.id));
    if (summary.tenantsRefreshed > 0) {
      console.log(
        `[research-refresh] weekly pass: ${summary.tenantsRefreshed} tenant(s), ${summary.competitorsRefreshed} competitor(s) refreshed`,
      );
    }
  } catch (err) {
    console.error("[research-refresh] weekly pass failed:", err);
  }

  // Businesses whose 30-day archive window has passed (Platform Console v2,
  // slice 6). Each purge takes a backup before it deletes anything, and a
  // failure simply leaves that business for tomorrow's run.
  let tenantsPurged = 0;
  try {
    const result = runDuePurges();
    tenantsPurged = result.purged;
    if (result.purged > 0 || result.failed > 0) {
      console.log(`[lifecycle] daily purge: ${result.purged} purged, ${result.failed} failed`);
    }
  } catch (err) {
    console.error("[lifecycle] daily purge pass failed:", err);
  }

  return { tenants: list.length, birthdaysSent, videosFilled, postsPublished, tenantsPurged };
}

// ── In-process daily timer ────────────────────────────────────────────────────

let started = false;
let running = false;

/**
 * Start the once-a-day scheduler (self-started on server import).
 * Runs from 08:00 UTC; a persisted last-run date makes it idempotent.
 */
export function startScheduler(): void {
  const g = globalThis as { __adonisDailyScheduler?: boolean };
  if (started || g.__adonisDailyScheduler) return;
  started = true;
  g.__adonisDailyScheduler = true;

  const tick = async () => {
    if (running) return; // don't overlap a long run (video backfill can take minutes)
    const now = new Date();
    if (now.getUTCHours() < 8) return; // send from 08:00 UTC onwards
    const today = now.toISOString().slice(0, 10);
    // Atomic claim (Batch 6a, improvement-plan-2026-08.md Theme E4) replaces
    // the old read-then-write guard: on a single instance this behaves
    // identically, but it also makes a future 2nd replica safe — only ONE
    // caller can ever win "last_daily_run" for `today`, so two processes
    // racing this tick can't both proceed.
    if (!claimDailyRun("last_daily_run", today)) return;
    running = true;
    try {
      await recordJobRun("daily_automations", "Daily automations", runDailyAutomations);
      // Claim already marks today done (claimDailyRun wrote it above) — a
      // SUCCESSFUL run leaves it as-is, same as the old "only setCronState on
      // success" behaviour.
    } catch (err) {
      console.error("[scheduler] daily run failed; will retry next tick:", err);
      // Preserve Batch 1's retry-on-failure: release the claim so the next
      // tick (or, on a future 2nd replica, another instance) retries today
      // instead of being wrongly skipped by an already-claimed-but-failed day.
      resetDailyClaim("last_daily_run");
    } finally {
      running = false;
    }

    // Best-effort daily WAL maintenance (Batch 6a, Theme E5): runs once per
    // WON claim (i.e. at most once/day per instance), regardless of whether
    // the automations above succeeded — independent housekeeping, not part
    // of "the job" that retries on failure. Never called from a request
    // path (this is the in-process timer tick, not a route handler).
    try {
      checkpointAllOpenConnections();
    } catch (err) {
      console.error("[scheduler] WAL checkpoint pass failed:", err);
    }
  };

  setTimeout(() => void tick(), 60_000); // once shortly after boot
  setInterval(() => void tick(), 30 * 60_000); // then every 30 min
}

// Self-start on first server-side import (the root layout imports this module for
// its side effect). Skipped during the production build. `started` guards against
// duplicate timers across the many modules that touch the scheduler.
if (process.env.NEXT_PHASE !== "phase-production-build") {
  const gBoot = globalThis as { __adonisDailySchedulerBooted?: boolean };
  if (!gBoot.__adonisDailySchedulerBooted) {
    gBoot.__adonisDailySchedulerBooted = true;
    startScheduler();
    // Ensure the platform's own AdonisAgent marketing site exists in the operator
    // tenant on boot (create-if-missing; ships its HTML in the build). Runs once
    // here rather than in a tick so the preview is ready immediately after deploy.
    seedMarketingSite();
    // Publish any bespoke client site whose pages ship in this build. A deploy
    // otherwise updates the app and a site's images while leaving its PAGES on
    // whatever the last import left behind. Content-hash gated, and it never
    // overwrites a page somebody edited in Studio.
    syncBundledSites();
  }
}
