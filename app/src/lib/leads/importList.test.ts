// Run: npm test -- src/lib/leads/importList.test.ts
//
// The lead-list import against a scratch tenant:
//   - new rows become leads in the chosen column, with the file's Date added;
//   - a row for someone already a lead fills that lead's empty fields only,
//     never overwrites, and leaves the card where it is (no stage event, no
//     updated_at change);
//   - a household member sharing that email with another first name is a new lead;
//   - a row for an existing client is a new lead linked to the client;
//   - invalid rows (no email or phone, a bad email, a bad phone) and repeats
//     are skipped and counted by reason; one activity entry is logged;
//   - follow-ups off: nothing in automation_queue, lead_flow_runs or
//     voice_call_queue, and no notifications, with the call flow and the New
//     lead flow switched on;
//   - follow-ups on, into the first column: the New lead flow and the call
//     are queued, and the team gets one summary notification, no per-lead alert.
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { importLeadList } = requireLocal("./importList") as typeof import("./importList");
  const { suggestLeadMapping } = requireLocal("../leadImport") as typeof import("../leadImport");
  const { listStages, resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { defaultPipelineId } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { setCallFlow } = requireLocal("../voice/flow") as typeof import("../voice/flow");

  const s = h.makeScratchTenant("lead-list-import-test");
  const fake = h.installFakeTransport();
  let n = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    n++;
  };

  try {
    await runWithTenant(s.tid, async () => {
      const tdb = getTenantDbById(s.tid);
      const raw = (tdb as unknown as { $client: import("better-sqlite3").Database }).$client;
      const count = (table: string) => (raw.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
      const byEmail = (email: string) => tdb.select().from(schema.leads).all().filter((l) => (l.email ?? "").toLowerCase() === email);
      const events = (leadId: number) => tdb.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, leadId)).all();

      const board = defaultPipelineId();
      const entry = resolveEntryStageId(board)!;
      const stages = listStages(board);
      const target = stages.find((c) => c.id !== entry && !c.systemKey && c.role !== "won" && c.role !== "lost" && c.role !== "repeat")!;
      const parked = stages.find((c) => c.id !== entry && c.id !== target.id)!;
      ok(entry != null && target != null && parked != null, "the board has an entry column and two others");

      // Everything that could message or alert is switched on, so "off" means the import held it back.
      h.setFlowEnabled(s.tid, "new_lead", true);
      setCallFlow({ enabled: true, triggerDelayMinutes: 5 });

      const old = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const cath = tdb
        .insert(schema.leads)
        .values({ source: "website", firstName: "Cath", lastName: "Testperson", email: "cath@example.test", therapyInterest: "Infrared", pipelineId: board, stageId: parked.id, createdAt: old, updatedAt: old })
        .returning()
        .get();
      const ruth = tdb.insert(schema.clients).values({ firstName: "Ruth", lastName: "Client", email: "ruth.client@example.test", phone: "" }).returning().get();

      // ── follow-ups off, into a later column ──
      const headers = ["Full name", "E-mail", "Phone number", "Ad name", "Created", "Notes", "Therapy interest"];
      const csv = [
        headers.join(","),
        "Catherine Other,CATH@example.test,087 000 0061,Spring offer,2026-01-05,Asked about saunas,Massage",
        "Tom Testperson,cath@example.test,,Spring offer,05/02/2026,,",
        "Ruth Client,ruth.client@example.test,,,,,",
        "Nobody Here,,,,,,",
        "Bad Email,not-an-email,,,,,",
        "Bad Phone,,12,,,,",
        "Tom Testperson,cath@example.test,,,,,",
        "New Person,new.person@example.test,087 000 0062,Spring offer,,,",
      ].join("\n");
      const mapping = suggestLeadMapping(headers);
      ok(
        mapping.fullName === 0 && mapping.email === 1 && mapping.phone === 2 && mapping.campaign === 3 && mapping.dateAdded === 4 && mapping.notes === 5 && mapping.therapyInterest === 6,
        "the headers are matched",
      );
      const res = importLeadList({ csvText: csv, mapping, pipelineId: board, stageId: target.id, followUps: false });
      assert.ok(res.ok, res.ok ? "" : res.error);
      ok(res.added === 3 && res.updated === 1 && res.linkedToClients === 1, "three added, one updated, one linked to a client");
      ok(res.skipped.noContact === 1 && res.skipped.badEmail === 1 && res.skipped.badPhone === 1 && res.repeats === 1 && res.skipped.nothingNew === 0 && res.skipped.failed === 0, "skipped by reason, one repeat");

      const cathAfter = tdb.select().from(schema.leads).where(eq(schema.leads.id, cath.id)).get()!;
      ok(cathAfter.stageId === parked.id && cathAfter.pipelineId === board, "the existing lead stays in its column");
      ok(cathAfter.firstName === "Cath" && cathAfter.lastName === "Testperson" && cathAfter.therapyInterest === "Infrared", "nothing set is overwritten");
      ok(cathAfter.phone === "087 000 0061" && cathAfter.notes === "Asked about saunas" && cathAfter.campaign === "Spring offer", "empty fields are filled");
      ok(cathAfter.updatedAt.getTime() === old.getTime(), "updated_at is left alone");
      ok(events(cath.id).length === 0, "no stage event for the existing lead");

      const cathEmail = byEmail("cath@example.test");
      const tom = cathEmail.find((l) => l.firstName === "Tom");
      ok(cathEmail.length === 2 && tom != null, "a household member with another first name is a new lead");
      ok(tom!.stageId === target.id && tom!.pipelineId === board && tom!.source === "import", "on the chosen column, source import");
      ok(tom!.createdAt.getTime() === new Date("2026-02-05T00:00:00").getTime(), "Date added is its created date");
      ok(events(tom!.id).length === 1 && events(tom!.id)[0].toStageId === target.id && events(tom!.id)[0].actor === "user", "its column is in the stage history");

      const ruthLead = byEmail("ruth.client@example.test");
      ok(ruthLead.length === 1 && ruthLead[0].clientId === ruth.id && ruthLead[0].stageId === target.id, "a client's row is a lead linked to the client");
      ok(byEmail("new.person@example.test")[0]?.stageId === target.id, "a new person lands on the chosen column");
      ok(byEmail("not-an-email").length === 0 && tdb.select().from(schema.leads).all().every((l) => l.firstName !== "Nobody" && l.firstName !== "Bad"), "invalid rows are not imported");

      ok(count("automation_queue") === 0, "follow-ups off: nothing queued");
      ok(count("lead_flow_runs") === 0, "follow-ups off: no flow runs");
      ok(count("voice_call_queue") === 0, "follow-ups off: no calls");
      ok(count("notifications") === 0, "follow-ups off: no notifications");
      ok(fake.sent.length === 0, "nothing sent");
      const logged = tdb.select().from(schema.activityLog).all().filter((a) => a.type === "leads.import");
      ok(logged.length === 1 && /Imported 3 leads/.test(logged[0].message), "one activity entry for the import");

      // ── follow-ups on, into the first column ──
      const csv2 = ["First name,Last name,Email,Phone,Campaign", "Aoife,Testperson,aoife@example.test,087 000 0063,Summer offer"].join("\n");
      const res2 = importLeadList({ csvText: csv2, mapping: suggestLeadMapping(["First name", "Last name", "Email", "Phone", "Campaign"]), pipelineId: board, stageId: entry, followUps: true });
      assert.ok(res2.ok, res2.ok ? "" : res2.error);
      const aoife = byEmail("aoife@example.test")[0];
      ok(res2.added === 1 && aoife?.stageId === entry, "follow-ups on: the lead is in the first column");
      const runs = tdb.select().from(schema.leadFlowRuns).where(eq(schema.leadFlowRuns.leadId, aoife.id)).all();
      ok(runs.some((r) => r.triggerKey === "new_lead"), "the New lead flow is started");
      ok(h.queueRows(s.tid, aoife.id).some((q) => q.kind === "message"), "its messages are queued");
      ok((raw.prepare("SELECT count(*) AS n FROM voice_call_queue WHERE lead_id = ?").get(aoife.id) as { n: number }).n === 1, "the call is queued");
      const notes = tdb.select().from(schema.notifications).all();
      ok(notes.length === 1 && notes[0].title === "1 lead imported", "one summary notification");
      ok(h.queueRows(s.tid, aoife.id).every((q) => q.kind !== "staff_alert"), "no per-lead staff alert");
      ok(count("lead_flow_runs") === runs.length, "the earlier import's leads stay without follow-ups");
    });
    console.log(`lead list import: ${n} checks passed.`);
  } finally {
    fake.restore();
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
