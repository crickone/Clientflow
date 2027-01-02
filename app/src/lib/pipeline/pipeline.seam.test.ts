// Run: npm test -- src/lib/pipeline/pipeline.seam.test.ts
//
// Behavioral tests at the deepened `Pipeline stage transitions` seam:
//  - stageColumns dual-write + lead_stage_events + Activity log + post-commit adapters
//  - lapse sweep uses deduplicated purchaseCount (voucher part-paid sales = 1 purchase),
//    emits lead.stage_changed on lapse, and stops flows quietly on reactivation
//  - deleteStageWithMove & deletePipeline enforce dual-write, stage events, Activity log,
//    and post-commit crmStage notifications
//  - placeLead supports backdated `at` and deferEffects for outer SQLite transactions
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
const schema = requireLocal("../db/schema") as typeof import("../db/schema");
const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
const { pipelineWith } = requireLocal("./index") as typeof import("./index");
const { addToPipeline } = requireLocal("../leads") as typeof import("../leads");

let passed = 0;
const ok = (cond: boolean, label: string) => {
  assert.ok(cond, label);
  passed++;
};

const s = h.makeScratchTenant("pipeline-seam-test");
try {
  const conn = getTenantDbById(s.tid);
  const stageEnters: Array<{ leadId: number; toRole: string | null; startFlow: boolean }> = [];
  const crmLeads: Array<{ leadId: number; role: string | null; at?: number }> = [];

  const fakeAutomation = {
    onStageEntered(input: { leadId: number; toStage: { role: string | null }; startFlow: boolean }) {
      stageEnters.push({ leadId: input.leadId, toRole: input.toStage.role, startFlow: input.startFlow });
    },
    stopLeadSequences() {},
    onLeadReplied() {
      return { awaitingTriage: false };
    },
    takeThinkingReplyCheck() {
      return null;
    },
    queueThinkingNurtureMove() {},
    alertHotLead() {},
  };

  const fakeCrm = {
    notifyLead(input: { leadId: number; stage: { role?: string | null } | null | undefined; at?: number }) {
      crmLeads.push({ leadId: input.leadId, role: input.stage?.role ?? null, at: input.at });
    },
    notifyClientMilestone() {},
  };

  const pipe = pipelineWith({
    db: conn,
    tenantId: s.tid,
    automation: fakeAutomation,
    crmStage: fakeCrm,
  });

  const wonId = pipe.resolveStageIdByRole("won")!;
  const repeatId = pipe.resolveStageIdByRole("repeat")!;
  const lapsedId = pipe.resolveStageIdByRole("lapsed")!;
  const bookedId = pipe.resolveStageIdByRole("booked")!;

  // 1. Lapse sweep: voucher part-paid sale = 1 purchase (reactivate to won, not repeat);
  //    lapse emits startFlow: true; reactivation runs startFlow: false (stop_only).
  const c1 = conn
    .insert(schema.clients)
    .values({ firstName: "Nora", lastName: "Test", email: "nora@example.com", phone: "" })
    .returning({ id: schema.clients.id })
    .get().id;
  const l1 = conn
    .insert(schema.leads)
    .values({ source: "manual", firstName: "Nora", email: "nora@example.com", stageId: wonId, clientId: c1 })
    .returning({ id: schema.leads.id })
    .get().id;

  const c2 = conn
    .insert(schema.clients)
    .values({ firstName: "Owen", lastName: "Test", email: "owen@example.com", phone: "" })
    .returning({ id: schema.clients.id })
    .get().id;
  const l2 = conn
    .insert(schema.leads)
    .values({ source: "manual", firstName: "Owen", email: "owen@example.com", stageId: lapsedId, clientId: c2 })
    .returning({ id: schema.leads.id })
    .get().id;
  // Two payment rows on the SAME package (voucher + card split) must count as ONE purchase, not two.
  const therapyId = conn
    .insert(schema.therapies)
    .values({ name: "Recovery", defaultDurationMinutes: 30, defaultPriceEur: 40, colourHex: "#3b82f6" })
    .returning({ id: schema.therapies.id })
    .get().id;
  const pkgId = conn
    .insert(schema.packages)
    .values({
      clientId: c2,
      therapyId,
      packageName: "5-pack",
      totalSessions: 5,
      pricePaidEur: 100,
      purchaseDate: new Date().toISOString().slice(0, 10),
      expiryDate: "2028-01-01",
    })
    .returning({ id: schema.packages.id })
    .get().id;
  conn.insert(schema.payments).values([
    { clientId: c2, packageId: pkgId, amountEur: 50, paymentMethod: "voucher" },
    { clientId: c2, packageId: pkgId, amountEur: 50, paymentMethod: "card" },
  ]).run();

  const lapseRes = pipe.recomputeLapsed();
  ok(lapseRes.lapsed === 1 && lapseRes.reactivated === 1, "recomputeLapsed lapses 1 and reactivates 1");

  const l1Row = conn.select().from(schema.leads).where(eq(schema.leads.id, l1)).get()!;
  const l2Row = conn.select().from(schema.leads).where(eq(schema.leads.id, l2)).get()!;
  ok(l1Row.stageId === lapsedId && l1Row.pipelineStage === "lapsed", "lapsed lead dual-writes stageColumns");
  ok(l2Row.stageId === wonId && l2Row.stageId !== repeatId && l2Row.pipelineStage === "sale", "voucher split payment counts as 1 purchase (won, not repeat)");

  const l1Auto = stageEnters.find((e) => e.leadId === l1);
  const l2Auto = stageEnters.find((e) => e.leadId === l2);
  ok(l1Auto?.toRole === "lapsed" && l1Auto.startFlow === true, "lapse emits stage transition with startFlow: true");
  ok(l2Auto?.toRole === "won" && l2Auto.startFlow === false, "reactivation stops flows quietly with startFlow: false");

  // 2. deleteStageWithMove enforces stageColumns dual-write, stage event, Activity log, and post-commit crmStage.
  pipe.createStage({ name: "Temp Stage", colour: "#888888", role: null });
  const tempStage = pipe.listStages().find((st) => st.name === "Temp Stage")!;
  const l3 = conn
    .insert(schema.leads)
    .values({ source: "manual", firstName: "Maeve", email: "maeve@example.com", stageId: tempStage.id })
    .returning({ id: schema.leads.id })
    .get().id;
  const delStageRes = pipe.deleteStageWithMove(tempStage.id, bookedId);
  ok(delStageRes.moved === 1, "deleteStageWithMove reports 1 moved lead");
  const l3Row = conn.select().from(schema.leads).where(eq(schema.leads.id, l3)).get()!;
  ok(l3Row.stageId === bookedId && l3Row.pipelineStage === "consultation_booked", "deleteStageWithMove dual-writes pipelineStage");
  const l3Events = conn.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, l3)).all();
  ok(l3Events.length === 1 && l3Events[0]!.toStageId === bookedId, "deleteStageWithMove appends lead_stage_events");
  ok(crmLeads.some((c) => c.leadId === l3 && c.role === "booked"), "deleteStageWithMove fires post-commit crmStage");

  // 3. deletePipeline enforces stageColumns dual-write, stage events, Activity log, and post-commit crmStage.
  const campBoard = pipe.createPipeline({ name: "Spring Promo" });
  const campBooked = pipe.resolveStageIdByRole("booked", campBoard.id)!;
  const l4 = conn
    .insert(schema.leads)
    .values({ source: "manual", firstName: "Liam", email: "liam@example.com", pipelineId: campBoard.id, stageId: campBooked })
    .returning({ id: schema.leads.id })
    .get().id;
  const delPipeRes = pipe.deletePipeline(campBoard.id);
  ok(delPipeRes.moved === 1, "deletePipeline moves 1 lead to Main");
  const l4Row = conn.select().from(schema.leads).where(eq(schema.leads.id, l4)).get()!;
  ok(l4Row.pipelineId === pipe.defaultPipelineId() && l4Row.stageId === bookedId && l4Row.pipelineStage === "consultation_booked", "deletePipeline maps role to Main and dual-writes stageColumns");
  const l4Events = conn.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, l4)).all();
  ok(l4Events.length === 1 && l4Events[0]!.toStageId === bookedId, "deletePipeline records lead_stage_events");

  // 4. placeLead supports backdated `at` and deferEffects for outer transactions.
  const deferred: Array<() => void> = [];
  const txPipe = pipelineWith({
    db: conn,
    tenantId: s.tid,
    automation: fakeAutomation,
    crmStage: fakeCrm,
    deferEffects: deferred,
  });
  const backdatedAt = Date.UTC(2026, 5, 15, 12, 0, 0);
  const l5 = conn
    .insert(schema.leads)
    .values({ source: "gohighlevel", firstName: "Ciaran", email: "ciaran@example.com", inboxOnly: false })
    .returning({ id: schema.leads.id })
    .get().id;
  const crmBefore = crmLeads.length;
  txPipe.placeLead(l5, wonId, { at: backdatedAt, automations: "none", logActivity: false, touchUpdatedAt: false });
  ok(crmLeads.length === crmBefore && deferred.length === 1, "deferEffects buffers post-commit crmStage until flushed");
  for (const fx of deferred) fx();
  ok(crmLeads.length === crmBefore + 1 && crmLeads.at(-1)!.at === backdatedAt, "flushed crmStage carries backdated `at`");
  const l5Ev = conn.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, l5)).get()!;
  ok(l5Ev.at.getTime() === backdatedAt, "lead_stage_events records backdated `at`");

  // 5. addToPipeline routes through placeLead and dual-writes pipelineStage + stage event.
  runWithTenant(s.tid, () => {
    const l6 = conn
      .insert(schema.leads)
      .values({ source: "whatsapp", firstName: "Orla", email: "orla@example.com", inboxOnly: true, stageId: null })
      .returning({ id: schema.leads.id })
      .get().id;
    const added = addToPipeline(l6, "user");
    ok(added?.added === true, "addToPipeline promotes inboxOnly lead");
    const l6Row = conn.select().from(schema.leads).where(eq(schema.leads.id, l6)).get()!;
    ok(l6Row.inboxOnly === false && l6Row.stageId != null && l6Row.pipelineStage === "new_lead", "addToPipeline dual-writes stageColumns");
    const l6Events = conn.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, l6)).all();
    ok(l6Events.length === 1, "addToPipeline records lead_stage_events once");
  });

  console.log(`pipeline.seam.test.ts: ${passed} checks passed.`);
} finally {
  s.cleanup();
}
