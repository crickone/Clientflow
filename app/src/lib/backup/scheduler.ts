import "server-only";

import { sendPlatformEmail } from "@/lib/billing/emails";
import { getCronState, setCronState, shouldRunToday } from "@/lib/db/control";
import { getBackgroundRunner } from "@/lib/jobs/runner";
import { isBackupConfigured, runBackup } from "./runBackup";

const CRON_KEY = "backup_last_run";
const ALERT_CRON_KEY = "backup_last_alert";

function utcDateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Best-effort operator email when a scheduled nightly backup fails. Capped at
 * most once per UTC day via `ALERT_CRON_KEY`, independent of the backup job's
 * own retry-on-failure claim release.
 */
async function alertBackupFailure(detail: string, now: number): Promise<void> {
  const to = process.env.ALERT_EMAIL;
  if (!to) {
    console.error(
      "[backup] nightly run FAILED and ALERT_EMAIL is not set; no email sent. Set ALERT_EMAIL to be notified.",
    );
    return;
  }
  if (!shouldRunToday(getCronState(ALERT_CRON_KEY), now)) {
    console.error(
      "[backup] nightly run FAILED again today; alert email already sent once today.",
    );
    return;
  }
  try {
    await sendPlatformEmail(
      to,
      "[AdonisAgent] Nightly backup FAILED",
      `<p>The nightly database backup failed at ${new Date().toISOString()}.</p><p><strong>${detail.replace(/</g, "&lt;")}</strong></p>`,
    );
    setCronState(ALERT_CRON_KEY, utcDateString(now));
  } catch (err) {
    console.error("[backup] failure alert email itself failed to send:", err);
  }
}

/**
 * Arm the nightly (03:00 UTC + boot catch-up) backup on the shared Background
 * runner (`.unref()`-safe, overlap-locked, atomic daily claim-with-retry,
 * `job_runs`-recorded, and daily-capped failure alerting).
 */
export function scheduleNightlyBackup(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const runner = getBackgroundRunner();
  if (runner.isStarted("nightly_backup")) return;

  if (!isBackupConfigured()) {
    console.error(
      "[backup] NOT CONFIGURED; nightly backups are OFF. Set BACKUP_S3_* (and optionally BACKUP_R2_*) env vars.",
    );
  }

  const started = runner.start({
    key: "nightly_backup",
    label: "Nightly backup",
    schedule: { kind: "daily_utc", hourUtc: 3, bootCatchUp: true },
    dailyClaim: { cronKey: CRON_KEY },
    recordPolicy: "always",
    run: async () => {
      const res = await runBackup();
      console.log("[backup] nightly:", JSON.stringify(res));
      if (!res.ok) throw new Error(res.error ?? "Backup failed");
      return res;
    },
    onError: async (err, capturedNowMs) => {
      await alertBackupFailure(err instanceof Error ? err.message : String(err), capturedNowMs);
    },
  });

  if (started) {
    console.log("[backup] nightly scheduler armed (03:00 UTC + boot catch-up)");
  }
}
