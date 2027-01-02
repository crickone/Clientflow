import "server-only";

import { claimDailyRun, resetDailyClaim } from "@/lib/db/control";
import { recordCompletedJobRun, recordJobRun } from "@/lib/platform/jobRuns";

/**
 * Background runner (CONTEXT.md): single in-process scheduler seam unifying
 * overlap locks, `.unref()`-safe timers, atomic daily claim-with-retry,
 * graceful teardown, and `job_runs` observability across all recurring jobs.
 */

export type TimerHandle = { unref?: () => unknown };

export interface RunnerPorts {
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeout?: (handle: TimerHandle) => void;
  setInterval?: (fn: () => void, ms: number) => TimerHandle;
  clearInterval?: (handle: TimerHandle) => void;
  claimDailyRun?: (key: string, today: string) => boolean;
  resetDailyClaim?: (key: string) => void;
  recordJobRun?: <T>(key: string, label: string, fn: () => Promise<T> | T) => Promise<T>;
  recordCompletedJobRun?: typeof recordCompletedJobRun;
  logError?: (msg: string, err: unknown) => void;
}

export type JobSchedule =
  | { kind: "interval"; intervalMs: number; initialDelayMs?: number }
  | { kind: "daily_utc"; hourUtc: number; minuteUtc?: number; bootCatchUp?: boolean }
  | { kind: "once"; delayMs: number };

export interface DailyClaimPolicy {
  cronKey: string;
  /** Earliest UTC hour (0-23) when the daily claim may be taken (e.g. 8 for 08:00 UTC). */
  minHourUtc?: number;
}

export type JobRecordPolicy = "always" | "non_empty_or_error" | "never";

export interface JobSpec<T = unknown> {
  key: string;
  label: string;
  schedule: JobSchedule;
  run: (ctx: { nowMs: number }) => Promise<T> | T;
  dailyClaim?: DailyClaimPolicy;
  /**
   * How runs are written to `job_runs`:
   *  - `"always"` (default): every claimed run is recorded via `recordJobRun`;
   *  - `"non_empty_or_error"`: high-frequency minute ticks record only when
   *    `isNonEmpty(result)` is true or an error is thrown;
   *  - `"never"`: internal boot maintenance tasks.
   */
  recordPolicy?: JobRecordPolicy;
  isNonEmpty?: (result: T) => boolean;
  /** Runs once per won daily claim regardless of whether `run` threw (e.g. WAL checkpoint). */
  afterClaim?: () => Promise<void> | void;
  /** Optional side-effect hook on job error (e.g. daily-capped failure alert email). */
  onError?: (err: unknown, capturedNowMs: number) => Promise<void> | void;
}

export interface JobRunOutcome<T = unknown> {
  status: "ran" | "skipped_overlap" | "skipped_window" | "skipped_claimed" | "failed";
  result?: T;
  error?: unknown;
}

export interface JobRunner {
  /** Register and arm a job on its schedule (idempotent per `spec.key`). */
  start<T>(spec: JobSpec<T>): boolean;
  /** Execute one registered job immediately through the exact overlap/claim/recording pipeline. */
  trigger<T = unknown>(key: string): Promise<JobRunOutcome<T>>;
  /** Stop and unregister one job, clearing its timers. */
  stop(key: string): void;
  /** Stop all registered jobs and clear all timers. */
  stopAll(): void;
  /** True if `key` is currently registered and armed. */
  isStarted(key: string): boolean;
  /** True if `key` is mid-execution right now. */
  isRunning(key: string): boolean;
  /** Currently registered job keys. */
  keys(): string[];
}

