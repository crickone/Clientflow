// Run: npm test -- src/lib/pipeline/waitingModel.test.ts
//
// One "waiting" rule for the board's speed-to-lead timer and the sidebar's
// Leads badge: nobody has messaged them (a lead message or a follow-up flow
// message), and they were neither imported from GoHighLevel nor in before
// the business started running leads here (lead_figures_since), nor
// imported from a list with follow-ups off (import_quiet). The badge
// counts the entry-stage leads the board shows as waiting.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { figuresSinceMs, isBeforeFigures, isWaiting, waitingMs } from "./waitingModel";

// --- the pure rule ---------------------------------------------------------
const now = Date.parse("2026-11-29T12:00:00Z");
const base = { firstOutboundAt: null, source: "form", createdAtMs: now - 30 * 60_000 };
assert.equal(isWaiting(base), true, "a fresh lead nobody has messaged is waiting");
assert.equal(waitingMs(base, now), 30 * 60_000, "waiting since it came in");
assert.equal(isWaiting({ ...base, firstOutboundAt: now - 60_000 }), false, "messaged: not waiting");
assert.equal(waitingMs({ ...base, firstOutboundAt: now - 60_000 }, now), null);
assert.equal(isWaiting({ ...base, source: "gohighlevel" }), false, "imported from GoHighLevel: contacted there");
assert.equal(isWaiting({ ...base, source: "import", importQuiet: true }), false, "a list imported with follow-ups off: nobody is due to message them");
assert.equal(isWaiting({ ...base, source: "import", importQuiet: false }), true, "a list imported with follow-ups on waits like new leads");
assert.equal(isWaiting({ ...base, beforeFigures: true }), false, "came in before lead_figures_since");

assert.equal(figuresSinceMs(null), null);
assert.equal(figuresSinceMs("not a day"), null, "a malformed setting is no cut-off");
const since = figuresSinceMs("2026-11-01");
assert.equal(since, Date.parse("2026-11-01T00:00:00Z"), "midnight Irish time (GMT in November)");
assert.equal(isBeforeFigures(Date.parse("2026-10-31T23:00:00Z"), since), true);
assert.equal(isBeforeFigures(Date.parse("2026-11-01T09:00:00Z"), since), false);
assert.equal(isBeforeFigures(Date.parse("2026-10-31T23:00:00Z"), null), false, "no setting: nothing is before");

