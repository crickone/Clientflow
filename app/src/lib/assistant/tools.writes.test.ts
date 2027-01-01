// Run: npm test -- src/lib/assistant/tools.writes.test.ts
//
// Adonis's write tools run the same library functions and side effects as
// the staff screens. On a scratch tenant, through the real executeTool:
//   - create_client: activity log + the "new client" automation;
//   - log_payment: the client's lead card moves to won;
//   - create_lead: upsertLead, entry stage with an "agent" stage event;
//   - assign_membership: next billing date, and a second active copy refused;
//   - assign_package: a clinic gets a prepaid package (expiry, sale payment),
//     a gym a session package (end date, activation on first booking);
//   - assign_nutrition_plan / assign_workout_program: their automations.
// And the other places a new client row is made fire "new client":
// a walk-in at booking (lib/appointments/book.ts), a consultation booked
// from a lead (lib/scheduling/bookConsultation.ts), the quick-add form.
// fireTrigger is spied on (the real one sends email); everything else is real.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

const fired: Array<[string, number]> = [];
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in tools.writes.test.ts");
      },
    };
  }
  if (request === "next/cache") return { revalidatePath: () => {}, revalidateTag: () => {} };
  if (request === "@/lib/automations") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      fireTrigger: async (key: string, clientId: number) => {
        fired.push([key, clientId]);
      },
    };
  }
  if (request === "@/lib/auth") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return { ...real, requireUser: async () => ({ id: 1 }) };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const { db } = requireLocal("../db") as typeof import("@/lib/db");
  const schema = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const { and, eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { executeTool, summarizeToolAction } = requireLocal("./tools") as typeof import("./tools");
  const { resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("@/lib/pipeline/stageRepo");
  const { currentStageRecord } = requireLocal("../pipeline/stage") as typeof import("@/lib/pipeline/stage");
  const { setSchedulingMode } = requireLocal("../settings") as typeof import("@/lib/settings");
  const { bookAppointment } = requireLocal("../appointments/book") as typeof import("@/lib/appointments/book");
  const { bookConsultation } = requireLocal("../scheduling/bookConsultation") as typeof import("@/lib/scheduling/bookConsultation");
  const { quickAddClientAction } = requireLocal("../../app/(app)/clients/actions") as typeof import("@/app/clients/actions");

  const slug = "assistant-writes-test";
  const tenantDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(tenantDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Assistant Writes Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const ctx = { tenantId: tid };
  const call = async (name: string, input: Record<string, unknown>) => {
    const r = await runWithTenant(tid, () => executeTool(name, input, ctx));
    return JSON.parse(r.text) as { result?: string; error?: string; clientId?: number; leadId?: number };
  };
  const firedFor = (key: string, clientId: number) => fired.filter(([k, id]) => k === key && id === clientId).length;

  try {
    await runWithTenant(tid, async () => {
      // ── create_client ──
      const made = await call("create_client", { firstName: "Agent", lastName: "Made", email: "agent.made@example.ie" });
      assert.ok(!made.error, made.error);
      const newId = made.clientId!;
      assert.equal(firedFor("new_client_created", newId), 1, "create_client fires the new client automation");
      const logged = db.select().from(schema.activityLog).where(eq(schema.activityLog.type, "client.new")).all();
      assert.ok(logged.some((r) => JSON.parse(r.meta ?? "{}").clientId === newId), "create_client logs the activity");

      // ── log_payment ──
      const [payer] = db.insert(schema.clients).values({ firstName: "Pay", lastName: "Er", phone: "0800 000 001" }).returning().all();
      const [payerLead] = db
        .insert(schema.leads)
        .values({ firstName: "Pay", lastName: "Er", source: "manual", clientId: payer.id, stageId: resolveEntryStageId() ?? undefined })
        .returning()
        .all();
      const paid = await call("log_payment", { clientName: "Pay Er", amountEur: 50, method: "card" });
      assert.ok(!paid.error, paid.error);
      assert.equal(currentStageRecord(payerLead.id)?.role, "won", "log_payment moves the lead card to won");

      // ── create_lead ──
      const lead = await call("create_lead", { firstName: "New", lastName: "Prospect", phone: "0800 000 002", source: "walk-in" });
      assert.ok(!lead.error, lead.error);
      const leadRow = db.select().from(schema.leads).where(eq(schema.leads.id, lead.leadId!)).get()!;
      assert.equal(leadRow.source, "walk-in");
      assert.equal(leadRow.stageId, resolveEntryStageId(), "the lead starts in the entry stage");
      const events = db.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, leadRow.id)).all();
      assert.deepEqual(events.map((e) => [e.toStageId, e.actor]), [[leadRow.stageId, "agent"]], "one stage event, by the agent");

      // ── assign_membership ──
      db.insert(schema.membershipPlans).values({ name: "Gold monthly", priceCents: 5000, billingInterval: "month", billingCount: 1 } as typeof schema.membershipPlans.$inferInsert).run();
      const mem = await call("assign_membership", { clientName: "Agent Made", planName: "Gold", startDate: "2030-01-15" });
      assert.ok(!mem.error, mem.error);
      const cm = db.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.clientId, newId)).all();
      assert.deepEqual(cm.map((m) => [m.startDate, m.nextBillingDate, m.status]), [["2030-01-15", "2030-02-15", "active"]], "the next billing date is set");
      const dup = await call("assign_membership", { clientName: "Agent Made", planName: "Gold" });
      assert.ok(dup.error?.includes("already has that membership active"), `a second active copy is refused: ${JSON.stringify(dup)}`);
      assert.equal(db.select().from(schema.clientMemberships).where(eq(schema.clientMemberships.clientId, newId)).all().length, 1);

      // ── assign_package, clinic (appointments mode): a prepaid package from a template ──
      setSchedulingMode("appointments");
      const [massage] = db
        .insert(schema.therapies)
        .values({ name: "Deep tissue massage", colourHex: "#888888", defaultDurationMinutes: 60, defaultPriceEur: 80 })
        .returning()
        .all();
      db.insert(schema.packageTemplates).values({ name: "Five pack", therapyId: massage.id, totalSessions: 5, priceEur: 350, validityMonths: 6 }).run();
      // No payment method: refused, nothing written, so the approval card can always name the method.
      const noMethod = await call("assign_package", { clientName: "Agent Made", packageName: "five PACK" });
      assert.ok(noMethod.error?.includes("paymentMethod"), `a clinic sale without a method is refused: ${JSON.stringify(noMethod)}`);
      assert.equal(db.select().from(schema.packages).where(eq(schema.packages.clientId, newId)).all().length, 0, "nothing sold on the refusal");
      assert.equal(db.select().from(schema.payments).where(eq(schema.payments.clientId, newId)).all().length, 0, "no payment on the refusal");
      // A lead for the client, to watch the sale move it.
      const [saleLead] = db
        .insert(schema.leads)
        .values({ firstName: "Agent", lastName: "Made", source: "manual", clientId: newId, stageId: resolveEntryStageId() ?? undefined })
        .returning()
        .all();
      const clinicPkg = await call("assign_package", { clientName: "Agent Made", packageName: "five PACK", paymentMethod: "cash" });
      assert.ok(!clinicPkg.error, clinicPkg.error);
      const pk = db.select().from(schema.packages).where(eq(schema.packages.clientId, newId)).all();
      assert.equal(pk.length, 1, "a clinic package row");
      assert.deepEqual([pk[0].therapyId, pk[0].totalSessions, pk[0].pricePaidEur, pk[0].packageName], [massage.id, 5, 350, "Five pack"]);
      assert.ok(pk[0].expiryDate > pk[0].purchaseDate, "with an expiry date");
      const sale = db.select().from(schema.payments).where(and(eq(schema.payments.clientId, newId), eq(schema.payments.packageId, pk[0].id))).all();
      assert.deepEqual(sale.map((p) => [p.amountEur, p.paymentMethod]), [[350, "cash"]], "the sale is recorded");
      assert.equal(db.select().from(schema.payments).where(eq(schema.payments.clientId, newId)).all().length, 1, "exactly one payment for the sale");
      assert.equal(currentStageRecord(saleLead.id)?.role, "won", "the sale moves the lead card to won (onPaymentRecorded)");
      assert.equal(
        summarizeToolAction("assign_package", { clientName: "Agent Made", packageName: "five PACK", paymentMethod: "cash" }),
        "Sell five PACK to Agent Made and record the sale (cash, €350.00)",
        "the clinic card names the method and the price",
      );
      assert.equal(db.select().from(schema.clientPackages).where(eq(schema.clientPackages.clientId, newId)).all().length, 0, "no gym package for a clinic");

      // ── assign_package, gym (timetable mode): a session package from the catalogue ──
      setSchedulingMode("timetable");
      db.insert(schema.packagePlans)
        .values({ name: "Ten class pass", priceCents: 9000, sessionsQuantity: 10, expirationCount: 3, expirationInterval: "month", activateOnFirstBooking: true } as typeof schema.packagePlans.$inferInsert)
        .run();
      assert.equal(
        summarizeToolAction("assign_package", { clientName: "Agent Made", packageName: "Ten class", paymentMethod: "card" }),
        "Give Agent Made the Ten class",
        "a gym card does not mention a payment method",
      );
      const gymPkg = await call("assign_package", { clientName: "Agent Made", packageName: "Ten class", paymentMethod: "card" });
      assert.ok(!gymPkg.error, gymPkg.error);
      const cp = db.select().from(schema.clientPackages).where(eq(schema.clientPackages.clientId, newId)).all();
      assert.equal(cp.length, 1, "a gym package row");
      assert.ok(cp[0].endDate && cp[0].endDate > cp[0].startDate, "with an end date");
      assert.equal(cp[0].activated, false, "activated on the first booking");
      assert.equal(db.select().from(schema.packages).where(eq(schema.packages.clientId, newId)).all().length, 1, "no new clinic package for a gym");
      assert.equal(db.select().from(schema.payments).where(eq(schema.payments.clientId, newId)).all().length, 1, "a gym package adds no payment row");

      // ── assign_nutrition_plan / assign_workout_program ──
      db.insert(schema.nutritionPlans).values({ title: "Lean plan", type: "macro", status: "active" }).run();
      db.insert(schema.workoutPrograms).values({ title: "Strength block", type: "simple", status: "active" }).run();
      const np = await call("assign_nutrition_plan", { clientName: "Agent Made", planTitle: "Lean" });
      assert.ok(!np.error, np.error);
      assert.equal(firedFor("nutrition_plan_added", newId), 1, "nutrition plan automation");
      const wp = await call("assign_workout_program", { clientName: "Agent Made", programTitle: "Strength" });
      assert.ok(!wp.error, wp.error);
      assert.equal(firedFor("workout_plan_added", newId), 1, "workout plan automation");
      await call("assign_workout_program", { clientName: "Agent Made", programTitle: "Strength" });
      assert.equal(firedFor("workout_plan_added", newId), 1, "not again for a program already assigned");

      // ── other places a new client row is made ──
      setSchedulingMode("appointments");
      const walkIn = await bookAppointment({
        walkIn: { firstName: "Walk", lastName: "In" },
        date: "2030-01-07",
        startTime: "09:00",
        durationMinutes: 60,
        therapyIds: [massage.id],
        totalPriceEur: 80,
        paymentMethod: "cash",
      });
      assert.ok(walkIn.ok, JSON.stringify(walkIn));
      assert.equal(firedFor("new_client_created", walkIn.clientId), 1, "a walk-in at booking");
      const existing = await bookAppointment({
        clientId: newId,
        date: "2030-01-07",
        startTime: "11:00",
        durationMinutes: 60,
        therapyIds: [massage.id],
        totalPriceEur: 80,
        paymentMethod: "cash",
      });
      assert.ok(existing.ok, JSON.stringify(existing));
      assert.equal(firedFor("new_client_created", newId), 1, "not for an existing client");

      const { setKey } = requireLocal("../settings") as typeof import("@/lib/settings");
      setKey("consultation_therapy_ids", [massage.id]);
      setKey("consultation_minutes", 30);
      const [consultLead] = db.insert(schema.leads).values({ firstName: "Consult", lastName: "Lead", source: "manual", phone: "0800 000 003" }).returning().all();
      const consult = bookConsultation({ leadId: consultLead.id, date: "2030-01-07", startTime: "13:00" });
      assert.ok(consult.ok, JSON.stringify(consult));
      assert.equal(firedFor("new_client_created", consult.clientId), 1, "a consultation that converts a lead");

      const fd = new FormData();
      fd.set("firstName", "Quick");
      fd.set("lastName", "Add");
      fd.set("phone", "0800 000 004");
      const quick = await quickAddClientAction(fd);
      assert.equal(firedFor("new_client_created", quick.id), 1, "the quick-add form");
    });
    console.log("assistant/tools.writes.test.ts: all assertions passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(tenantDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
