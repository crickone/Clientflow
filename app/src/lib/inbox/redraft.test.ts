// Run: npm test -- src/lib/inbox/redraft.test.ts
//
// Which drafts get rewritten after a price change: each Conversation whose
// suggestion is still waiting (lib/conversation: a reply is owed and the AI
// drafted or held the owed message), inside the window. No AI call is made
// here (only the selection is tested).
//
// The selection used to be its own rule (per record: the latest inbound row
// drafted or held with words, and no newer row of any kind). On the same data
// the count is the same: `legacyWaitingDrafts` below is that old rule, kept
// here as the proof. Where the two rules differ by design it is said below.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";
import { and, desc, eq, gt, gte, inArray, isNotNull } from "drizzle-orm";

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
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const { waitingDrafts } = requireLocal("./redraft") as typeof import("./redraft");

  const slug = "redraft-test";
  const tenantDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(tenantDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Redraft Test", `tenants/${slug}/${slug}.db`) as { id: number };
  try {
    const tdb = getTenantDbById(tid);

    /** The selection as it was before lib/conversation (per record, its own rule). */
    const legacyWaitingDrafts = (sinceMs: number) => {
      const out: { ownerType: "lead" | "client"; ownerId: number }[] = [];
      for (const [ownerType, t, ownerCol] of [
        ["lead", schema.leadMessages, schema.leadMessages.leadId],
        ["client", schema.clientMessages, schema.clientMessages.clientId],
      ] as const) {
        const rows = tdb
          .select({ ownerId: ownerCol, createdAt: t.createdAt })
          .from(t)
          .where(and(eq(t.direction, "inbound"), inArray(t.autoReplyStatus, ["drafted", "held"]), isNotNull(t.aiSuggestedReply), gte(t.createdAt, new Date(sinceMs))))
          .orderBy(desc(t.createdAt))
          .all();
        const seen = new Set<number>();
        for (const r of rows) {
          if (seen.has(r.ownerId)) continue;
          seen.add(r.ownerId);
          const newer = tdb.select({ id: t.id }).from(t).where(and(eq(ownerCol, r.ownerId), gt(t.createdAt, r.createdAt))).limit(1).get();
          if (!newer) out.push({ ownerType, ownerId: r.ownerId });
        }
      }
      return out;
    };

    const lead = (first: string, over: Record<string, unknown> = {}) => tdb.insert(schema.leads).values({ firstName: first, source: "facebook", ...over }).returning().get().id;
    const now = Date.now();
    const msg = (leadId: number, direction: "inbound" | "outbound", minsAgo: number, status: "drafted" | "held" | "auto_sent" | null) =>
      tdb.insert(schema.leadMessages).values({
        leadId, direction, channel: "whatsapp", content: "How much is infrared?",
        createdAt: new Date(now - minsAgo * 60_000),
        sentAt: direction === "outbound" ? new Date(now - minsAgo * 60_000) : null,
        autoReplyStatus: status ?? "none", aiSuggestedReply: status ? "Infrared is €65." : null,
      }).run();

    const waiting = lead("Waiting");     msg(waiting, "inbound", 30, "drafted");
    const held = lead("Held");           msg(held, "inbound", 30, "held");
    const answered = lead("Answered");   msg(answered, "inbound", 30, "drafted"); msg(answered, "outbound", 10, null);
    const sent = lead("AutoSent");       msg(sent, "inbound", 30, "auto_sent");
    const old = lead("Old");             msg(old, "inbound", 60 * 24 * 40, "drafted");
    const plain = lead("Plain");         msg(plain, "inbound", 30, null);
    // One person on a client and its linked lead (same number): the lead's copy carries the draft.
    const client = tdb.insert(schema.clients).values({ firstName: "Linked", lastName: "Example", phone: "+353870000201" }).returning().get().id;
    const linked = lead("Linked", { phone: "087 000 0201", clientId: client });
    msg(linked, "inbound", 20, "drafted");
    tdb.insert(schema.clientMessages).values({ clientId: client, direction: "inbound", channel: "whatsapp", content: "How much is infrared?", createdAt: new Date(now - 20 * 60_000) }).run();

    await runWithTenant(tid, async () => {
      const since = now - 30 * 24 * 3600e3;
      const got = waitingDrafts(since);
      const key = (w: { ownerType: string; ownerId: number }) => `${w.ownerType}:${w.ownerId}`;
      assert.deepEqual(
        got.map(key).sort(),
        [`lead:${waiting}`, `lead:${held}`, `client:${client}`].sort(),
        "unanswered drafted or held messages in the last 30 days; the linked pair is one Conversation, the client's",
      );
      assert.equal(got.length, legacyWaitingDrafts(since).length, "the same count as the old rule on the same data");

      // Where the rules differ by design (allowed change 1, a note is not a reply):
      // a staff note after the message used to stop the rewrite; the reply is still owed, so it waits.
      const noted = lead("Noted");
      msg(noted, "inbound", 30, "drafted");
      tdb.insert(schema.leadMessages).values({ leadId: noted, direction: "note", channel: "manual", content: "Called, no answer", createdAt: new Date(now - 5 * 60_000) }).run();
      assert.ok(waitingDrafts(since).some((w) => w.ownerType === "lead" && w.ownerId === noted), "a note after it: still waiting");
      assert.ok(!legacyWaitingDrafts(since).some((w) => w.ownerId === noted), "the old rule treated the note as a reply");
    });
    console.log("redraft: 4 checks passed.");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(tenantDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
