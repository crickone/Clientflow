// Run: npm test -- src/lib/adonis/customRoutinesModel.test.ts
import assert from "node:assert/strict";

import {
  CUSTOM_ROUTINE_TEMPLATES,
  formatCustomRoutineSchedule,
  isCustomRoutineDue,
  parseStoredCustomRoutines,
  validateCustomRoutineInput,
  type CustomRoutine,
} from "./customRoutinesModel";

function makeRoutine(overrides: Partial<CustomRoutine> = {}): CustomRoutine {
  return {
    id: "cr_1",
    name: "Monday revenue brief",
    prompt: "Check last week's revenue and summarize top 3 priorities.",
    cadence: "weekly",
    timeHm: "08:00",
    dayOfWeek: "mon",
    dayOfMonth: 1,
    enabled: true,
    notifyAdmin: true,
    deliverWhatsApp: false,
    ownerUserId: 1,
    createdAt: "2026-12-01T08:00:00Z",
    updatedAt: "2026-12-01T08:00:00Z",
    lastRunLocalKey: null,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunSummary: null,
    lastConversationId: null,
    lastPendingCount: 0,
    lastError: null,
    ...overrides,
  };
}

// 1. Validation rejects short names/prompts and normalizes valid input.
{
  assert.equal(validateCustomRoutineInput({ name: "Hi", prompt: "Check revenue every Monday." }).ok, false);
  assert.equal(validateCustomRoutineInput({ name: "Revenue", prompt: "Short" }).ok, false);
  const ok = validateCustomRoutineInput({
    name: "  Monday brief  ",
    prompt: "  Summarize weekly sales and open slots.  ",
    cadence: "monthly",
    timeHm: "09:15",
    dayOfMonth: 35, // clamped to 28
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.name, "Monday brief");
    assert.equal(ok.value.dayOfMonth, 28, "monthly day clamped to 1..28");
    assert.equal(ok.value.timeHm, "09:15");
  }
}

// 2. Schedule matching in Europe/Dublin time:
// 2026-12-07 is a Monday (UTC = Irish winter time).
{
  const mon0759 = Date.parse("2026-12-07T07:59:00Z");
  const mon0800 = Date.parse("2026-12-07T08:00:00Z");
  const tue0800 = Date.parse("2026-12-08T08:00:00Z");
  const sat0900 = Date.parse("2026-12-05T09:00:00Z");

  const weeklyMon = makeRoutine({ cadence: "weekly", dayOfWeek: "mon", timeHm: "08:00" });
  assert.equal(isCustomRoutineDue(weeklyMon, mon0759).due, false, "not due before scheduled time");
  assert.equal(isCustomRoutineDue(weeklyMon, mon0800).due, true, "due at 08:00 Monday");
  assert.equal(isCustomRoutineDue(weeklyMon, tue0800).due, false, "not due on Tuesday");

  // Once stamped with lastRunLocalKey for 2026-12-07, never double-fires same day.
  const alreadyRan = makeRoutine({ ...weeklyMon, lastRunLocalKey: "2026-12-07" });
  assert.equal(isCustomRoutineDue(alreadyRan, mon0800).due, false, "deduped by local date key");

  // Paused routine never runs.
  assert.equal(isCustomRoutineDue(makeRoutine({ enabled: false }), mon0800).due, false);

  // Weekdays skips Saturday, runs Monday.
  const weekdays = makeRoutine({ cadence: "weekdays", timeHm: "08:00" });
  assert.equal(isCustomRoutineDue(weekdays, sat0900).due, false, "weekdays skips Saturday");
  assert.equal(isCustomRoutineDue(weekdays, mon0800).due, true, "weekdays runs Monday");

  // Monthly matches dayOfMonth and dedupes by YYYY-MM.
  const monthly = makeRoutine({ cadence: "monthly", dayOfMonth: 15, timeHm: "09:00" });
  const dec15 = Date.parse("2026-12-15T09:05:00Z");
  assert.deepEqual(isCustomRoutineDue(monthly, dec15), { due: true, slotKey: "2026-12" });
  assert.equal(isCustomRoutineDue({ ...monthly, lastRunLocalKey: "2026-12" }, dec15).due, false);
}

// 3. Human schedule formatting & templates validity.
{
  assert.equal(formatCustomRoutineSchedule({ cadence: "daily", timeHm: "07:30", dayOfWeek: "mon", dayOfMonth: 1 }), "Daily · 07:30 Irish time");
  assert.equal(formatCustomRoutineSchedule({ cadence: "weekly", timeHm: "13:00", dayOfWeek: "fri", dayOfMonth: 1 }), "Every Friday · 13:00 Irish time");
  assert.equal(formatCustomRoutineSchedule({ cadence: "monthly", timeHm: "09:00", dayOfWeek: "mon", dayOfMonth: 15 }), "Monthly on day 15 · 09:00 Irish time");
  for (const tpl of CUSTOM_ROUTINE_TEMPLATES) {
    assert.equal(validateCustomRoutineInput(tpl).ok, true, `template ${tpl.key} passes validation`);
  }
}

// 4. Stored parsing drops malformed entries cleanly.
{
  const parsed = parseStoredCustomRoutines([
    null,
    { id: "bad" },
    makeRoutine({ id: "cr_ok", name: "Valid", prompt: "Check all leads from today." }),
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "cr_ok");
}

console.log("customRoutinesModel.test.ts: all assertions passed");