// --- the sidebar badge, against a scratch tenant ---------------------------
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { countLeadsInEntryStage, listLeadsForBoard } = requireLocal("../leads") as typeof import("../leads");
  const { uncontactedEntryLeadCount } = requireLocal("../dashboard/metrics/salesQueries") as typeof import("../dashboard/metrics/salesQueries");
  const { readKey } = requireLocal("../settings") as typeof import("../settings");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { resolveEntryStageId, listStages } = requireLocal("./stageRepo") as typeof import("./stageRepo");
  const { defaultPipelineId } = requireLocal("./pipelineRepo") as typeof import("./pipelineRepo");
  const { setKey } = requireLocal("../settings") as typeof import("../settings");

  const slug = "waiting-badge-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "waiting-badge-test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  const DAY = 86_400_000;
  const nowMs = Date.now();
  try {
    await runWithTenant(t.id, async () => {
      const pid = defaultPipelineId();
      const entry = resolveEntryStageId(pid);
      assert.ok(entry != null, "the scratch board has an entry column");
      const other = listStages(pid).find((s) => s.id !== entry)!;

      const mk = (first: string, o: { source?: string; createdMs?: number; stageId?: number; inboxOnly?: boolean; importQuiet?: boolean } = {}) =>
        db.insert(schema.leads).values({
          firstName: first, source: o.source ?? "form", stageId: o.stageId ?? entry, pipelineId: pid,
          inboxOnly: o.inboxOnly ?? false, importQuiet: o.importQuiet ?? false,
          createdAt: new Date(o.createdMs ?? nowMs - DAY), updatedAt: new Date(o.createdMs ?? nowMs - DAY),
        } as never).returning().get();

      mk("Waiting");
      const messaged = mk("Messaged");
      const flowed = mk("Flowed");
      const draftOnly = mk("Draft only");
      mk("Imported", { source: "gohighlevel" });
      mk("Quiet list", { source: "import", importQuiet: true });
      mk("Old", { createdMs: nowMs - 60 * DAY });
      mk("Worked", { stageId: other.id });
      mk("Dm", { inboxOnly: true });
      // Linked to a client who was messaged (the client may own the lead's chat): contacted.
      const member = db.insert(schema.clients).values({ firstName: "Member", lastName: "Example", phone: "+353870000041" }).returning().get();
      const linked = mk("Linked");
      db.update(schema.leads).set({ clientId: member.id }).where(eq(schema.leads.id, linked.id)).run();
      db.insert(schema.clientMessages).values({ clientId: member.id, direction: "outbound", channel: "whatsapp", content: "hi", sentAt: new Date(nowMs - DAY / 2) }).run();
      // Linked to a client with only an unsent row: a client row with no sent_at is not contact, so still waiting.
      const member2 = db.insert(schema.clients).values({ firstName: "Member", lastName: "Two", phone: "+353870000042" }).returning().get();
      const linkedUnsent = mk("Linked unsent");
      db.update(schema.leads).set({ clientId: member2.id }).where(eq(schema.leads.id, linkedUnsent.id)).run();
      db.insert(schema.clientMessages).values({ clientId: member2.id, direction: "outbound", channel: "whatsapp", content: "draft" }).run();
      // An existing member who sends a new enquiry: messages sent to them before it came in are not contact.
      const regular = db.insert(schema.clients).values({ firstName: "Member", lastName: "Three", phone: "+353870000043" }).returning().get();
      const enquiry = mk("Member enquiry");
      db.update(schema.leads).set({ clientId: regular.id }).where(eq(schema.leads.id, enquiry.id)).run();
      db.insert(schema.clientMessages).values({ clientId: regular.id, direction: "outbound", channel: "email", content: "Your booking", sentAt: new Date(nowMs - 10 * DAY) }).run();

      db.insert(schema.leadMessages).values([
        { leadId: messaged.id, direction: "outbound", channel: "sms", content: "hi", sentAt: new Date(nowMs - DAY / 2) },
        { leadId: draftOnly.id, direction: "outbound", channel: "sms", content: "draft" },
      ]).run();
      db.insert(schema.automationQueue).values({
        triggerKey: "new_lead", channel: "whatsapp", body: "hi", kind: "message", status: "sent",
        leadId: flowed.id, sentAt: new Date(nowMs - DAY / 2), dueAt: new Date(nowMs - DAY / 2),
      }).run();

      // The documented rule (waitingModel) applied to the board's own cards: the SQL count must equal it.
      const modelCount = () => {
        const since = figuresSinceMs(readKey<string | null>("lead_figures_since", null));
        return listLeadsForBoard().filter((l) =>
          l.stageId === entry &&
          isWaiting({ firstOutboundAt: l.firstOutboundAt, source: l.source, importQuiet: l.importQuiet, beforeFigures: isBeforeFigures(l.createdAt.getTime(), since) }),
        ).length;
      };

      // No lead_figures_since: the old lead still waits.
      assert.equal(countLeadsInEntryStage(), 5, "waiting, draft only, old, linked to an unmessaged client and a member's new enquiry; not messaged, flow-messaged, linked to a client messaged since, imported, a quiet list import, other column or a DM");
      assert.equal(modelCount(), 5, "the model marks the same five cards waiting");
      assert.equal(uncontactedEntryLeadCount(), 5, "the SLA count applies the same exclusions");

      setKey("lead_figures_since", new Date(nowMs - 30 * DAY).toISOString().slice(0, 10));
      assert.equal(countLeadsInEntryStage(), 4, "a lead from before lead_figures_since is not waiting");
      assert.equal(modelCount(), 4, "the model agrees once lead_figures_since is set");
      assert.equal(uncontactedEntryLeadCount(), 4, "the SLA count agrees too");

      // Answered an hour after it came in: no longer waiting, and its first reply is a speed-to-lead sample.
      db.insert(schema.clientMessages).values({ clientId: regular.id, direction: "outbound", channel: "whatsapp", content: "Thanks, booked", sentAt: new Date(enquiry.createdAt.getTime() + 3_600_000) }).run();
      assert.equal(countLeadsInEntryStage(), 3, "the member's enquiry, answered, is not waiting");
      assert.equal(modelCount(), 3, "the model agrees");
      const card = listLeadsForBoard().find((l) => l.id === enquiry.id)!;
      assert.equal(card.firstOutboundAt, enquiry.createdAt.getTime() + 3_600_000, "first contact is the reply after the enquiry, not the older booking email");
      const { boardMetricsFromLeads } = requireLocal("./metrics") as typeof import("./metrics");
      assert.equal(boardMetricsFromLeads([card]).avgSpeedToLeadMs, 3_600_000, "and it counts in the speed-to-lead average");
    });
    console.log("waitingModel.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
