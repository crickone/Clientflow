import assert from "node:assert/strict";
import { openDatabase } from "@/lib/db/client";
import { createDemoProvider } from "@/lib/serp/demo";
import { addKeywordsBulk, createBusiness } from "@/lib/tracker/store";
import {
  acquireSchedulerLock,
  isBusinessDue,
  releaseSchedulerLock,
  runDueSchedules,
} from "./ticker";

async function run() {
  // Pure schedule due-window logic
  assert.equal(
    isBusinessDue(
      { scheduleCadence: "manual", scheduleDayOfWeek: 1, scheduleHour: 7 },
      null,
      new Date("2026-12-23T09:00:00.000Z"),
    ),
    false,
  );
  assert.equal(
    isBusinessDue(
      { scheduleCadence: "daily", scheduleDayOfWeek: 1, scheduleHour: 10 },
      null,
      new Date("2026-12-23T09:00:00.000Z"),
    ),
    false,
    "not yet past schedule_hour",
  );
  assert.equal(
    isBusinessDue(
      { scheduleCadence: "daily", scheduleDayOfWeek: 1, scheduleHour: 7 },
      "2026-12-23T07:05:00.000Z",
      new Date("2026-12-23T12:00:00.000Z"),
    ),
    false,
    "already ran today",
  );
  assert.equal(
    isBusinessDue(
      { scheduleCadence: "daily", scheduleDayOfWeek: 1, scheduleHour: 7 },
      "2026-12-22T07:05:00.000Z",
      new Date("2026-12-23T08:00:00.000Z"),
    ),
    true,
    "due next day",
  );

  // Weekly: 2026-12-21 is Monday (UTC day = 1)
  assert.equal(
    isBusinessDue(
      { scheduleCadence: "weekly", scheduleDayOfWeek: 1, scheduleHour: 7 },
      null,
      new Date("2026-12-21T08:00:00.000Z"),
    ),
    true,
  );
  assert.equal(
    isBusinessDue(
      { scheduleCadence: "weekly", scheduleDayOfWeek: 1, scheduleHour: 7 },
      null,
      new Date("2026-12-22T08:00:00.000Z"),
    ),
    false,
    "wrong day of week",
  );

  // Full DB integration: runs once per day, respects lock
  const db = openDatabase(":memory:");
  const biz = createBusiness(db, {
    name: "Scheduled Clinic",
    domain: "scheduledclinic.ie",
    defaultLocation: "Dublin, Ireland",
    scheduleCadence: "daily",
    scheduleHour: 7,
  });
  addKeywordsBulk(db, biz.id, { terms: ["clinic dublin"] });

  const now = new Date("2026-12-23T08:00:00.000Z");
  const demo = createDemoProvider({ nowFn: () => now });

  // Lock held by another worker prevents overlap
  assert.equal(acquireSchedulerLock(db, "worker-a", now), true);
  assert.equal(acquireSchedulerLock(db, "worker-b", now), false);

  const lockedTick = await runDueSchedules(db, {
    now,
    holder: "worker-b",
    providerOverride: demo,
    delayFn: async () => {},
  });
  assert.equal(lockedTick.skippedDueToLock, true);
  assert.equal(lockedTick.checkedBusinessIds.length, 0);

  releaseSchedulerLock(db, "worker-a");

  // First tick runs the due business
  const tick1 = await runDueSchedules(db, {
    now,
    providerOverride: demo,
    delayFn: async () => {},
  });
  assert.equal(tick1.skippedDueToLock, false);
  assert.deepEqual(tick1.checkedBusinessIds, [biz.id]);

  // Second tick on the same day is idempotent (0 runs)
  const tick2 = await runDueSchedules(db, {
    now: new Date("2026-12-23T14:00:00.000Z"),
    providerOverride: demo,
    delayFn: async () => {},
  });
  assert.equal(tick2.checkedBusinessIds.length, 0);

  db.close();
  console.log("ticker.test.ts passed");
}

run();
