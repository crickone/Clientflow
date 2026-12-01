// Run: npm test -- src/lib/assistant/tools.createAppointment.test.ts
//
// Adonis's create_appointment books through lib/appointments/book.ts, the
// function the booking screen (POST /api/appointments) calls. Checked on a
// scratch tenant through the real executeTool dispatcher:
//   1. the appointment carries its treatments, and their length sets the end;
//   2. a prepaid session pays by default: a EUR 0 package payment, valued at
//      what the package cost per session, and the package has one less left;
//   3. the client's lead card moves to booked;
//   4. a clash with the same machine is refused with the slot check's reason;
//   5. treatment names resolve case-insensitively; unknown or ambiguous
//      names are refused with the options;
//   6. with no prepaid session for the treatment the default is refused, and
//      usePackage false books it paid at the list price;
//   7. the approval card reads "Book <client> for <treatments> on <date> at
//      <time>, using 1 prepaid session".
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in tools.createAppointment.test.ts");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const { db } = requireLocal("../db") as typeof import("@/lib/db");
  const schema = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { executeTool, summarizeToolAction } = requireLocal("./tools") as typeof import("./tools");
  const { check } = requireLocal("../scheduling/bookingRules") as typeof import("@/lib/scheduling/bookingRules");
  const { dayPlan } = requireLocal("../scheduling/bookingRulesRepo") as typeof import("@/lib/scheduling/bookingRulesRepo");
  const { usablePackages } = requireLocal("../packageBalance") as typeof import("@/lib/packageBalance");
  const { resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("@/lib/pipeline/stageRepo");
  const { currentStageRecord } = requireLocal("../pipeline/stage") as typeof import("@/lib/pipeline/stage");

  const slug = "assistant-create-appointment-test";
  const tenantDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(tenantDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Assistant Create Appointment Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const ctx = { tenantId: tid };

  const call = async (input: Record<string, unknown>) => {
    const r = await runWithTenant(tid, () => executeTool("create_appointment", input, ctx));
    return JSON.parse(r.text) as { result?: string; error?: string; appointmentId?: number };
  };

  try {
    await runWithTenant(tid, async () => {
      const [massage] = db
        .insert(schema.therapies)
        .values({ name: "Deep tissue massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 })
        .returning()
        .all();
      const [wrap] = db
        .insert(schema.therapies)
        .values({ name: "Deep heat wrap", colourHex: "#888888", defaultDurationMinutes: 30, defaultPriceEur: 40 })
        .returning()
        .all();
      const [client] = db.insert(schema.clients).values({ firstName: "Test", lastName: "Client", phone: "0800 000 000" }).returning().all();
      const [lead] = db
        .insert(schema.leads)
        .values({ firstName: "Test", lastName: "Client", source: "manual", clientId: client.id, stageId: resolveEntryStageId() ?? undefined })
        .returning()
        .all();
      const [pkg] = db
        .insert(schema.packages)
        .values({
          clientId: client.id,
          therapyId: massage.id,
          packageName: "Test bundle",
          totalSessions: 2,
          pricePaidEur: 120,
          purchaseDate: "2029-12-01",
          expiryDate: "2030-12-31",
        })
        .returning()
        .all();
      const left = () => usablePackages(client.id, "2030-01-07").find((p) => p.id === pkg.id)?.available ?? 0;
      assert.equal(left(), 2, "two prepaid sessions to start");
      const apptCount = () => db.select().from(schema.appointments).all().length;

      // 1-3. A prepaid session pays by default; 2030-01-07 is a Monday, open 08:00-20:00.
      const booked = await call({ clientName: "Test Client", treatments: ["deep tissue MASSAGE"], date: "2030-01-07", startTime: "09:00" });
      assert.ok(!booked.error, `create_appointment should book: ${booked.error}`);
      assert.equal(typeof booked.appointmentId, "number");
      const appt = db.select().from(schema.appointments).where(eq(schema.appointments.id, booked.appointmentId!)).get()!;
      assert.deepEqual(JSON.parse(appt.therapyIds ?? "[]"), [massage.id], "the appointment carries its treatment");
      assert.deepEqual([appt.clientId, appt.startTime, appt.endTime, appt.status], [client.id, "09:00", "10:00", "scheduled"], "the treatment's length sets the end");
      assert.equal(appt.totalPriceEur, 60, "valued at what the package cost per session");
      const pays = db.select().from(schema.payments).where(eq(schema.payments.appointmentId, appt.id)).all();
      assert.deepEqual(pays.map((p) => [p.paymentMethod, p.amountEur, p.packageId]), [["package", 0, pkg.id]]);
      assert.equal(left(), 1, "the package has one session less");
      assert.equal(currentStageRecord(lead.id)?.role, "booked", "the lead card moves to booked");
      const info = JSON.parse((await runWithTenant(tid, () => executeTool("get_client", { name: "Test Client" }, ctx))).text) as {
        clients: { prepaidSessions: { treatment: string; left: number }[] }[];
      };
      assert.deepEqual(info.clients[0].prepaidSessions.map((p) => [p.treatment, p.left]), [["Deep tissue massage", 1]], "get_client shows the prepaid sessions left");

      // 4. The same machine at an overlapping time is refused.
      const before = apptCount();
      const clash = await call({ clientName: "Test Client", treatments: [massage.id], date: "2030-01-07", startTime: "09:30" });
      assert.ok(clash.error && clash.error.startsWith("Cannot book 2030-01-07 at 09:30:"), `a clash is refused: ${JSON.stringify(clash)}`);
      const slotCheck = check(dayPlan("2030-01-07"), { start: "09:30", durationMinutes: 60, therapyIds: [massage.id] });
      assert.ok(!slotCheck.ok, "the slot check itself refuses the overlap");
      assert.ok(slotCheck.reason, "the slot check gives a reason");
      assert.equal(clash.error, `Cannot book 2030-01-07 at 09:30: ${slotCheck.reason}`, "the refusal carries the slot check's reason");
      assert.equal(apptCount(), before, "nothing written for the clash");
      assert.equal(left(), 1, "the refused booking holds no session");

      // 5. Unknown and ambiguous treatment names.
      const unknown = await call({ clientName: "Test Client", treatments: ["Reiki"], date: "2030-01-07", startTime: "12:00" });
      assert.ok(unknown.error?.includes('"Reiki"') && unknown.error.includes("Deep tissue massage") && unknown.error.includes("Deep heat wrap"), `unknown lists the options: ${unknown.error}`);
      const ambiguous = await call({ clientName: "Test Client", treatments: ["deep"], date: "2030-01-07", startTime: "12:00" });
      assert.ok(ambiguous.error?.includes("Deep tissue massage") && ambiguous.error.includes("Deep heat wrap"), `ambiguous lists the matches: ${ambiguous.error}`);
      const missing = await call({ clientName: "Test Client", date: "2030-01-07", startTime: "12:00" });
      assert.ok(missing.error, "treatments are required");
      assert.equal(apptCount(), before, "nothing written for bad treatments");

      // 6. No prepaid session for the wrap: the default is refused, usePackage false books it paid.
      const noPkg = await call({ clientName: "Test Client", treatments: ["deep heat wrap"], date: "2030-01-07", startTime: "12:00" });
      assert.ok(noPkg.error?.includes("no prepaid session"), `refused without a prepaid session: ${noPkg.error}`);
      assert.equal(apptCount(), before);
      const paid = await call({ clientName: "Test Client", treatments: ["Deep heat wrap"], date: "2030-01-07", startTime: "12:00", usePackage: false, paymentMethod: "card" });
      assert.ok(!paid.error, `usePackage false books: ${paid.error}`);
      const paidAppt = db.select().from(schema.appointments).where(eq(schema.appointments.id, paid.appointmentId!)).get()!;
      assert.deepEqual([paidAppt.endTime, paidAppt.totalPriceEur], ["12:30", 40], "the list price and length");
      const paidPays = db.select().from(schema.payments).where(eq(schema.payments.appointmentId, paidAppt.id)).all();
      assert.deepEqual(paidPays.map((p) => [p.paymentMethod, p.amountEur, p.packageId]), [["card", 40, null]]);
      const priced = await call({ clientName: "Test Client", treatments: [wrap.id], date: "2030-01-07", startTime: "14:00", usePackage: false, priceEur: 35 });
      assert.ok(!priced.error, `priced booking: ${priced.error}`);
      const pricedPays = db.select().from(schema.payments).where(eq(schema.payments.appointmentId, priced.appointmentId!)).all();
      assert.deepEqual(pricedPays.map((p) => [p.paymentMethod, p.amountEur]), [["cash", 35]], "priceEur and the cash default");
    });

    // 7. The approval card.
    assert.equal(
      summarizeToolAction("create_appointment", { clientName: "Test Client", treatments: ["Deep tissue massage"], date: "2030-01-07", startTime: "09:00" }),
      "Book Test Client for Deep tissue massage on 2030-01-07 at 09:00, using 1 prepaid session",
    );
    assert.equal(
      summarizeToolAction("create_appointment", { clientName: "Test Client", treatments: ["Deep heat wrap", "Deep tissue massage"], date: "2030-01-07", startTime: "12:00", usePackage: false, paymentMethod: "card", priceEur: 35 }),
      "Book Test Client for Deep heat wrap and Deep tissue massage on 2030-01-07 at 12:00, paid by card (€35)",
    );
    console.log("assistant/tools.createAppointment.test.ts: all assertions passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(tenantDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
