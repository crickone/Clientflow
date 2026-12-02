// Run: npm test -- src/lib/firstContact/firstContact.test.ts
//
// First contact (CONTEXT.md): a lead is first contacted at the earliest of a
// sent message to the lead, a sent message to its linked client since the
// lead came in (unless both have a number and the numbers differ: a
// different chat), or a sent lead-flow message. It waits until then, unless it
// was imported with nobody to chase here (GoHighLevel, a quiet list import)
// or came in before lead_figures_since. One fixture, read by both forms: the
// SQL count (countWaitingLeads, the badge / strip / SLA count) must equal the
// in-memory rule (isWaiting) applied to the board's own cards, and each
// card's firstContactAt must equal firstContactAt(id) and the expected time.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { figuresSinceMs, isBeforeFigures, isOtherChat, isWaiting, waitingMs } from "./model";

// --- the in-memory rule ----------------------------------------------------
const now = Date.parse("2026-11-29T12:00:00Z");
const base = { firstContactAt: null, source: "form", createdAtMs: now - 30 * 60_000 };
assert.equal(isWaiting(base), true, "a fresh lead nobody has messaged is waiting");
assert.equal(waitingMs(base, now), 30 * 60_000, "waiting since it came in");
assert.equal(isWaiting({ ...base, firstContactAt: now - 60_000 }), false, "messaged: not waiting");
assert.equal(waitingMs({ ...base, firstContactAt: now - 60_000 }, now), null);
assert.equal(isWaiting({ ...base, source: "gohighlevel" }), false, "imported from GoHighLevel: contacted there");
assert.equal(isWaiting({ ...base, source: "import", importQuiet: true }), false, "a list imported with follow-ups off: nobody is due to message them");
assert.equal(isWaiting({ ...base, source: "import", importQuiet: false }), true, "a list imported with follow-ups on waits like new leads");
assert.equal(isWaiting({ ...base, beforeFigures: true }), false, "came in before lead_figures_since");

assert.equal(isOtherChat("353870000001", "353870000002"), true, "both have a number and they differ: a different chat");
assert.equal(isOtherChat("353870000001", "353870000001"), false, "the same number");
assert.equal(isOtherChat("", "353870000001"), false, "an email-only lead shares its client's messages");
assert.equal(isOtherChat("353870000001", ""), false, "a client with no number");

assert.equal(figuresSinceMs(null), null);
assert.equal(figuresSinceMs("not a day"), null, "a malformed setting is no cut-off");
const since = figuresSinceMs("2026-11-01");
assert.equal(since, Date.parse("2026-11-01T00:00:00Z"), "midnight Irish time (GMT in November)");
assert.equal(isBeforeFigures(Date.parse("2026-10-31T23:00:00Z"), since), true);
assert.equal(isBeforeFigures(Date.parse("2026-11-01T09:00:00Z"), since), false);
assert.equal(isBeforeFigures(Date.parse("2026-10-31T23:00:00Z"), null), false, "no setting: nothing is before");

