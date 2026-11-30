// Run: npm test -- src/lib/sessionPackagesModel.test.ts
import assert from "node:assert/strict";

import {
  activationWindow,
  bookingsFromCountStart,
  nextAdjustment,
  packageLedger,
  packageStatus,
  type LedgerBooking,
  type LedgerPackage,
} from "./sessionPackagesModel";

const TODAY = "2026-06-15";
const pkg = (over: Partial<LedgerPackage> & { id: number }): LedgerPackage => ({
  clientId: 1,
  status: "active",
  startDate: "2026-06-01",
  endDate: "2026-07-01",
  activated: true,
  sessionsTotal: 5,
  unlimitedSessions: false,
  adjustment: 0,
  validity: { interval: "month", count: 1 },
  ...over,
});
let bid = 0;
const bk = (date: string, status = "booked", clientId = 1, startTime = "18:00", createdAtMs = Date.UTC(2026, 0, 1)): LedgerBooking & { createdAtMs: number } => ({
  id: ++bid,
  clientId,
  date,
  startTime,
  status,
  createdAtMs,
});

// Booked, attended and no-show classes inside the window count (a no-show uses the credit, as on memberships); cancelled and outside do not.
{
  const m = packageLedger(
    [pkg({ id: 1 })],
    [bk("2026-06-02", "attended"), bk("2026-06-03"), bk("2026-06-04", "no_show"), bk("2026-06-05", "cancelled"), bk("2026-05-30"), bk("2026-07-02"), bk("2026-06-04", "booked", 2)],
    TODAY,
  );
  assert.equal(m.get(1)!.booked, 3, "attended + booked + no-show");
  assert.equal(m.get(1)!.sessionsUsed, 3);
  assert.equal(m.get(1)!.status, "active");
}

// The end date is the last valid day.
{
  const m = packageLedger([pkg({ id: 1 })], [bk("2026-07-01")], TODAY);
  assert.equal(m.get(1)!.booked, 1, "a class on the end date counts");
}

// The manual adjustment sits on top, and may take bookings back off.
{
  const m = packageLedger([pkg({ id: 1, adjustment: 2 })], [bk("2026-06-02")], TODAY);
  assert.equal(m.get(1)!.sessionsUsed, 3);
  const n = packageLedger([pkg({ id: 1, adjustment: -1 })], [bk("2026-06-02"), bk("2026-06-03")], TODAY);
  assert.equal(n.get(1)!.sessionsUsed, 1);
  const z = packageLedger([pkg({ id: 1, adjustment: -3 })], [bk("2026-06-02")], TODAY);
  assert.equal(z.get(1)!.sessionsUsed, 0, "never below 0");
  assert.equal(nextAdjustment(0, 2, -1), -1);
  assert.equal(nextAdjustment(-2, 2, -1), -2, "cannot go below minus the bookings");
  assert.equal(nextAdjustment(0, 0, 1), 1);
}

// Two packages: the oldest takes bookings first, the next one once it is full.
{
  const older = pkg({ id: 10, startDate: "2026-05-20", endDate: "2026-06-20", sessionsTotal: 2 });
  const newer = pkg({ id: 11, startDate: "2026-06-01", endDate: "2026-07-01", sessionsTotal: 5 });
  const m = packageLedger([newer, older], [bk("2026-06-02"), bk("2026-06-03"), bk("2026-06-04"), bk("2026-06-25")], TODAY);
  assert.equal(m.get(10)!.booked, 2, "the oldest fills first");
  assert.equal(m.get(11)!.booked, 2, "then the newer one, and the class after the old one ends");
}

// A manual adjustment uses up room on the oldest package.
{
  const older = pkg({ id: 10, startDate: "2026-05-20", endDate: "2026-06-20", sessionsTotal: 2, adjustment: 2 });
  const newer = pkg({ id: 11 });
  const m = packageLedger([older, newer], [bk("2026-06-02")], TODAY);
  assert.equal(m.get(10)!.booked, 0);
  assert.equal(m.get(11)!.booked, 1);
}

// Every package full: the booking still counts against the oldest, over the limit.
{
  const m = packageLedger([pkg({ id: 1, sessionsTotal: 1 })], [bk("2026-06-02"), bk("2026-06-03")], TODAY);
  assert.equal(m.get(1)!.sessionsUsed, 2);
}