export function msUntilNextUtcTime(nowMs: number, hourUtc: number, minuteUtc = 0): number {
  const now = new Date(nowMs);
  const next = new Date(nowMs);
  next.setUTCHours(hourUtc, minuteUtc, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return Math.max(1, next.getTime() - now.getTime());
}

function utcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function createJobRunner(ports: RunnerPorts = {}): JobRunner {
  const now = ports.now ?? (() => Date.now());
  const setT = ports.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = ports.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const setI = ports.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearI = ports.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  const claim = ports.claimDailyRun ?? claimDailyRun;
  const resetClaim = ports.resetDailyClaim ?? resetDailyClaim;
  const recordAlways = ports.recordJobRun ?? recordJobRun;
  const recordCompleted = ports.recordCompletedJobRun ?? recordCompletedJobRun;
  const logError = ports.logError ?? ((msg, err) => console.error(msg, err));

  interface Entry {
    spec: JobSpec<unknown>;
    timeouts: Set<TimerHandle>;
    intervals: Set<TimerHandle>;
    stopped: boolean;
  }

  const entries = new Map<string, Entry>();
  const running = new Set<string>();

  function armTimeout(entry: Entry, fn: () => void, ms: number): TimerHandle {
    const handle = setT(() => {
      entry.timeouts.delete(handle);
      if (entry.stopped) return;
      fn();
    }, ms);
    handle?.unref?.();
    entry.timeouts.add(handle);
    return handle;
  }

  function armInterval(entry: Entry, fn: () => void, ms: number): TimerHandle {
    const handle = setI(() => {
      if (entry.stopped) return;
      fn();
    }, ms);
    handle?.unref?.();
    entry.intervals.add(handle);
    return handle;
  }

  async function executeSpec<T>(spec: JobSpec<T>): Promise<JobRunOutcome<T>> {
    if (running.has(spec.key)) {
      return { status: "skipped_overlap" };
    }

    const capturedNow = now();
    let claimedToday = false;

    if (spec.dailyClaim) {
      if (
        spec.dailyClaim.minHourUtc != null &&
        new Date(capturedNow).getUTCHours() < spec.dailyClaim.minHourUtc
      ) {
        return { status: "skipped_window" };
      }
      const today = utcDateKey(capturedNow);
      if (!claim(spec.dailyClaim.cronKey, today)) {
        return { status: "skipped_claimed" };
      }
      claimedToday = true;
    }

    running.add(spec.key);
    const policy = spec.recordPolicy ?? "always";
    let outcome: JobRunOutcome<T>;

    try {
      let result: T;
      if (policy === "always") {
        result = await recordAlways(spec.key, spec.label, () => spec.run({ nowMs: capturedNow }));
      } else if (policy === "non_empty_or_error") {
        const startedAt = now();
        try {
          result = await spec.run({ nowMs: capturedNow });
          const finishedAt = now();
          if (spec.isNonEmpty?.(result)) {
            recordCompleted({
              key: spec.key,
              label: spec.label,
              startedAt,
              finishedAt,
              ok: true,
              detail: result,
            });
          }
        } catch (err) {
          const finishedAt = now();
          recordCompleted({
            key: spec.key,
            label: spec.label,
            startedAt,
            finishedAt,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      } else {
        result = await spec.run({ nowMs: capturedNow });
      }
      outcome = { status: "ran", result };
    } catch (err) {
      if (claimedToday && spec.dailyClaim) {
        try {
          resetClaim(spec.dailyClaim.cronKey);
        } catch (resetErr) {
          logError(`[jobs] resetDailyClaim(${spec.dailyClaim.cronKey}) failed:`, resetErr);
        }
      }
      logError(`[jobs] ${spec.key} failed:`, err);
      if (spec.onError) {
        try {
          await spec.onError(err, capturedNow);
        } catch (hookErr) {
          logError(`[jobs] ${spec.key} onError hook failed:`, hookErr);
        }
      }
      outcome = { status: "failed", error: err };
    } finally {
      running.delete(spec.key);
    }

    if (claimedToday && spec.afterClaim) {
      try {
        await spec.afterClaim();
      } catch (afterErr) {
        logError(`[jobs] ${spec.key} afterClaim failed:`, afterErr);
      }
    }

    return outcome;
  }

  function clearEntryTimers(entry: Entry): void {
    entry.stopped = true;
    for (const t of entry.timeouts) clearT(t);
    entry.timeouts.clear();
    for (const iv of entry.intervals) clearI(iv);
    entry.intervals.clear();
  }

  return {
    start<T>(spec: JobSpec<T>): boolean {
      if (entries.has(spec.key)) return false;
      const entry: Entry = {
        spec: spec as JobSpec<unknown>,
        timeouts: new Set(),
        intervals: new Set(),
        stopped: false,
      };
      entries.set(spec.key, entry);

      const fire = () => {
        void executeSpec(spec).catch((err) => logError(`[jobs] unhandled error in ${spec.key}:`, err));
      };

      const sched = spec.schedule;
      if (sched.kind === "interval") {
        if (sched.initialDelayMs != null && sched.initialDelayMs >= 0) {
          armTimeout(entry, fire, sched.initialDelayMs);
        }
        armInterval(entry, fire, sched.intervalMs);
      } else if (sched.kind === "daily_utc") {
        const armNext = () => {
          if (entry.stopped) return;
          const ms = msUntilNextUtcTime(now(), sched.hourUtc, sched.minuteUtc ?? 0);
          armTimeout(entry, () => {
            void executeSpec(spec)
              .catch((err) => logError(`[jobs] unhandled error in ${spec.key}:`, err))
              .finally(armNext);
          }, ms);
        };
        if (sched.bootCatchUp) {
          fire();
        }
        armNext();
      } else if (sched.kind === "once") {
        armTimeout(entry, fire, sched.delayMs);
      }

      return true;
    },

    async trigger<T = unknown>(key: string): Promise<JobRunOutcome<T>> {
      const entry = entries.get(key);
      if (!entry) throw new Error(`Job "${key}" is not registered.`);
      return executeSpec(entry.spec as JobSpec<T>);
    },

    stop(key: string): void {
      const entry = entries.get(key);
      if (!entry) return;
      clearEntryTimers(entry);
      entries.delete(key);
    },

    stopAll(): void {
      for (const entry of entries.values()) {
        clearEntryTimers(entry);
      }
      entries.clear();
    },

    isStarted(key: string): boolean {
      return entries.has(key);
    },

    isRunning(key: string): boolean {
      return running.has(key);
    },

    keys(): string[] {
      return [...entries.keys()];
    },
  };
}

const gRunner = globalThis as unknown as { __adonisBackgroundRunner?: JobRunner };

/** Process-wide shared background runner (persists across Next.js dev HMR reloads). */
export function getBackgroundRunner(): JobRunner {
  return (gRunner.__adonisBackgroundRunner ??= createJobRunner());
}
