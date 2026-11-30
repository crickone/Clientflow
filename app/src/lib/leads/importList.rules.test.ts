// Run: npm test -- src/lib/leads/importList.rules.test.ts
//
// The lead-list import's rules against a scratch tenant:
//   - follow-ups off into the first column: the lead is in that column, not
//     "waiting" (badge, SLA count, board timer), nothing queued, and the
//     ticker's scorer leaves it alone;
//   - a file's Source value is a note, never the lead's source;
//   - follow-ups on into the first column: the lead waits like a new lead;
//   - follow-ups on into a later column: that column's own flow starts, not
//     the New lead flow;
//   - an Inbox-only conversation that is the same person goes on the board in
//     the chosen column, written as the board writes a column;
//   - the Lost column: the stage writer's columns only, status untouched;
//   - the column mapping is checked on the server;
//   - one row that fails is counted with its reason and the rest import;
//   - the preview and the import count a repeat that fills a field the same way;
//   - 5,000 rows import in a few seconds.
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";

// The scorer calls Jev for each lead it scores: count the calls, reach nothing.
let jevCalls = 0;
{
  type Loader = (request: string, ...rest: unknown[]) => unknown;
  const mod = Module as unknown as { _load: Loader };
  const prevLoad = mod._load;
  mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
    if (request === "@/lib/ai/jev") {
      return {
        jevConfigured: () => true,
        jevDecide: async () => {
          jevCalls++;
          return { ok: false, error: "test stub" };
        },
      };
    }
    return prevLoad.call(this, request, ...rest);
  };
}

const requireLocal = createRequire(import.meta.url);

