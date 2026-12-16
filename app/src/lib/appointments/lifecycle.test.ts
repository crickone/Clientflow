// Run: npm test -- src/lib/appointments/lifecycle.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";
import { eq } from "drizzle-orm";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
let receiptEmailCalls = 0;
let stubTenantId: number | null = null;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "@/lib/automations") return { fireTrigger: async () => {} };
  if (request === "@/lib/receipts/email") {
    return {
      currentTenantIdOrNull: () => stubTenantId,
      receiptsForCompletedAppointment: async () => {},
      emailReceiptsAutomatically: async () => {
        receiptEmailCalls++;
        return 1;
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const req = createRequire(import.meta.url);
const { controlSqlite } = req("../db/control");
const { db } = req("../db");
const { runWithTenant } = req("../db/tenant");
const schema = req("../db/schema");
const { bookAppointment } = req("./book") as typeof import("./book");
const {
  appointmentDepositStatus,
  collectAppointmentBalance,
  deleteAppointment,
  rescheduleAppointment,
  transitionAppointmentStatus,
} = req("./lifecycle") as typeof import("./lifecycle");
const { saveEntityCustomFieldMap, getEntityCustomFields } = req("../customFields/store") as typeof import("../customFields/store");

const slug = `appt-lifecycle-${Date.now()}`;
const dbFile = `${slug}.db`;
const { id: tid } = controlSqlite
  .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
  .get(slug, "Appt Lifecycle Test", dbFile) as { id: number };

async function main() {
  try {
    await runWithTenant(tid, async () => {
      // Seed an active therapy and opening hours (Mon-Sun 08:00-20:00)
      const therapy = db
        .insert(schema.therapies)
        .values({
          name: "Infrared Therapy",
          colourHex: "#f97316",
          defaultDurationMinutes: 30,
          defaultPriceEur: 50,
          isActive: true,
        })
        .returning()
        .get();

      const res = db
        .insert(schema.resources)
        .values({ name: "Infrared Room", concurrency: 1 })
        .returning()
        .get();
      db.insert(schema.therapyResources)
        .values({ therapyId: therapy.id, resourceId: res.id })
        .run();

      // Use a future Wednesday so opening hours (default Mon-Fri 09:00-18:00) always apply
      const date = "2027-06-09";
      const date2 = "2027-06-10";

      // 1. Unpaid (pay-at-clinic) booking via bookAppointment creates zero payment rows
      const client = db
        .insert(schema.clients)
        .values({ firstName: "Declan", lastName: "Bourke", phone: "+353871112233", email: "declan@example.test" })
        .returning()
        .get();

      const unpaid = await bookAppointment({
        clientId: client.id,
        date,
        startTime: "10:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 50,
        paymentMethod: "unpaid",
      });
      assert.equal(unpaid.ok, true, "unpaid booking succeeds");
      if (!unpaid.ok) throw new Error("expected ok");
      const pays = db.select().from(schema.payments).where(eq(schema.payments.appointmentId, unpaid.id)).all();
      assert.equal(pays.length, 0, "unpaid booking writes no cash payment row");

      // 2. Nameless lead matching a named client's phone is refused (household guard)
      const namelessLead = db
        .insert(schema.leads)
        .values({ source: "whatsapp", firstName: null, lastName: null, phone: "+353871112233", status: "new" })
        .returning()
        .get();

      const refusedNameless = await bookAppointment({
        leadId: namelessLead.id,
        date,
        startTime: "11:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 50,
        paymentMethod: "unpaid",
      });
      assert.equal(refusedNameless.ok, false, "nameless household-collision lead refused");

      // 3. Named lead booking clashes at 10:00 -> NO client created or linked (atomic before write)
      const namedLead = db
        .insert(schema.leads)
        .values({ source: "facebook", firstName: "Peggy", lastName: "Lahart", phone: "+353879998877", email: "peggy@example.test", status: "new" })
        .returning()
        .get();
      saveEntityCustomFieldMap("lead", namedLead.id, { pain_scale: "4" }, "facebook", db);

      const clash = await bookAppointment({
        leadId: namedLead.id,
        date,
        startTime: "10:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 50,
        paymentMethod: "unpaid",
      });
      assert.equal(clash.ok, false, "slot clash refused");
      const leadAfterClash = db.select().from(schema.leads).where(eq(schema.leads.id, namedLead.id)).get()!;
      assert.equal(leadAfterClash.clientId, null, "lead not converted on failed slot clash");

      // Now book Peggy at a free slot 11:00 -> links lead & copies custom fields!
      const leadBook = await bookAppointment({
        leadId: namedLead.id,
        date,
        startTime: "11:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 50,
        paymentMethod: "unpaid",
      });
      assert.equal(leadBook.ok, true);
      if (!leadBook.ok) throw new Error("expected ok");
      const peggyFields = getEntityCustomFields("client", leadBook.clientId, {}, db);
      assert.equal(peggyFields.find((f) => f.key === "pain_scale")?.value, "4", "custom fields carried to new client");

      // 4. Complete a package-paid appointment, then CANCEL via transitionAppointmentStatus -> refunds package credit & removes sessions
      const pkg = db
        .insert(schema.packages)
        .values({
          clientId: leadBook.clientId,
          therapyId: therapy.id,
          packageName: "5x Infrared",
          totalSessions: 5,
          sessionsUsed: 0,
          pricePaidEur: 175,
          purchaseDate: "2026-12-15",
          expiryDate: "2028-01-01",
          isActive: true,
        })
        .returning()
        .get();

      const pkgBook = await bookAppointment({
        clientId: leadBook.clientId,
        date,
        startTime: "12:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 35,
        paymentMethod: "package",
        packageId: pkg.id,
      });
      assert.equal(pkgBook.ok, true);
      if (!pkgBook.ok) throw new Error("expected ok");

      const comp = await transitionAppointmentStatus({ appointmentId: pkgBook.id, status: "completed" });
      assert.equal(comp.ok, true);
      assert.equal(db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id)).get()!.sessionsUsed, 1);

      const canc = await transitionAppointmentStatus({ appointmentId: pkgBook.id, status: "cancelled" });
      assert.equal(canc.ok, true);
      assert.equal(db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id)).get()!.sessionsUsed, 0, "cancelling completed appt refunds package credit");
      assert.equal(db.select().from(schema.sessions).where(eq(schema.sessions.appointmentId, pkgBook.id)).all().length, 0, "orphaned sessions removed");

      // 5. Reopening a cancelled appointment checks Booking rules (refused if another booking took the slot)
      const replacement = await bookAppointment({
        clientId: client.id,
        date,
        startTime: "12:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 50,
        paymentMethod: "unpaid",
      });
      assert.equal(replacement.ok, true);
      const badReopen = await transitionAppointmentStatus({ appointmentId: pkgBook.id, status: "confirmed" });
      assert.equal(badReopen.ok, false, "confirming cancelled booking whose slot is taken is refused");

      // 6. Deleting a completed package-paid appointment refunds package credit
      const pkgBook2 = await bookAppointment({
        clientId: leadBook.clientId,
        date,
        startTime: "13:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 35,
        paymentMethod: "package",
        packageId: pkg.id,
      });
      assert.equal(pkgBook2.ok, true);
      if (!pkgBook2.ok) throw new Error("expected ok");
      await transitionAppointmentStatus({ appointmentId: pkgBook2.id, status: "completed" });
      assert.equal(db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id)).get()!.sessionsUsed, 1);
      deleteAppointment(pkgBook2.id);
      assert.equal(db.select().from(schema.packages).where(eq(schema.packages.id, pkg.id)).get()!.sessionsUsed, 0, "deleting completed appt refunds package credit");

      // 7. Rescheduling moves active booking (including overlapping same-day shifts), restores no_show -> scheduled, and refuses completed/cancelled
      const moved = await rescheduleAppointment({ appointmentId: unpaid.id, date: date2, startTime: "14:00" });
      assert.equal(moved.ok, true);
      if (moved.ok) {
        assert.equal(moved.appointment.date, date2);
        assert.equal(moved.appointment.startTime, "14:00");
        assert.equal(moved.endTime, "14:30");
      }
      const shifted = await rescheduleAppointment({ appointmentId: unpaid.id, date: date2, startTime: "14:15" });
      assert.equal(shifted.ok, true, "same-day overlapping shift excludes the booking itself");
      if (shifted.ok) assert.equal(shifted.endTime, "14:45");

      await transitionAppointmentStatus({ appointmentId: unpaid.id, status: "no_show" });
      const reopenedMove = await rescheduleAppointment({ appointmentId: unpaid.id, date: date2, startTime: "15:00" });
      assert.equal(reopenedMove.ok, true);
      if (reopenedMove.ok) {
        assert.equal(reopenedMove.appointment.status, "scheduled", "rescheduling a no_show restores status to scheduled");
      }

      const badMove = await rescheduleAppointment({ appointmentId: pkgBook.id, date: date2, startTime: "15:00" });
      assert.equal(badMove.ok, false, "cannot reschedule cancelled appointment");

      // 8. Deposit standing excludes package sales & redemptions; collectAppointmentBalance settles and emails receipt
      stubTenantId = tid;
      const depBook = await bookAppointment({
        clientId: client.id,
        date: date2,
        startTime: "16:00",
        durationMinutes: 30,
        therapyIds: [therapy.id],
        totalPriceEur: 80,
        paymentMethod: "deposit",
        depositAmountEur: 30,
        depositMethod: "card",
      });
      assert.equal(depBook.ok, true);
      if (!depBook.ok) throw new Error("expected ok");

      // Attach a package-sale row (packageId != null) to prove deposit standing excludes it
      db.insert(schema.payments)
        .values({
          clientId: client.id,
          appointmentId: depBook.id,
          packageId: pkg.id,
          amountEur: 350,
          paymentMethod: "card",
          notes: "Package signup at booking",
        })
        .run();

      const depStanding = appointmentDepositStatus({ id: depBook.id, status: "scheduled", totalPriceEur: 80 });
      assert.equal(depStanding.isPartial, true);
      assert.equal(depStanding.paidEur, 30, "package sale payment must not distort appointment deposit standing");
      assert.equal(depStanding.balanceDueEur, 50);

      // Mark completed first, then collect remaining €50 -> must settle in full AND email receipt
      await transitionAppointmentStatus({ appointmentId: depBook.id, status: "completed" });
      const prevEmailCalls = receiptEmailCalls;
      const settled = await collectAppointmentBalance({
        appointmentId: depBook.id,
        amountEur: 50,
        paymentMethod: "cash",
      });
      assert.equal(settled.ok, true);
      if (!settled.ok) throw new Error("expected ok");
      await settled.emailing;
      assert.equal(settled.paidEur, 80);
      assert.equal(settled.balanceDueEur, 0);
      assert.equal(settled.fullyPaid, true);
      assert.equal(receiptEmailCalls, prevEmailCalls + 1, "post-completion balance settlement emails receipt");

      const afterStanding = appointmentDepositStatus({ id: depBook.id, status: "completed", totalPriceEur: 80 });
      assert.equal(afterStanding.isPartial, false);
      assert.equal(afterStanding.balanceDueEur, 0);

      // Cancelled appointment refuses balance collection
      const badCollect = await collectAppointmentBalance({
        appointmentId: pkgBook.id,
        amountEur: 20,
        paymentMethod: "cash",
      });
      assert.equal(badCollect.ok, false, "cancelled appointment refuses balance collection");
    });

    console.log("appointments/lifecycle.test.ts: all assertions passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    const full = path.join(process.cwd(), "data", dbFile);
    for (const suf of ["", "-wal", "-shm"]) {
      try { fs.rmSync(full + suf, { force: true }); } catch {}
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
