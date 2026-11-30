// Run: npm test -- src/lib/pipeline/crmStage.test.ts
//
// Meta "conversion leads": a Facebook lead-ads lead tells Meta every pipeline
// stage it reaches, by Meta's own lead id. Before this, only a card dragged
// into Booked/Attended/Sale/Repeat sent anything, and no event was ever sent.
// Checks, on a real scratch tenant (nothing reaches Meta: events are only
// queued here, and fetch is faked):
//   - a lead-form lead's first column is sent when it arrives
//   - a move to any column is sent, a column with no role under its own name
//   - a booking and a payment linked to the lead send Booked and Converted
//     even when the card stays in Lost
//   - once per lead and stage; other leads and Inbox-only conversations send nothing
//   - a deleted column's leads, moved on, send their new column
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  // Never reach Meta: the queue's "send soon" timer would otherwise post.
  globalThis.fetch = (async () => new Response("{}", { status: 500 })) as typeof fetch;

  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { schema } = requireLocal("../db") as typeof import("../db");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");

  const slug = "crm-stage-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "CRM Stage Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
    for (const t of ["capi_events", "capi_context", "capi_status"]) controlSqlite.prepare(`DELETE FROM ${t} WHERE tenant_id = ?`).run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };
  const events = () =>
    (controlSqlite.prepare("SELECT event_key, event_name, payload FROM capi_events WHERE tenant_id = ? ORDER BY id").all(tid) as Array<{ event_key: string; event_name: string; payload: string | null }>);
  const names = () => events().map((e) => e.event_name);

  try {
    const tdb = getTenantDbById(tid);
    tdb.insert(schema.sites).values({ slug: "crm-stage-site", name: "CRM Stage Test", status: "live", metaPixelId: "2234567890123456" } as typeof schema.sites.$inferInsert).run();

    runWithTenant(tid, () => {
      const { upsertLead } = requireLocal("../leads") as typeof import("../leads");
      const { setStageToId, onAppointmentBooked, onPaymentRecorded } = requireLocal("./stage") as typeof import("./stage");
      const { listStages, deleteStageWithMove } = requireLocal("./stageRepo") as typeof import("./stageRepo");

      // A lead-form lead arrives: its first column is sent.
      const { lead } = upsertLead({ source: "facebook", sourceLeadId: "1234567890123456", firstName: "Ada", email: "ada@example.com", campaign: "Test ad" });
      const stages = listStages(lead.pipelineId);
      const entry = stages.find((s) => s.id === lead.stageId)!;
      assert.ok(entry, "the lead is in its board's first column");
      assert.deepEqual(names(), [entry.name], "the first column is the first conversion-lead stage");
      const first = JSON.parse(events()[0].payload!);
      assert.equal(first.action_source, "system_generated");
      assert.equal(first.user_data.lead_id, 1234567890123456);
      assert.deepEqual(first.custom_data, { event_source: "crm", lead_event_source: "AdonisAgent" });

      // Moved to a follow-up column with no role: sent under its own name.
      const nurture = stages.find((s) => s.role == null && s.systemKey === "nurture") ?? stages.find((s) => s.role == null)!;
      setStageToId(lead.id, nurture.id);
      assert.equal(names().at(-1), nurture.name);
      // Back and forth: still once per stage.
      setStageToId(lead.id, entry.id);
      setStageToId(lead.id, nurture.id);
      assert.equal(names().filter((n) => n === nurture.name).length, 1, "once per lead and stage");

      // Written off, then a booking and a payment for the client it is linked to:
      // the card stays in Lost, Meta still learns the lead booked and bought.
      const lost = stages.find((s) => s.role === "lost")!;
      setStageToId(lead.id, lost.id);
      const clientId = tdb.insert(schema.clients).values({ firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: "" }).returning({ id: schema.clients.id }).get().id;
      tdb.update(schema.leads).set({ clientId }).where(eq(schema.leads.id, lead.id)).run();
      onAppointmentBooked(clientId, "booked");
      tdb.insert(schema.payments).values({ clientId, amountEur: 50, paymentMethod: "card" }).run();
      onPaymentRecorded(clientId);
      assert.equal(tdb.select().from(schema.leads).where(eq(schema.leads.id, lead.id)).get()!.stageId, lost.id, "the card is not moved out of Lost");
      assert.ok(names().includes("Booked") && names().includes("Converted"), "Booked and Converted are sent anyway");
      assert.equal(names().includes(lost.name), true);

      // Other leads: a website lead and an Inbox-only Messenger conversation send nothing.
      const before = events().length;
      upsertLead({ source: "website", sourceLeadId: "website:bo@example.com", firstName: "Bo", email: "bo@example.com" });
      upsertLead({ source: "facebook", sourceLeadId: "9234567890123456", firstName: "Cy", email: "cy@example.com", inboxOnly: true });
      assert.equal(events().length, before, "only lead-ads leads on the board");

      // A deleted column's leads move on, and that column is their stage now.
      const { lead: second } = upsertLead({ source: "facebook", sourceLeadId: "3234567890123456", firstName: "Di", email: "di@example.com" });
      const hot = stages.find((s) => s.role === "engaged")!;
      setStageToId(second.id, nurture.id);
      deleteStageWithMove(nurture.id, hot.id);
      const secondKeys = events().filter((e) => e.event_key.includes("3234567890123456")).map((e) => e.event_name);
      assert.deepEqual(secondKeys, [entry.name, nurture.name, hot.name]);
    });

    console.log("crmStage: first column on arrival, any column, Booked/Converted from bookings and payments, once per stage, deleted columns; all checks passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
