// Run: npm test -- src/lib/jobs/queue.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import Database from "better-sqlite3";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "server-only") return {};
  if (request === "@/lib/db/control") return { controlSqlite: null };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

import { computeBackoffMs, runWithConcurrency } from "./queueModel";

(async () => {
  // 1. Exponential backoff & bounded concurrency pool
  assert.equal(computeBackoffMs(1), 15_000);
  assert.equal(computeBackoffMs(2), 30_000);
  assert.equal(computeBackoffMs(3), 60_000);

  let inFlight = 0;
  let peakInFlight = 0;
  const out = await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 8));
    inFlight--;
    return n * 10;
  });
  assert.deepEqual(out, [10, 20, 30, 40, 50, 60, 70]);
  assert.ok(peakInFlight <= 3 && peakInFlight >= 2, `Expected bounded concurrency <= 3, got ${peakInFlight}`);

  // 2. Durable SQLite queue lifecycle
  const { claimDueJobs, completeJob, enqueueJob, failJob } = requireLocal("./queue") as typeof import("./queue");
  const sqlite = new Database(":memory:");
  const t0 = 1_700_000_000_000;

  const first = enqueueJob(
    { tenantId: 4, kind: "webhook.deliver", payload: { url: "https://example.com" }, dedupeKey: "wh:1", maxAttempts: 2 },
    sqlite,
    t0,
  );
  assert.equal(first.deduplicated, false);

  // Dedupe key prevents duplicate active enqueue
  const dup = enqueueJob(
    { tenantId: 4, kind: "webhook.deliver", payload: { url: "https://example.com" }, dedupeKey: "wh:1" },
    sqlite,
    t0,
  );
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.id, first.id);

  // Claim job atomically
  const claimed = claimDueJobs({ workerId: "w-1", leaseMs: 30_000 }, sqlite, t0);
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0]!.attempts, 1);
  assert.equal(claimed[0]!.leaseOwner, "w-1");

  // Second worker cannot double-claim while lease is active
  assert.equal(claimDueJobs({ workerId: "w-2" }, sqlite, t0 + 5_000).length, 0);

  // Simulated worker crash: expired lease is automatically reclaimed by w-2
  const reclaimed = claimDueJobs({ workerId: "w-2", leaseMs: 30_000 }, sqlite, t0 + 35_000);
  assert.equal(reclaimed.length, 1);
  assert.equal(reclaimed[0]!.attempts, 2);
  assert.equal(reclaimed[0]!.leaseOwner, "w-2");

  // Exhausting maxAttempts transitions job to dead_letter
  const dead = failJob(first.id, "HTTP 502", sqlite, t0 + 36_000);
  assert.equal(dead.status, "dead_letter");

  // Fresh job retry backoff & completion
  const j2 = enqueueJob({ tenantId: 4, kind: "morning_brief", maxAttempts: 3 }, sqlite, t0);
  const c2 = claimDueJobs({ workerId: "w-1" }, sqlite, t0);
  assert.equal(c2.length, 1);
  const retried = failJob(j2.id, "Transient timeout", sqlite, t0);
  assert.equal(retried.status, "pending");
  assert.equal(retried.nextRunAfter, t0 + 15_000);
  assert.equal(claimDueJobs({ workerId: "w-1" }, sqlite, t0 + 10_000).length, 0);
  const c3 = claimDueJobs({ workerId: "w-1" }, sqlite, t0 + 16_000);
  assert.equal(c3.length, 1);
  completeJob(j2.id, sqlite, t0 + 17_000);
  assert.equal(claimDueJobs({ workerId: "w-1" }, sqlite, t0 + 20_000).length, 0);

  sqlite.close();
  console.log("queue.test.ts: all checks passed.");
})();
