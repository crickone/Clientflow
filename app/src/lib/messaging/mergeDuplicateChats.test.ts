// Run: npm test -- src/lib/messaging/mergeDuplicateChats.test.ts
//
// scripts/merge-duplicate-chats.cjs on a scratch business (DB_PATH): a dry
// run prints counts and writes nothing; APPLY=1 writes a backup, moves the
// linked lead's chat messages the client lacks, deletes the ones it has
// (by provider id, or the fallback key when there is none), keeps the lead's
// email and drafts, re-points read markers, tags and waiting reply checks,
// and leaves DM contacts on the lead (a reply still finds them). The
// person's thread reads the same before and after. An unlinked lead is left
// alone. A second run has nothing to do.
import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";

const SLUG = "merge-chats-test";
const PHOTO = '[{"kind":"image","file":"0123456789abcdef0123456789abcdef.jpg","mime":"image/jpeg"}]';
const dir = path.join(process.cwd(), "data", "tenants", SLUG);
fs.rmSync(dir, { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

function runScript(apply: boolean): { status: number | null; out: string } {
  const res = spawnSync(process.execPath, [path.join(process.cwd(), "scripts", "merge-duplicate-chats.cjs"), SLUG], {
    env: { ...process.env, DB_PATH: path.join(dir, `${SLUG}.db`), APPLY: apply ? "1" : "", NODE_OPTIONS: "" },
    encoding: "utf8",
  });
  return { status: res.status, out: `${res.stdout}${res.stderr}` };
}

(async () => {
  const { conversationMessages } = await import("./conversationOwner");
  const { getDmTarget } = await import("@/lib/social/dm");
  let n = 0;
  const ok = (c: boolean, m: string) => {
    assert.ok(c, m);
    n++;
  };
  const H = 3_600_000;
  const now = Date.now();
  const at = (ms: number) => new Date(ms);
  try {
    const ids = await runWithTenant(scratch.tid, async () => {
      const client = db.insert(schema.clients).values({ firstName: "Client", lastName: "Example", phone: "+353870000001" }).returning().get();
      const linked = db.insert(schema.leads).values({ source: "ghl", firstName: "Client", phone: "087 000 0001", clientId: client.id }).returning().get();
      // Linked under a different number: its own chat, left alone.
      const elsewhere = db.insert(schema.leads).values({ source: "facebook", firstName: "Client", phone: "087 000 0008", clientId: client.id }).returning().get();
      const solo = db.insert(schema.leads).values({ source: "whatsapp", firstName: "Solo", phone: "087 000 0003" }).returning().get();
      const chat = (i: number, dir: "inbound" | "outbound", id: string | null, text: string, channel: "whatsapp" | "messenger" = "whatsapp") => ({
        direction: dir,
        channel,
        content: text,
        providerMessageId: id,
        sentAt: at(now - (10 - i) * H),
        createdAt: at(now - (10 - i) * H),
      });
      db.insert(schema.leadMessages).values({ leadId: elsewhere.id, ...chat(1, "inbound", "in-1", "Hi there") }).run();
      const both = [chat(1, "inbound", "in-1", "Hi there"), chat(2, "outbound", "out-1", "Hello"), chat(3, "inbound", null, "Thanks")];
      db.insert(schema.clientMessages).values(both.map((m) => ({ clientId: client.id, ...m }))).run();
      // The lead's copy of "Hello" has the photo and the AI read the client's copy lacks.
      db.insert(schema.leadMessages).values(both.map((m) => ({ leadId: linked.id, ...m, ...(m.providerMessageId === "out-1" ? { media: PHOTO, aiCategory: "booking" as const, aiTriagedAt: at(now) } : {}) }))).run();
      // Two alike id-less messages on the lead alone: two messages, both move.
      db.insert(schema.leadMessages).values([{ leadId: linked.id, ...chat(3.5, "inbound", null, "ok") }, { leadId: linked.id, ...chat(3.5, "inbound", null, "ok") }]).run();
      // Two alike id-less lead messages against one client copy: one is the client's, the other moves.
      db.insert(schema.clientMessages).values({ clientId: client.id, ...chat(3.7, "inbound", null, "Seen") }).run();
      db.insert(schema.leadMessages).values([{ leadId: linked.id, ...chat(3.7, "inbound", null, "Seen") }, { leadId: linked.id, ...chat(3.7, "inbound", null, "Seen") }]).run();
      db.insert(schema.leadMessages).values([
        { leadId: linked.id, ...chat(4, "outbound", "lead-page-1", "Sent from the lead page"), aiCategory: "booking" as const },
        { leadId: linked.id, direction: "outbound" as const, channel: "email" as const, content: "Our prices", sentAt: at(now - 2 * H), createdAt: at(now - 2 * H) },
        { leadId: linked.id, direction: "outbound" as const, channel: "whatsapp" as const, content: "Draft", aiGenerated: true, sentAt: null, createdAt: at(now - H) },
        { leadId: solo.id, ...chat(6, "inbound", "solo-1", "Are you open Sunday?") },
      ]).run();
      const dmRow = db.insert(schema.leadMessages).values({ leadId: linked.id, ...chat(5, "inbound", "dm-1", "On Messenger", "messenger") }).returning().get();
      // A Thinking about it reply check waiting on that message.
      db.insert(schema.automationQueue).values({ triggerKey: "lead_thinking", leadId: linked.id, kind: "reply_check", channel: "chat", body: "Reply check", dueAt: at(now + H), status: "queued", payload: JSON.stringify({ text: "On Messenger", messageId: dmRow.id }) }).run();
      db.insert(schema.socialContacts).values({ channel: "messenger", externalId: "psid-1", pageId: "page-1", ownerType: "lead", ownerId: linked.id, lastInboundAt: at(now) }).run();
      db.insert(schema.conversationReads).values([
        { ownerType: "lead", ownerId: linked.id, channel: "whatsapp", readAt: at(now) },
        { ownerType: "client", ownerId: client.id, channel: "whatsapp", readAt: at(now - 5 * H) },
      ]).run();
      const t1 = db.insert(schema.tags).values({ label: "Booking", slug: "booking" }).returning().get();
      const t2 = db.insert(schema.tags).values({ label: "Pricing", slug: "pricing" }).returning().get();
      db.insert(schema.conversationTags).values([
        { ownerType: "lead", ownerId: linked.id, tagId: t1.id },
        { ownerType: "lead", ownerId: linked.id, tagId: t2.id },
        { ownerType: "client", ownerId: client.id, tagId: t2.id },
      ]).run();
      return { client: client.id, linked: linked.id, solo: solo.id, elsewhere: elsewhere.id };
    });

    const snapshot = () =>
      runWithTenant(scratch.tid, () => ({
        lead: db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, ids.linked)).all(),
        client: db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, ids.client)).all(),
        solo: db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, ids.solo)).all(),
        elsewhere: db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, ids.elsewhere)).all(),
        thread: conversationMessages({ type: "client", id: ids.client }).map((m) => `${m.direction}|${m.channel}|${m.content}`),
        contacts: db.select().from(schema.socialContacts).all(),
        reads: db.select().from(schema.conversationReads).all(),
        tags: db.select().from(schema.conversationTags).all(),
      }));
    const before = snapshot();

    // ── dry run ──
    const dry = runScript(false);
    ok(dry.status === 0, `dry run exits cleanly: ${dry.out}`);
    ok(/chat messages to move to the client: 5/.test(dry.out), "dry run: 5 to move (the lead page send, the Messenger message, two alike id-less messages, the second Seen)");
    ok(/duplicate chat messages to delete from the lead: 4/.test(dry.out), "dry run: 4 duplicates (two by id, two by the fallback key)");
    ok(/client copies to fill in from the lead's copy \(files, AI triage, writer\): 1/.test(dry.out), "dry run: one client copy to fill in");
    ok(/read markers to re-point: 1/.test(dry.out) && /conversation tags to re-point: 2/.test(dry.out) && /waiting reply checks to re-point: 1/.test(dry.out), "dry run: reads, tags and reply checks counted");
    ok(/contacts stay on the lead/.test(dry.out), "dry run: DM contacts stay on the lead");
    ok(!/Hi there|Client|087/.test(dry.out), "counts only: no names, numbers or message text");
    ok(JSON.stringify(snapshot()) === JSON.stringify(before), "dry run writes nothing");
    ok(!fs.existsSync(path.join(dir, "backups")), "and no backup");

    // ── apply ──
    const applied = runScript(true);
    ok(applied.status === 0 && /applied\./.test(applied.out), `apply exits cleanly: ${applied.out}`);
    const backups = fs.readdirSync(path.join(dir, "backups"));
    ok(backups.length === 1 && backups[0].startsWith(`merge-duplicate-chats-${SLUG}-`), "a backup was written");
    const backup = JSON.parse(fs.readFileSync(path.join(dir, "backups", backups[0]), "utf8"));
    ok(backup.leads.length === 1 && backup.leads[0].movedLeadMessages.length === 5 && backup.leads[0].deletedLeadMessages.length === 4, "the backup holds every moved and deleted row");
    const beforeLeadIds = new Set(before.lead.map((m) => m.id));
    ok(
      [...backup.leads[0].movedLeadMessages, ...backup.leads[0].deletedLeadMessages].every((m: { id: number; media: string | null }) => beforeLeadIds.has(m.id) && (m.media === null || m.media === PHOTO)),
      "as they were, read fresh",
    );
    ok(backup.filledClientMessages.length === 1 && backup.filledClientMessages[0].before.media === null, "and the client row as it was before it was filled in");
    ok(backup.leads[0].replyChecks.length === 1, "and the reply check");

    const after = snapshot();
    ok(after.lead.map((m) => m.content).sort().join("|") === "Draft|Our prices", "the lead keeps only its email and its unsent draft");
    ok(after.client.length === before.client.length + 5, "the client gained the five messages it lacked");
    ok(after.client.filter((m) => m.content === "ok").length === 2, "both alike id-less messages, not one");
    ok(after.client.filter((m) => m.content === "Seen").length === 2, "one client copy stood for one lead copy: the second Seen moved");
    ok(after.client.filter((m) => m.createdAt.getTime() > 0 && !before.client.some((b) => b.id === m.id)).every((m) => m.viaLeadId === ids.linked), "moved messages note the lead that wrote them");
    const hello = after.client.find((m) => m.providerMessageId === "out-1")!;
    ok(hello.media === PHOTO && hello.aiCategory === "booking" && hello.aiTriagedAt != null, "the client's copy took the lead copy's photo and AI read");
    ok(JSON.stringify(after.elsewhere) === JSON.stringify(before.elsewhere), "a linked lead under another number keeps its chat");
    const moved = after.client.find((m) => m.providerMessageId === "lead-page-1");
    ok(!!moved && moved.aiCategory === "booking" && moved.direction === "outbound" && moved.sentAt?.getTime() === before.lead.find((m) => m.providerMessageId === "lead-page-1")!.sentAt?.getTime(), "a moved message keeps its columns");
    ok(JSON.stringify(after.thread) === JSON.stringify(before.thread), "the person's thread reads the same");
    ok(JSON.stringify(after.solo) === JSON.stringify(before.solo), "the unlinked lead is untouched");
    ok(after.contacts.length === 1 && after.contacts[0].ownerType === "lead" && after.contacts[0].ownerId === ids.linked, "the Messenger contact stays on the lead");
    ok(runWithTenant(scratch.tid, () => getDmTarget("client", ids.client))?.externalId === "psid-1", "a reply to the client still finds it");
    const check = runWithTenant(scratch.tid, () => db.select().from(schema.automationQueue).where(eq(schema.automationQueue.kind, "reply_check")).get())!;
    const movedDm = after.client.find((m) => m.providerMessageId === "dm-1")!;
    ok(JSON.parse(check.payload!).messageId === movedDm.id && JSON.parse(check.payload!).messageOwner === "client", "the reply check follows its message to the client");
    ok(after.reads.length === 1 && after.reads[0].ownerType === "client" && after.reads[0].readAt.getTime() === now, "one read marker on the client, the latest");
    ok(after.tags.length === 2 && after.tags.every((t) => t.ownerType === "client" && t.ownerId === ids.client), "tags on the client, each once");

    // ── a second run ──
    const again = runScript(false);
    ok(/linked leads with something to move: 0/.test(again.out), "a second run has nothing to do");
    console.log(`merge duplicate chats: ${n} checks passed.`);
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
