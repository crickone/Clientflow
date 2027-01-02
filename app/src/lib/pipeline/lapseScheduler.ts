import "server-only";

import { getBackgroundRunner } from "@/lib/jobs/runner";
import { recomputeLapsedAllTenants } from "./lapse";

/** cron_state key matching daily automations and nightly backups. */
const CRON_KEY = "lapse_last_run";

/**
 * Arm the daily (04:00 UTC + boot catch-up) lapsed-member recompute on the
 * shared Background runner (`.unref()`-safe, overlap-locked, atomic daily
 * claim-with-retry, and `job_runs`-recorded).
 */
export function scheduleDailyLapse(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const started = getBackgroundRunner().start({
    key: "lapse_sweep",
    label: "Lapsed-member sweep",
    schedule: { kind: "daily_utc", hourUtc: 4, bootCatchUp: true },
    dailyClaim: { cronKey: CRON_KEY },
    recordPolicy: "always",
    run: () => {
      const r = recomputeLapsedAllTenants();
      console.log("[pipeline] daily lapse:", JSON.stringify(r));
      return r;
    },
  });
  if (started) {
    console.log("[pipeline] daily lapse scheduler armed (04:00 UTC + boot catch-up)");
  }
}
