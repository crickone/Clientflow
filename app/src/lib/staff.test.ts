// Run: npm test -- src/lib/staff.test.ts
//
// Staff payroll. The pure rules (lib/staffPayModel): fixed pay is a monthly
// amount prorated to the dates. Then payroll on a scratch business: hourly
// pay reads rota shifts when the person has any in the dates, otherwise the
// classes they taught (matched by instructor name); per-session pay counts
// their classes.
import "./leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const { fixedPayForRange, grossPay } = requireLocal("./staffPayModel") as typeof import("./staffPayModel");
const h = requireLocal("./leadFlows/testing/harness") as typeof import("./leadFlows/testing/harness");
const { runWithTenant } = requireLocal("./db/tenant") as typeof import("./db/tenant");
const { db, schema } = requireLocal("./db") as typeof import("./db");
const { payrollMetrics } = requireLocal("./staff") as typeof import("./staff");

let n = 0;
const ok = (cond: boolean, name: string) => {
  assert.ok(cond, name);
  n++;
};

// ── pure rules ──
ok(fixedPayForRange(300000, "2030-06-01", "2030-06-30") === 300000, "a whole month pays the monthly rate");
ok(fixedPayForRange(300000, "2030-06-01", "2030-06-15") === 150000, "half of June pays half");
ok(fixedPayForRange(300000, "2030-01-01", "2030-02-28") === 600000, "two whole months pay twice");
ok(fixedPayForRange(310000, "2030-01-31", "2030-02-01") === Math.round(310000 / 31 + 310000 / 28), "a range across a month end pays each month's share");
ok(fixedPayForRange(300000, "2030-06-10", "2030-06-01") === 0, "an upside-down range pays nothing");
ok(fixedPayForRange(366000, "2032-02-01", "2032-02-29") === 366000, "a leap February is a whole month");
ok(grossPay({ payType: "per_session", rateCents: 2500, sessions: 4, hours: 9, fromIso: "2030-06-01", toIso: "2030-06-30" }) === 10000, "per session");
ok(grossPay({ payType: "per_hour", rateCents: 2000, sessions: 4, hours: 7.5, fromIso: "2030-06-01", toIso: "2030-06-30" }) === 15000, "per hour");

// ── payroll on a scratch business ──
const s = h.makeScratchTenant("staff-payroll-test");
(async () => {
  try {
    await runWithTenant(s.tid, async () => {
      const person = (name: string, payType: "per_session" | "per_hour" | "fixed", payRateCents: number) =>
        db.insert(schema.staff).values({ name, payType, payRateCents }).returning({ id: schema.staff.id }).get().id;
      const klass = (date: string, instructor: string, startTime = "07:00", endTime = "08:00", staffId?: number) =>
        db.insert(schema.classSessions).values({ date, startTime, endTime, name: "Spin", instructor, staffId: staffId ?? null }).run();
      const shift = (staffId: number, date: string, start: string, end: string) =>
        db.insert(schema.staffShifts).values({ staffId, date, start, end }).run();

      // Rory: hourly, on the rota 2 x 8h in the dates, also teaches one class (inside his shift).
      const rory = person("Rory Example", "per_hour", 2000);
      shift(rory, "2030-06-03", "09:00", "17:00");
      shift(rory, "2030-06-04", "09:00", "17:00");
      shift(rory, "2030-07-01", "09:00", "17:00"); // outside the dates
      klass("2030-06-03", "Rory Example");
      // Cara: hourly, no rota shifts, teaches two 1.5h classes.
      const cara = person("Cara Example", "per_hour", 2000);
      klass("2030-06-05", "cara example ", "18:00", "19:30");
      klass("2030-06-06", "Cara Example", "18:00", "19:30");
      // Sean: per session, three classes (2 by legacy name, 1 by staff_id FK with nickname).
      const sean = person("Sean Example", "per_session", 2500);
      klass("2030-06-07", "Sean Example");
      klass("2030-06-08", "Sean Example");
      klass("2030-06-09", "Coach Seanie", "07:00", "08:00", sean);
      // Fiona: fixed monthly salary.
      const fiona = person("Fiona Example", "fixed", 300000);

      const rows = new Map(payrollMetrics("2030-06-01", "2030-06-15").map((r) => [r.staffId, r]));
      const r = rows.get(rory)!;
      ok(r.hoursFrom === "rota" && r.hours === 16 && r.grossCents === 32000, "hourly pay reads rota shifts in the dates");
      const c = rows.get(cara)!;
      ok(c.hoursFrom === "classes" && c.hours === 3 && c.grossCents === 6000, "no shifts: hourly pay reads their classes");
      const se = rows.get(sean)!;
      ok(se.sessions === 3 && se.grossCents === 7500, "per-session pay counts their classes");
      const f = rows.get(fiona)!;
      ok(f.grossCents === 150000, "fixed pay is prorated to the dates");
      ok(payrollMetrics("2030-06-01", "2030-06-30").find((x) => x.staffId === fiona)!.grossCents === 300000, "a whole month of fixed pay is the rate");
    });
    console.log(`staff payroll: ${n} checks passed.`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