// Unlimited packages take every booking in the window.
{
  const m = packageLedger([pkg({ id: 1, unlimitedSessions: true, sessionsTotal: 0 })], [bk("2026-06-02"), bk("2026-06-03")], TODAY);
  assert.equal(m.get(1)!.booked, 2);
}

// A cancelled package takes no bookings and keeps its status.
{
  const m = packageLedger([pkg({ id: 1, status: "cancelled", adjustment: 1 }), pkg({ id: 2 })], [bk("2026-06-02")], TODAY);
  assert.equal(m.get(1)!.booked, 0);
  assert.equal(m.get(1)!.sessionsUsed, 1);
  assert.equal(m.get(1)!.status, "cancelled");
  assert.equal(m.get(2)!.booked, 1);
}

// Activate on first booking: waits until the first booking, then the validity runs from that class.
{
  const waiting = pkg({ id: 1, activated: false, startDate: "2026-05-01", endDate: "2026-06-01" });
  const before = packageLedger([waiting], [], "2026-08-01");
  assert.equal(before.get(1)!.activated, false);
  assert.equal(before.get(1)!.endDate, null, "no end date until it starts");
  assert.equal(before.get(1)!.status, "active", "a waiting package does not expire");

  const after = packageLedger([waiting], [bk("2026-06-10"), bk("2026-06-20")], TODAY);
  const u = after.get(1)!;
  assert.equal(u.activated, true, "the first booking activates it");
  assert.equal(u.startDate, "2026-06-10");
  assert.equal(u.endDate, "2026-07-10", "one month from the first class");
  assert.equal(u.booked, 2);
  assert.equal(u.status, "active");

  const noPlan = packageLedger([{ ...waiting, validity: null }], [bk("2026-06-10")], TODAY);
  assert.equal(noPlan.get(1)!.endDate, "2026-07-11", "without the plan, the stored span (31 days) moves with it");

  const unlimitedDuration = packageLedger([{ ...waiting, endDate: null }], [bk("2026-06-10")], TODAY);
  assert.equal(unlimitedDuration.get(1)!.endDate, null);
}

// Status reads expired once the end date has passed.
{
  assert.equal(packageStatus("active", true, "2026-06-14", TODAY), "expired");
  assert.equal(packageStatus("active", true, "2026-06-15", TODAY), "active", "the end date is still valid");
  assert.equal(packageStatus("active", true, null, TODAY), "active");
  assert.equal(packageStatus("cancelled", true, "2027-01-01", TODAY), "cancelled");
  const m = packageLedger([pkg({ id: 1, startDate: "2026-04-01", endDate: "2026-05-01" })], [bk("2026-04-10")], TODAY);
  assert.equal(m.get(1)!.status, "expired");
  assert.equal(m.get(1)!.booked, 1, "past bookings still count on an expired package");
}

// Allocation: a started package with room takes the booking before an older waiting one.
{
  const waiting = pkg({ id: 20, activated: false, startDate: "2026-05-01", endDate: "2026-06-01", sessionsTotal: 5 });
  const started = pkg({ id: 21, startDate: "2026-06-01", endDate: "2026-07-01", sessionsTotal: 1 });
  const m = packageLedger([waiting, started], [bk("2026-06-05")], TODAY);
  assert.equal(m.get(21)!.booked, 1, "the started package takes it");
  assert.equal(m.get(20)!.booked, 0);
  assert.equal(m.get(20)!.activated, false, "the waiting one keeps waiting");

  // Once the started one is full, the waiting one takes the next booking and starts on it.
  const n = packageLedger([waiting, started], [bk("2026-06-05"), bk("2026-06-08")], TODAY);
  assert.equal(n.get(21)!.booked, 1);
  assert.equal(n.get(20)!.booked, 1);
  assert.equal(n.get(20)!.activated, true);
  assert.equal(n.get(20)!.startDate, "2026-06-08");

  // Two started packages: the oldest with room first, whatever waits.
  const a = pkg({ id: 30, startDate: "2026-05-20", endDate: "2026-06-20", sessionsTotal: 1 });
  const b = pkg({ id: 31, startDate: "2026-06-01", endDate: "2026-07-01", sessionsTotal: 3 });
  const w = pkg({ id: 32, activated: false, startDate: "2026-05-01", endDate: "2026-06-01" });
  const o = packageLedger([w, b, a], [bk("2026-06-02"), bk("2026-06-03")], TODAY);
  assert.equal(o.get(30)!.booked, 1);
  assert.equal(o.get(31)!.booked, 1);
  assert.equal(o.get(32)!.booked, 0);

  // Every package full: the oldest started one takes it over the limit, not the waiting one.
  const full = pkg({ id: 40, sessionsTotal: 1 });
  const fullWaiting = pkg({ id: 41, activated: false, startDate: "2026-05-01", sessionsTotal: 1, adjustment: 1 });
  const f = packageLedger([fullWaiting, full], [bk("2026-06-02"), bk("2026-06-03")], TODAY);
  assert.equal(f.get(40)!.booked, 2);
  assert.equal(f.get(41)!.activated, false);
}