(async () => {
  const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { importLeadList } = requireLocal("./importList") as typeof import("./importList");
  const { mapLeadRow, suggestLeadMapping } = requireLocal("../leadImport") as typeof import("../leadImport");
  const { parseCsv } = requireLocal("../memberImport") as typeof import("../memberImport");
  const { classifyLeadImportRows } = requireLocal("../people/importPreview") as typeof import("../people/importPreview");
  const { listStages, resolveEntryStageId } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { defaultPipelineId } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { ROLE_TO_LEGACY_KEY } = requireLocal("../pipeline/roles") as typeof import("../pipeline/roles");
  const { isWaiting } = requireLocal("../pipeline/waitingModel") as typeof import("../pipeline/waitingModel");
  const { countLeadsInEntryStage, listLeadsForBoard } = requireLocal("../leads") as typeof import("../leads");
  const { uncontactedEntryLeadCount } = requireLocal("../dashboard/metrics/salesQueries") as typeof import("../dashboard/metrics/salesQueries");
  const { scoreLeadsIfDue } = requireLocal("../leadScore") as typeof import("../leadScore");
  const { setCallFlow } = requireLocal("../voice/flow") as typeof import("../voice/flow");

  const s = h.makeScratchTenant("lead-list-import-rules-test");
  let n = 0;
  const ok = (cond: boolean, name: string) => {
    assert.ok(cond, name);
    n++;
  };

  try {
    await runWithTenant(s.tid, async () => {
      const tdb = getTenantDbById(s.tid);
      const raw = (tdb as unknown as { $client: import("better-sqlite3").Database }).$client;
      const countFor = (table: string, leadId: number) => (raw.prepare(`SELECT count(*) AS n FROM ${table} WHERE lead_id = ?`).get(leadId) as { n: number }).n;
      const count = (table: string) => (raw.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
      const byEmail = (email: string) => tdb.select().from(schema.leads).all().find((l) => (l.email ?? "").toLowerCase() === email);
      const events = (leadId: number) => tdb.select().from(schema.leadStageEvents).where(eq(schema.leadStageEvents.leadId, leadId)).all();
      const imports = () => tdb.select().from(schema.activityLog).all().filter((a) => a.type === "leads.import").length;
      const csvOf = (headers: string[], lines: string[]) => ({ csvText: [headers.join(","), ...lines].join("\n"), mapping: suggestLeadMapping(headers) });

      const board = defaultPipelineId();
      const entry = resolveEntryStageId(board)!;
      const stages = listStages(board);
      const noAnswer = stages.find((c) => c.systemKey === "no_answer")!;
      const lost = stages.find((c) => c.role === "lost")!;
      const later = stages.find((c) => c.id !== entry && !c.systemKey && c.role != null && c.role !== "won" && c.role !== "lost" && c.role !== "repeat" && c.role !== "lapsed")!;
      ok(entry != null && noAnswer != null && lost != null && later != null, "the board has a first column, No answer, Lost and a later column");

      // Everything that could message, call or alert is on, so "off" means the import held it back.
      for (const k of ["new_lead", "lead_no_answer"]) h.setFlowEnabled(s.tid, k, true);
      setCallFlow({ enabled: true, triggerDelayMinutes: 5 });

      // ── follow-ups off, into the first column; Source "gohighlevel" in the file ──
      const a = csvOf(["First name", "Last name", "Email", "Phone", "Source"], ["Fiona,Testperson,fiona@example.test,087 000 0071,gohighlevel"]);
      const r1 = importLeadList({ ...a, pipelineId: board, stageId: entry, followUps: false });
      assert.ok(r1.ok, r1.ok ? "" : r1.error);
      const fiona = byEmail("fiona@example.test")!;
      ok(r1.added === 1 && fiona.stageId === entry, "follow-ups off: the lead is in the first column");
      ok(fiona.source === "import" && fiona.notes === "Source: gohighlevel", "the file's Source is a note; the source is import");
      ok(fiona.importQuiet === true, "marked as imported without follow-ups");
      ok(count("automation_queue") === 0 && count("lead_flow_runs") === 0 && count("voice_call_queue") === 0 && count("notifications") === 0, "nothing queued, called or announced");
      ok(countLeadsInEntryStage() === 0, "not in the sidebar's waiting badge");
      ok(uncontactedEntryLeadCount() === 0, "not in the strip's and brief's uncontacted count");
      const card = listLeadsForBoard(board).find((l) => l.id === fiona.id)!;
      ok(!isWaiting(card), "no waiting timer on its card");

      // A lead that came in by itself, for comparison: it waits and is scored.
      tdb.insert(schema.leads).values({ source: "website", firstName: "Walk", lastName: "Testperson", email: "walk@example.test", pipelineId: board, stageId: entry }).run();
      ok(countLeadsInEntryStage() === 1, "an enquiry nobody has answered still waits");
      jevCalls = 0;
      await scoreLeadsIfDue(s.tid);
      ok(jevCalls === 1, "the ticker scores the enquiry only, not the imported lead");

      // ── follow-ups on, into the first column: waits like a new lead ──
      const b = csvOf(["First name", "Email", "Phone"], ["Hana,hana@example.test,087 000 0073"]);
      const r2 = importLeadList({ ...b, pipelineId: board, stageId: entry, followUps: true });
      assert.ok(r2.ok, r2.ok ? "" : r2.error);
      const hana = byEmail("hana@example.test")!;
      const hanaSent = (raw.prepare("SELECT count(*) AS n FROM lead_messages WHERE lead_id = ? AND direction = 'outbound' AND sent_at IS NOT NULL").get(hana.id) as { n: number }).n
        + (raw.prepare("SELECT count(*) AS n FROM automation_queue WHERE lead_id = ? AND kind = 'message' AND status = 'sent'").get(hana.id) as { n: number }).n;
      ok(hana.importQuiet === false && hana.stageId === entry, "follow-ups on: not marked quiet");
      ok(countLeadsInEntryStage() === (hanaSent ? 1 : 2), "follow-ups on: it waits until its first message goes");
      jevCalls = 0;
      await scoreLeadsIfDue(s.tid);
      ok(jevCalls === 1, "follow-ups on or off, an imported lead is not scored before it replies");

      // ── follow-ups on, into a later column with its own flow ──
      const notesBefore = count("notifications");
      const c = csvOf(["First name", "Email", "Phone"], ["Gina,gina@example.test,087 000 0072"]);
      const r3 = importLeadList({ ...c, pipelineId: board, stageId: noAnswer.id, followUps: true });
      assert.ok(r3.ok, r3.ok ? "" : r3.error);
      const gina = byEmail("gina@example.test")!;
      const ginaRuns = tdb.select().from(schema.leadFlowRuns).where(eq(schema.leadFlowRuns.leadId, gina.id)).all();
      ok(gina.stageId === noAnswer.id && gina.importQuiet === false, "follow-ups on: the lead is in the chosen column");
      ok(ginaRuns.some((r) => r.triggerKey === "lead_no_answer"), "that column's own flow is started");
      ok(!ginaRuns.some((r) => r.triggerKey === "new_lead"), "not the New lead flow");
      ok(countFor("voice_call_queue", gina.id) === 0, "no new-lead call outside the first column");
      ok(count("notifications") === notesBefore + 1, "one summary notification");

      // ── an Inbox-only conversation, same person, put on the board ──
      const iris = tdb
        .insert(schema.leads)
        .values({ source: "whatsapp", firstName: "Iris", email: "iris@example.test", phone: "087 000 0074", pipelineId: board, inboxOnly: true })
        .returning()
        .get();
      const d = csvOf(["First name", "Last name", "Email", "Therapy interest"], ["Iris,Testperson,iris@example.test,Massage"]);
      const r4 = importLeadList({ ...d, pipelineId: board, stageId: later.id, followUps: false });
      assert.ok(r4.ok, r4.ok ? "" : r4.error);
      const irisAfter = tdb.select().from(schema.leads).where(eq(schema.leads.id, iris.id)).get()!;
      ok(r4.added === 0 && r4.updated === 1, "one lead, counted as updated");
      ok(!irisAfter.inboxOnly && irisAfter.stageId === later.id && irisAfter.pipelineId === board, "on the board, in the chosen column");
      ok(irisAfter.pipelineStage === ROLE_TO_LEGACY_KEY[later.role!], "written as the board writes a column");
      ok(irisAfter.source === "whatsapp" && irisAfter.therapyInterest === "Massage", "its own source kept, an empty field filled");
      ok(irisAfter.importQuiet === true, "follow-ups off: not waiting");
      ok(events(iris.id).length === 1 && events(iris.id)[0].toStageId === later.id, "the column is in its stage history");
      ok(countFor("lead_flow_runs", iris.id) === 0 && countFor("automation_queue", iris.id) === 0, "nothing started for it");

      // ── the Lost column ──
      const e = csvOf(["First name", "Email"], ["Jack,jack@example.test"]);
      const r5 = importLeadList({ ...e, pipelineId: board, stageId: lost.id, followUps: false });
      assert.ok(r5.ok, r5.ok ? "" : r5.error);
      const jack = byEmail("jack@example.test")!;
      ok(jack.stageId === lost.id && jack.pipelineStage === "lost", "in Lost, with Lost's legacy key");
      ok(jack.status === "new", "status left as the board's writer leaves it");

      // ── the mapping is checked on the server ──
      const f = { csvText: ["Name,Email,Phone", "Kate Testperson,kate@example.test,087 000 0075"].join("\n") };
      const bad = importLeadList({ ...f, mapping: { email: 9 }, pipelineId: board, stageId: later.id, followUps: false });
      ok(!bad.ok && bad.error === "Match an email or a phone column.", "a column outside the file is dropped");
      const odd = { email: 1, phone: 2.5, campaign: -1, fullName: "0", bogus: 0 } as unknown as import("../leadImport").LeadColumnMapping;
      const r6 = importLeadList({ ...f, mapping: odd, pipelineId: board, stageId: later.id, followUps: false });
      assert.ok(r6.ok, r6.ok ? "" : r6.error);
      const kate = byEmail("kate@example.test")!;
      ok(r6.added === 1 && kate.phone === null && kate.campaign === null && kate.firstName === null, "only whole column numbers of lead fields are read");

      // ── one row fails; the rest import and the import is logged ──
      raw.exec("CREATE TRIGGER fail_one_row BEFORE INSERT ON leads WHEN NEW.email = 'boom@example.test' BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
      const logged = imports();
      const g = csvOf(["First name", "Email"], ["Lou,lou@example.test", "Boom,boom@example.test", "Mel,mel@example.test"]);
      const r7 = importLeadList({ ...g, pipelineId: board, stageId: later.id, followUps: false });
      raw.exec("DROP TRIGGER fail_one_row");
      assert.ok(r7.ok, r7.ok ? "" : r7.error);
      ok(r7.added === 2 && r7.skipped.failed === 1, "one row failed, the other two are in");
      ok(r7.failures.length === 1 && /^Row 3: .*test failure/.test(r7.failures[0]), "the failure says which row and why");
      ok(byEmail("lou@example.test") != null && byEmail("mel@example.test") != null && byEmail("boom@example.test") == null, "the rows around it are saved");
      ok(imports() === logged + 1, "the import is still logged");

      // ── preview and import agree on a repeat that fills a missing field ──
      const rp = csvOf(["First name", "Email", "Phone"], ["Nina,nina@example.test,", "Nina,nina@example.test,087 000 0076", "Nina,nina@example.test,087 000 0076"]);
      const existingLeads = tdb.select().from(schema.leads).orderBy(schema.leads.id).all().filter((l) => l.email || l.phone);
      const existingClients = tdb.select().from(schema.clients).orderBy(schema.clients.id).all().filter((c) => c.email || c.phone);
      const previewed = classifyLeadImportRows(parseCsv(rp.csvText).rows.map((r) => mapLeadRow(r, rp.mapping)), existingLeads, existingClients);
      const r9 = importLeadList({ ...rp, pipelineId: board, stageId: later.id, followUps: false });
      assert.ok(r9.ok, r9.ok ? "" : r9.error);
      ok(previewed.join() === "new,repeat,repeat", "the preview shows one new lead and two repeats");
      ok(r9.added === 1 && r9.repeats === 2 && r9.updated === 0 && r9.skipped.nothingNew === 0, "the import counts the same");
      ok(byEmail("nina@example.test")!.phone === "087 000 0076", "the repeat's phone went on the lead");

      // ── 5,000 rows ──
      const lines: string[] = [];
      for (let i = 0; i < 5000; i++) lines.push(`Bulk${i},Testperson,bulk${i}@example.test,08${String(10000000 + i)},Spring list`);
      const big = csvOf(["First name", "Last name", "Email", "Phone", "Campaign"], lines);
      const t0 = Date.now();
      const r8 = importLeadList({ ...big, pipelineId: board, stageId: later.id, followUps: false });
      const ms = Date.now() - t0;
      assert.ok(r8.ok, r8.ok ? "" : r8.error);
      ok(r8.added === 5000 && r8.skipped.failed === 0, "5,000 rows added");
      ok(ms < 10_000, `5,000 rows in a few seconds (took ${ms} ms)`);
      console.log(`  5,000 rows imported in ${ms} ms`);
    });
    console.log(`lead list import rules: ${n} checks passed.`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
