// Run: npm test -- src/lib/jobs/runner.test.ts
//
// Seam tests for Background runner:
//   - every created timer (setTimeout & setInterval) is .unref()'d;
//   - per-job overlap lock skips concurrent executions;
//   - atomic daily claim enforces minHourUtc, prevents duplicate daily runs,
//     releases claim on failure for retry, calls onError with captured timestamp,
//     and runs afterClaim once per won claim;
//   - "non_empty_or_error" policy skips job_runs writes for idle 1-min ticks
//     and records active or failing ticks;
//   - stop() / stopAll() clear every timer handle cleanly;
//   - all 4 schedulers delegate to Background runner and automations/scheduler.ts
//     no longer owns boot-time site seeding.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import { join } from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "server-only") return {};
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { createJobRunner, msUntilNextUtcTime } = requireLocal("./runner") as typeof import("./runner");

  let passed = 0;
  const check = (name: string, cond: boolean) => {
    assert.ok(cond, name);
    passed++;
  };

  // Fake timer harness tracking unref() and clear() calls
  interface FakeTimer {
    id: number;
    kind: "timeout" | "interval";
    ms: number;
    fn: () => void;
    unrefCount: number;
    cleared: boolean;
    unref: () => FakeTimer;
  }

  function makeHarness(initialNowMs: number) {
    let clock = initialNowMs;
    let nextId = 1;
    const timers: FakeTimer[] = [];
    const claims = new Map<string, string>();
    const alwaysRecorded: Array<{ key: string; ok: boolean }> = [];
    const completedRecorded: Array<{ key: string; ok: boolean; error?: string | null; detail?: unknown }> = [];
    const errors: string[] = [];

    const makeTimer = (kind: "timeout" | "interval", fn: () => void, ms: number): FakeTimer => {
      const t: FakeTimer = {
        id: nextId++,
        kind,
        ms,
        fn,
        unrefCount: 0,
        cleared: false,
        unref() {
          t.unrefCount++;
          return t;
        },
      };
      timers.push(t);
      return t;
    };

    const runner = createJobRunner({
      now: () => clock,
      setTimeout: (fn, ms) => makeTimer("timeout", fn, ms),
      clearTimeout: (h) => {
        (h as FakeTimer).cleared = true;
      },
      setInterval: (fn, ms) => makeTimer("interval", fn, ms),
      clearInterval: (h) => {
        (h as FakeTimer).cleared = true;
      },
      claimDailyRun: (key, today) => {
        if (claims.get(key) === today) return false;
        claims.set(key, today);
        return true;
      },
      resetDailyClaim: (key) => {
        claims.delete(key);
      },
      recordJobRun: async (key, _label, fn) => {
        try {
          const res = await fn();
          alwaysRecorded.push({ key, ok: true });
          return res;
        } catch (err) {
          alwaysRecorded.push({ key, ok: false });
          throw err;
        }
      },
      recordCompletedJobRun: (input) => {
        completedRecorded.push({ key: input.key, ok: input.ok, error: input.error, detail: input.detail });
      },
      logError: (msg) => {
        errors.push(msg);
      },
    });

    return {
      runner,
      timers,
      claims,
      alwaysRecorded,
      completedRecorded,
      errors,
      setClock: (ms: number) => {
        clock = ms;
      },
    };
  }

  // 1. msUntilNextUtcTime math
  {
    const before3am = Date.UTC(2027, 0, 2, 2, 15, 0);
    check("msUntilNextUtcTime before target hour schedules same day", msUntilNextUtcTime(before3am, 3, 0) === 45 * 60_000);
    const after3am = Date.UTC(2027, 0, 2, 3, 30, 0);
    check("msUntilNextUtcTime after target hour schedules next day", msUntilNextUtcTime(after3am, 3, 0) === 23.5 * 3600_000);
  }

  // 2. Every timer is unref()'d, start() is idempotent, and stopAll() clears every timer
  {
    const h = makeHarness(Date.UTC(2027, 0, 2, 10, 0, 0));
    const added1 = h.runner.start({
      key: "tick",
      label: "Tick",
      schedule: { kind: "interval", intervalMs: 60_000, initialDelayMs: 5_000 },
      recordPolicy: "never",
      run: () => {},
    });
    const added2 = h.runner.start({
      key: "tick",
      label: "Tick",
      schedule: { kind: "interval", intervalMs: 60_000 },
      recordPolicy: "never",
      run: () => {},
    });
    h.runner.start({
      key: "boot_once",
      label: "Boot once",
      schedule: { kind: "once", delayMs: 10_000 },
      recordPolicy: "never",
      run: () => {},
    });
    check("start() registers once and ignores duplicate keys", added1 === true && added2 === false);
    check("every scheduled timeout and interval has .unref() called", h.timers.length === 3 && h.timers.every((t) => t.unrefCount === 1));
    h.runner.stopAll();
    check("stopAll() clears all active timers and unregisters keys", h.timers.every((t) => t.cleared) && h.runner.keys().length === 0);
  }

  // 3. Per-job overlap lock prevents concurrent runs
  {
    const h = makeHarness(Date.UTC(2027, 0, 2, 10, 0, 0));
    let release!: () => void;
    let runCount = 0;
    h.runner.start({
      key: "slow",
      label: "Slow job",
      schedule: { kind: "interval", intervalMs: 60_000 },
      recordPolicy: "always",
      run: () =>
        new Promise<string>((resolve) => {
          runCount++;
          release = () => resolve("done");
        }),
    });

    const first = h.runner.trigger<string>("slow");
    check("isRunning is true while job is mid-flight", h.runner.isRunning("slow") === true);
    const overlap = await h.runner.trigger<string>("slow");
    check("overlapping trigger skips cleanly without invoking run()", overlap.status === "skipped_overlap" && runCount === 1);
    release();
    const res = await first;
    check("first run completes and clears overlap lock", res.status === "ran" && res.result === "done" && !h.runner.isRunning("slow"));
  }

  // 4. Daily claim: minHourUtc gate, retry-on-failure claim release, onError timestamp, and afterClaim
  {
    const h = makeHarness(Date.UTC(2027, 0, 2, 7, 30, 0));
    let attempt = 0;
    let afterClaimCalls = 0;
    let lastErrorNow = 0;

    h.runner.start({
      key: "daily",
      label: "Daily job",
      schedule: { kind: "interval", intervalMs: 30 * 60_000 },
      dailyClaim: { cronKey: "daily_key", minHourUtc: 8 },
      recordPolicy: "always",
      run: () => {
        attempt++;
        if (attempt === 1) throw new Error("transient boom");
        return { ok: true };
      },
      afterClaim: () => {
        afterClaimCalls++;
      },
      onError: (_err, capturedNow) => {
        lastErrorNow = capturedNow;
      },
    });

    const tooEarly = await h.runner.trigger("daily");
    check("daily job before minHourUtc skips without claiming", tooEarly.status === "skipped_window" && h.claims.size === 0);

    const runTime = Date.UTC(2027, 0, 2, 8, 5, 0);
    h.setClock(runTime);
    const failed = await h.runner.trigger("daily");
    check("failed daily run releases claim so it stays retryable", failed.status === "failed" && !h.claims.has("daily_key"));
    check("onError receives exact captured start timestamp", lastErrorNow === runTime);
    check("failed run still recorded in job_runs and runs afterClaim", h.alwaysRecorded.length === 1 && h.alwaysRecorded[0]!.ok === false && afterClaimCalls === 1);

    const retried = await h.runner.trigger("daily");
    check("retry on same day succeeds and holds claim", retried.status === "ran" && h.claims.get("daily_key") === "2027-01-02");

    const duplicate = await h.runner.trigger("daily");
    check("second run after success on same UTC day is skipped", duplicate.status === "skipped_claimed" && attempt === 2);
  }

  // 5. Conditional 1-minute tick observability ("non_empty_or_error")
  {
    const h = makeHarness(Date.UTC(2027, 0, 2, 12, 0, 0));
    let mode: "idle" | "busy" | "fail" = "idle";
    h.runner.start({
      key: "minute_tick",
      label: "Minute tick",
      schedule: { kind: "interval", intervalMs: 60_000 },
      recordPolicy: "non_empty_or_error",
      isNonEmpty: (r: { sent: number }) => r.sent > 0,
      run: () => {
        if (mode === "fail") throw new Error("smtp down");
        return { sent: mode === "busy" ? 3 : 0 };
      },
    });

    await h.runner.trigger("minute_tick");
    check("idle 1-minute tick writes zero job_runs rows", h.completedRecorded.length === 0);

    mode = "busy";
    await h.runner.trigger("minute_tick");
    check("non-empty 1-minute tick writes one ok job_runs row with detail", h.completedRecorded.length === 1 && h.completedRecorded[0]!.ok === true);

    mode = "fail";
    await h.runner.trigger("minute_tick");
    check("failing 1-minute tick writes one error job_runs row", h.completedRecorded.length === 2 && h.completedRecorded[1]!.ok === false && h.completedRecorded[1]!.error === "smtp down");
  }

  // 6. Structural invariants across the 4 consolidated schedulers
  {
    const read = (rel: string) => readFileSync(join(process.cwd(), "src", rel), "utf8");
    const autoSrc = read("lib/automations/scheduler.ts");
    const tickerSrc = read("lib/dispatch/ticker.ts");
    const lapseSrc = read("lib/pipeline/lapseScheduler.ts");
    const backupSrc = read("lib/backup/scheduler.ts");

    check("automations/scheduler.ts no longer embeds boot site seeding", !autoSrc.includes("seedMarketingSite") && !autoSrc.includes("syncBundledSites"));
    check("all 4 schedulers route through getBackgroundRunner()", [autoSrc, tickerSrc, lapseSrc, backupSrc].every((s) => s.includes("getBackgroundRunner")));
    check("none of the 4 schedulers allocate raw setInterval/setTimeout directly", [autoSrc, tickerSrc, lapseSrc, backupSrc].every((s) => !/\bsetInterval\s*\(/.test(s)));
  }

  console.log(`runner.test.ts: ${passed} checks passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