// The activation window: the plan's validity from the start, the stored span without a plan, none for no end.
{
  const p = pkg({ id: 1, startDate: "2026-05-01", endDate: "2026-06-01" });
  assert.deepEqual(activationWindow(p, "2026-06-10"), { startDate: "2026-06-10", endDate: "2026-07-10" });
  assert.deepEqual(activationWindow({ ...p, validity: null }, "2026-06-10"), { startDate: "2026-06-10", endDate: "2026-07-11" });
  assert.deepEqual(activationWindow({ ...p, endDate: null }, "2026-06-10"), { startDate: "2026-06-10", endDate: null });
}

// Counting start: classes before the instant (Irish wall clock) are left out
// before the ledger runs, so they neither use a credit nor start a waiting package.
{
  // 10 June 2026 11:30 UTC is 12:30 in Dublin (summer time).
  const startedAt = Date.UTC(2026, 5, 10, 11, 30);
  const madeAfter = startedAt + 60_000;
  const early = bk("2026-06-10", "attended", 1, "12:00", madeAfter);
  const onTheDot = bk("2026-06-10", "booked", 1, "12:30", startedAt);
  const later = bk("2026-06-11", "booked", 1, "07:00", madeAfter);
  const before = bk("2026-06-02", "attended", 1, "18:00");
  const kept = bookingsFromCountStart([before, early, onTheDot, later], startedAt);
  assert.deepEqual(kept.map((b) => b.id), [onTheDot.id, later.id], "12:00 Irish is 11:00 UTC, before the start");
  assert.equal(bookingsFromCountStart([before], 0).length, 1, "no start set: every booking counts");

  const waiting = pkg({ id: 1, activated: false, startDate: "2026-05-01", endDate: "2026-06-01" });
  const m = packageLedger([waiting, pkg({ id: 2, adjustment: 3 })], bookingsFromCountStart([before, early], startedAt), TODAY);
  assert.equal(m.get(1)!.activated, false, "an old booking does not start a waiting package");
  assert.equal(m.get(1)!.booked, 0);
  assert.equal(m.get(2)!.booked, 0, "an old booking does not use a credit");
  assert.equal(m.get(2)!.sessionsUsed, 3, "the old manual count stays as the adjustment");
}

// A future class booked before the counting start was counted by hand: it is
// left out. The same class booked after the start counts.
{
  const startedAt = Date.UTC(2026, 5, 10, 11, 30);
  const bookedBefore = bk("2026-06-20", "booked", 1, "18:00", startedAt - 86_400_000);
  const bookedAfter = bk("2026-06-20", "booked", 2, "18:00", startedAt + 86_400_000);
  const sameSecond = bk("2026-06-20", "booked", 2, "19:00", Math.floor(startedAt / 1000) * 1000);
  assert.equal(bookingsFromCountStart([sameSecond], startedAt + 400).length, 1, "created_at is stored to the second: the start's own second counts");
  const kept = bookingsFromCountStart([bookedBefore, bookedAfter], startedAt);
  assert.deepEqual(kept.map((b) => b.id), [bookedAfter.id], "only the booking made after the start counts");
  const m = packageLedger([pkg({ id: 1, adjustment: 1 }), pkg({ id: 2, clientId: 2 })], kept, TODAY);
  assert.equal(m.get(1)!.booked, 0, "booked before the start: not counted again");
  assert.equal(m.get(1)!.sessionsUsed, 1, "the manual count holds it");
  assert.equal(m.get(2)!.booked, 1, "booked after the start: counted");
}

console.log("sessionPackagesModel.test.ts: ok");