// --- both forms against one scratch business --------------------------------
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
  const { listLeadsForBoard } = requireLocal("../leads") as typeof import("../leads");
  const fc = requireLocal("./index") as typeof import("./index");
  const { slaBreachCount } = requireLocal("../dashboard/metrics/salesQueries") as typeof import("../dashboard/metrics/salesQueries");
  const { computeBoardMetrics, metricInput, SLA_RED_MS } = requireLocal("../pipeline/boardMetrics") as typeof import("../pipeline/boardMetrics");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { resolveEntryStageId, listStages } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const { defaultPipelineId } = requireLocal("../pipeline/pipelineRepo") as typeof import("../pipeline/pipelineRepo");
  const { setKey } = requireLocal("../settings") as typeof import("../settings");

  const slug = "first-contact-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "first-contact-test", `tenants/${slug}/${slug}.db`) as { id: number };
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

      const mk = (first: string, o: { source?: string; createdMs?: number; stageId?: number; inboxOnly?: boolean; importQuiet?: boolean; phone?: string } = {}) =>
        db.insert(schema.leads).values({
          firstName: first, source: o.source ?? "form", stageId: o.stageId ?? entry, pipelineId: pid, phone: o.phone ?? null,
          inboxOnly: o.inboxOnly ?? false, importQuiet: o.importQuiet ?? false,
          createdAt: new Date(o.createdMs ?? nowMs - DAY), updatedAt: new Date(o.createdMs ?? nowMs - DAY),
        } as never).returning().get();
      const client = (last: string, phone: string) =>
        db.insert(schema.clients).values({ firstName: "Member", lastName: last, phone } as never).returning().get();
      const link = (leadId: number, clientId: number) => db.update(schema.leads).set({ clientId }).where(eq(schema.leads.id, leadId)).run();
      const toClient = (clientId: number, atMs: number | null, channel: "whatsapp" | "email" = "whatsapp") =>
        db.insert(schema.clientMessages).values({ clientId, direction: "outbound", channel, content: "hi", sentAt: atMs == null ? null : new Date(atMs) }).run();
      const toLead = (leadId: number, atMs: number | null) =>
        db.insert(schema.leadMessages).values({ leadId, direction: "outbound", channel: "sms", content: "hi", sentAt: atMs == null ? null : new Date(atMs) }).run();
      const flow = (leadId: number, atMs: number, status = "sent") =>
        db.insert(schema.automationQueue).values({
          triggerKey: "new_lead", channel: "whatsapp", body: "hi", kind: "message", status,
          leadId, sentAt: new Date(atMs), dueAt: new Date(atMs),
        } as never).run();

      // Expected first contact per lead (null = none), the ground truth both forms are held to.
      const expected = new Map<number, number | null>();
      const created = nowMs - DAY;

      const waiting = mk("Waiting");
      expected.set(waiting.id, null);
      const messaged = mk("Messaged");
      toLead(messaged.id, created + 3_000);
      expected.set(messaged.id, created + 3_000);
      const flowed = mk("Flowed");
      flow(flowed.id, created + 4_000);
      flow(flowed.id, created + 1_000, "queued");
      expected.set(flowed.id, created + 4_000);
      const both = mk("Message and flow");
      toLead(both.id, created + 9_000);
      flow(both.id, created + 2_000);
      expected.set(both.id, created + 2_000);
      const draftOnly = mk("Draft only");
      toLead(draftOnly.id, null);
      expected.set(draftOnly.id, null);
      const ghl = mk("Imported", { source: "gohighlevel" });
      expected.set(ghl.id, null);
      const quiet = mk("Quiet list", { source: "import", importQuiet: true });
      expected.set(quiet.id, null);
      const old = mk("Old", { createdMs: nowMs - 60 * DAY });
      expected.set(old.id, null);
      const worked = mk("Worked", { stageId: other.id });
      expected.set(worked.id, null);
      mk("Dm", { inboxOnly: true });

      // Linked to a client who was messaged since the lead came in: contacted.
      const member = client("Example", "+353870000041");
      const linked = mk("Linked", { phone: "+353870000041" });
      link(linked.id, member.id);
      toClient(member.id, created + 5_000);
      expected.set(linked.id, created + 5_000);
      // Linked to a client with only an unsent row: still waiting.
      const member2 = client("Two", "+353870000042");
      const linkedUnsent = mk("Linked unsent", { phone: "+353870000042" });
      link(linkedUnsent.id, member2.id);
      toClient(member2.id, null);
      expected.set(linkedUnsent.id, null);
      // An existing member who sends a new enquiry: a message sent to them before it came in is not contact.
      const regular = client("Three", "+353870000043");
      const enquiry = mk("Member enquiry", { phone: "+353870000043" });
      link(enquiry.id, regular.id);
      toClient(regular.id, nowMs - 10 * DAY, "email");
      expected.set(enquiry.id, null);
      // A message to the linked client counts unless both have a number and the numbers differ.
      const formatted = client("Seven", "+353870000049");
      const sameNumberFormatted = mk("Same number, written another way", { phone: "087 000 0049" });
      link(sameNumberFormatted.id, formatted.id);
      toClient(formatted.id, created + 9_000);
      expected.set(sameNumberFormatted.id, created + 9_000);
      const elsewhere = client("Four", "+353870000044");
      const otherNumber = mk("Other number", { phone: "+353870000045" });
      link(otherNumber.id, elsewhere.id);
      toClient(elsewhere.id, created + 6_000);
      expected.set(otherNumber.id, null);
      const noNumberClient = client("Five", "");
      const clientHasNone = mk("Client has no number", { phone: "+353870000047" });
      link(clientHasNone.id, noNumberClient.id);
      toClient(noNumberClient.id, created + 7_000, "email");
      expected.set(clientHasNone.id, created + 7_000);
      const numbered = client("Six", "+353870000048");
      const leadHasNone = mk("Email-only lead");
      link(leadHasNone.id, numbered.id);
      toClient(numbered.id, created + 8_000, "email");
      expected.set(leadHasNone.id, created + 8_000);

      const entryCards = () => listLeadsForBoard().filter((l) => l.stageId === entry);
      /** Both forms on the same data: per-card first contact, and the SQL count equals the in-memory count. */
      const agree = (label: string) => {
        const cards = listLeadsForBoard();
        for (const [id, want] of expected) {
          const card = cards.find((l) => l.id === id);
          assert.ok(card, `${label}: lead ${id} is on the board`);
          assert.equal(card.firstContactAt, want, `${label}: ${card.firstName}'s card has the expected first contact`);
          assert.equal(fc.firstContactAt(id), want, `${label}: firstContactAt(${card.firstName}) agrees with the card`);
        }
        const times = fc.firstContactTimes();
        for (const [id, want] of expected) assert.equal(times.get(id) ?? null, want, `${label}: firstContactTimes agrees for lead ${id}`);
        const inMemory = entryCards().filter(isWaiting).length;
        assert.equal(fc.countWaitingLeads(), inMemory, `${label}: the SQL count equals the cards isWaiting marks`);
        const cutoff = nowMs - SLA_RED_MS;
        const inMemoryOld = entryCards().filter((l) => isWaiting(l) && l.createdAt.getTime() < cutoff).length;
        assert.equal(fc.countWaitingLeads({ createdBeforeMs: cutoff }), inMemoryOld, `${label}: createdBeforeMs agrees`);
        assert.equal(slaBreachCount(nowMs), inMemoryOld, `${label}: the SLA count is the same count`);
        return inMemory;
      };

      // No lead_figures_since: the old lead still waits.
      assert.equal(
        agree("start"),
        6,
        "waiting, draft only, old, linked to an unmessaged client, a member's new enquiry, and the lead on a different number from its client",
      );
      assert.equal(fc.firstContactAt(999_999), null, "no such lead");
      const workedCard = listLeadsForBoard().find((l) => l.id === worked.id)!;
      assert.equal(isWaiting(workedCard), true, "a card in a later column waits on the board");

      setKey("lead_figures_since", new Date(nowMs - 30 * DAY).toISOString().slice(0, 10));
      assert.equal(fc.leadFiguresSince(), figuresSinceMs(new Date(nowMs - 30 * DAY).toISOString().slice(0, 10)));
      assert.equal(listLeadsForBoard().find((l) => l.id === old.id)!.beforeFigures, true, "the board marks a lead from before lead_figures_since");
      assert.equal(agree("figures since"), 5, "a lead from before lead_figures_since is not waiting");

      // Answered an hour after it came in: no longer waiting, and its first reply is a speed-to-lead sample.
      toClient(regular.id, enquiry.createdAt.getTime() + 3_600_000);
      expected.set(enquiry.id, enquiry.createdAt.getTime() + 3_600_000);
      assert.equal(agree("member answered"), 4, "the member's enquiry, answered, is not waiting");

      // The lead on another number is contacted on its own chat: that message is its first contact,
      // not the earlier one to the client's number.
      toLead(otherNumber.id, created + 30_000);
      expected.set(otherNumber.id, created + 30_000);
      assert.equal(agree("other number answered"), 3, "answered on its own number, it is not waiting");

      // The client takes the lead's number: the same chat, so the earlier message to the client counts.
      db.update(schema.clients).set({ phone: "+353870000045" }).where(eq(schema.clients.id, elsewhere.id)).run();
      expected.set(otherNumber.id, created + 6_000);
      assert.equal(agree("same number now"), 3, "the earliest contact on the one chat");
      const card = listLeadsForBoard().find((l) => l.id === enquiry.id)!;
      assert.equal(computeBoardMetrics([metricInput(card)], Date.now()).avgSpeedToLeadMs, 3_600_000, "and it counts in the speed-to-lead average");
    });
    console.log("firstContact.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
