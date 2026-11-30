// Run: npm test -- src/lib/sessionPackagesModel.test.ts
import assert from "node:assert/strict";

import { nextAdjustment, packageLedger, packageStatus, type LedgerBooking, type LedgerPackage } from "./sessionPackagesModel";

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
const bk = (date: string, status = "booked", clientId = 1, startTime = "18:00"): LedgerBooking => ({ id: ++bid, clientId, date, startTime, status });

// Booked and attended classes inside the window count; no-shows, cancelled and outside do not.
{
  const m = packageLedger(
    [pkg({ id: 1 })],
    [bk("2026-06-02", "attended"), bk("2026-06-03"), bk("2026-06-04", "no_show"), bk("2026-06-05", "cancelled"), bk("2026-05-30"), bk("2026-07-02"), bk("2026-06-04", "booked", 2)],
    TODAY,
  );
  assert.equal(m.get(1)!.booked, 2);
  assert.equal(m.get(1)!.sessionsUsed, 2);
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

console.log("sessionPackagesModel.test.ts: ok");
