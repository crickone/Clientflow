// Run: npm test -- src/lib/appointments/notificationsModel.test.ts
import assert from "node:assert/strict";

import {
  appointmentLogSubject,
  appointmentReminderDue,
  formatAppointmentDay,
  formatDepositLine,
  isFutureAppointment,
} from "./notificationsModel";

// December: Dublin = UTC
const utc = (iso: string) => new Date(iso).getTime();

// 24h reminder fires ~24h ahead during daytime
assert.equal(
  appointmentReminderDue("2026-12-17", "14:00", utc("2026-12-16T14:00:00Z")),
  "24h",
  "24h before at 14:00 triggers 24h reminder",
);
assert.equal(
  appointmentReminderDue("2026-12-17", "14:00", utc("2026-12-16T17:30:00Z")),
  "24h",
  "20.5h before still triggers 24h reminder",
);
assert.equal(
  appointmentReminderDue("2026-12-17", "07:00", utc("2026-12-16T06:00:00Z")),
  null,
  "never sends 24h reminder before 09:00 Dublin",
);

// 2h reminder fires ~2h ahead
assert.equal(
  appointmentReminderDue("2026-12-17", "14:00", utc("2026-12-17T12:00:00Z")),
  "2h",
  "2h before triggers 2h reminder",
);
assert.equal(
  appointmentReminderDue("2026-12-17", "14:00", utc("2026-12-17T13:30:00Z")),
  null,
  "30 mins before is past the 2h window",
);

// Deposit wording
assert.equal(
  formatDepositLine(20, 80),
  " Deposit received: €20 (€60 balance due on the day).",
);
assert.equal(formatDepositLine(80, 80), "", "paid in full omits deposit line");
assert.equal(formatDepositLine(0, 80), "", "no deposit omits deposit line");

// Future appointment guard
assert.equal(isFutureAppointment("2026-12-17", "14:00", utc("2026-12-16T12:00:00Z")), true);
assert.equal(isFutureAppointment("2026-12-15", "10:00", utc("2026-12-16T12:00:00Z")), false);

// Subject formatting & dedupe key stability
assert.ok(formatAppointmentDay("2026-12-17").includes("17"));
assert.ok(appointmentLogSubject("confirm", 58, "2026-12-17", "14:00").includes("(#58)"));

console.log("notificationsModel: all checks passed");
