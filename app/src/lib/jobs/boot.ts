import "server-only";

import { startDispatchTicker } from "@/lib/dispatch/ticker";
import { startScheduler } from "@/lib/automations/scheduler";
import { scheduleNightlyBackup } from "@/lib/backup/scheduler";
import { scheduleDailyLapse } from "@/lib/pipeline/lapseScheduler";
import { seedMarketingSite } from "@/lib/cms/seedMarketingSite";
import { syncBundledSites } from "@/lib/cms/syncBundledSite";
import { getBackgroundRunner } from "./runner";

const gBoot = globalThis as unknown as {
  __adonisBackgroundJobsBooted?: boolean;
  __adonisSitesSeeded?: boolean;
};

/**
 * Single boot coordinator for all recurring in-process background jobs:
 *  - minute dispatch ticker (+ one-shot legacy upload sweep / secret reseal)
 *  - daily automations scheduler (08:00 UTC + WAL checkpoint)
 *  - nightly backup (production only, 03:00 UTC + boot catch-up)
 *  - daily lapsed-member sweep (production only, 04:00 UTC + boot catch-up)
 *
 * Safe to invoke from multiple entrypoints (root layout, /api/health, db boot):
 * guarded via `globalThis`, skipped during `next build`, and every timer is `.unref()`'d.
 */
export function ensureBackgroundJobsStarted(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (gBoot.__adonisBackgroundJobsBooted) return;
  gBoot.__adonisBackgroundJobsBooted = true;

  startDispatchTicker();
  startScheduler();

  if (process.env.NODE_ENV === "production") {
    scheduleNightlyBackup();
    scheduleDailyLapse();
  }
}

/**
 * Explicit one-time boot site sync (pulled out of the recurring automation
 * scheduler so deploying new marketing/bundled site pages never depends on
 * timer setup). Safe to call multiple times; runs once per server process.
 */
export function ensureSitesSeeded(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (gBoot.__adonisSitesSeeded) return;
  gBoot.__adonisSitesSeeded = true;

  seedMarketingSite();
  syncBundledSites();
}

/** Stop all armed background timers cleanly (used on graceful shutdown or in tests). */
export function stopBackgroundJobs(): void {
  getBackgroundRunner().stopAll();
  gBoot.__adonisBackgroundJobsBooted = false;
}
