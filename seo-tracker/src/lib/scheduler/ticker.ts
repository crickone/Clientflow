import type Database from "better-sqlite3";
import { getDb } from "@/lib/db/client";
import type { SerpProvider } from "@/lib/serp/types";
import { runBusinessCheck } from "@/lib/tracker/runner";
import { listBusinesses, type BusinessRecord } from "@/lib/tracker/store";

const LOCK_NAME = "scheduled_rank_checks";
const LOCK_TTL_MS = 10 * 60 * 1000;
const TICK_INTERVAL_MS = 15 * 60 * 1000;

function isoWeekKey(date: Date): string {
  const d = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function isBusinessDue(
  business: Pick<
    BusinessRecord,
    "scheduleCadence" | "scheduleDayOfWeek" | "scheduleHour"
  >,
  lastScheduledStartedAt: string | null,
  now: Date,
): boolean {
  if (business.scheduleCadence === "manual") return false;
  if (now.getUTCHours() < business.scheduleHour) return false;

  if (business.scheduleCadence === "daily") {
    if (!lastScheduledStartedAt) return true;
    const todayKey = now.toISOString().slice(0, 10);
    return lastScheduledStartedAt.slice(0, 10) < todayKey;
  }

  if (business.scheduleCadence === "weekly") {
    if (now.getUTCDay() !== business.scheduleDayOfWeek) return false;
    if (!lastScheduledStartedAt) return true;
    return isoWeekKey(new Date(lastScheduledStartedAt)) !== isoWeekKey(now);
  }

  return false;
}

export function acquireSchedulerLock(
  db: Database.Database,
  holder: string,
  now: Date = new Date(),
  ttlMs: number = LOCK_TTL_MS,
): boolean {
  const nowIso = now.toISOString();
  const untilIso = new Date(now.getTime() + ttlMs).toISOString();

  const res = db
    .prepare(
      `INSERT INTO scheduler_locks (lock_name, locked_until, holder)
       VALUES (?, ?, ?)
       ON CONFLICT(lock_name) DO UPDATE SET
         locked_until = excluded.locked_until,
         holder = excluded.holder
       WHERE scheduler_locks.locked_until <= ?`,
    )
    .run(LOCK_NAME, untilIso, holder, nowIso);

  return res.changes > 0;
}

export function releaseSchedulerLock(
  db: Database.Database,
  holder: string,
): void {
  db.prepare(
    "DELETE FROM scheduler_locks WHERE lock_name = ? AND holder = ?",
  ).run(LOCK_NAME, holder);
}

export interface ScheduledTickResult {
  skippedDueToLock: boolean;
  checkedBusinessIds: number[];
  errors: Array<{ businessId: number; message: string }>;
}

export async function runDueSchedules(
  db: Database.Database,
  opts: {
    now?: Date;
    holder?: string;
    providerOverride?: SerpProvider;
    delayFn?: (ms: number) => Promise<void>;
  } = {},
): Promise<ScheduledTickResult> {
  const now = opts.now ?? new Date();
  const holder = opts.holder ?? `pid-${process.pid}-${now.getTime()}`;

  if (!acquireSchedulerLock(db, holder, now)) {
    return { skippedDueToLock: true, checkedBusinessIds: [], errors: [] };
  }

  const checkedBusinessIds: number[] = [];
  const errors: Array<{ businessId: number; message: string }> = [];

  try {
    const businesses = listBusinesses(db);
    const lastScheduledStmt = db.prepare(
      `SELECT started_at FROM check_runs
       WHERE business_id = ? AND trigger = 'scheduled' AND status IN ('running', 'completed', 'partial')
       ORDER BY started_at DESC
       LIMIT 1`,
    );

    for (const biz of businesses) {
      const lastRow = lastScheduledStmt.get(biz.id) as
        | { started_at: string }
        | undefined;
      if (!isBusinessDue(biz, lastRow?.started_at ?? null, now)) {
        continue;
      }

      try {
        await runBusinessCheck(db, biz.id, {
          trigger: "scheduled",
          now,
          providerOverride: opts.providerOverride,
          delayFn: opts.delayFn,
        });
        checkedBusinessIds.push(biz.id);
      } catch (err) {
        errors.push({
          businessId: biz.id,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } finally {
    releaseSchedulerLock(db, holder);
  }

  return { skippedDueToLock: false, checkedBusinessIds, errors };
}

const globalForScheduler = globalThis as unknown as {
  __seoTrackerSchedulerStarted?: boolean;
};

export function startScheduler(): void {
  if (process.env.DISABLE_SCHEDULER === "1") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (globalForScheduler.__seoTrackerSchedulerStarted) return;

  globalForScheduler.__seoTrackerSchedulerStarted = true;

  const timer = setInterval(() => {
    try {
      const db = getDb();
      void runDueSchedules(db);
    } catch (err) {
      console.error("[scheduler] tick error:", err);
    }
  }, TICK_INTERVAL_MS);

  if (typeof timer.unref === "function") {
    timer.unref();
  }
}
