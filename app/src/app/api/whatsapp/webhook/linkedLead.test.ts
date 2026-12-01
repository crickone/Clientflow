// Run: npm test -- src/app/api/whatsapp/webhook/linkedLead.test.ts
//
// The real webhook POST on a scratch business, with the AI triage stubbed to
// read every message as "other" (not a yes):
//   - a client with two linked leads: an older one under another number and
//     one under the client's own number, in Thinking about it. A "no thanks"
//     from that number lands on the client once, sets that lead replied, and
//     is read by the triage as that lead's reply: its reply check settles
//     and it is queued for Long-term nurture (not the 15-minute "wants to
//     talk" fallback). The older lead is left alone.
//   - a message from the older lead's own number lands on that lead: a
//     different number keeps its own chat.
//   - a STOP from the linked lead of a client with no number lands on the
//     client and its confirmation goes to the number that wrote; when a
//     second lead of that client writes from its own number, the inbox
//     reply goes to that number.
//   - the client's own number with no lead on it: the client's one open lead
//     is the card (its "no thanks" goes to nurture); with two open leads, no
//     lead moves.
// No provider is reached.
import Module from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "@/lib/ai/triageMessage")
    return {
      triageMessage: async () => ({
        category: "other",
        priority: "low",
        tags: [],
        summary: "Not interested for now.",
        confidence: 0.9,
        sensitive: false,
        autoReplyEligible: false,
        suggestedReply: null,
        usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
      }),
    };
  return realLoad.call(this, request, ...rest);
};

import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant, setFlowEnabled } from "@/lib/leadFlows/testing/harness";

const SLUG = "wa-linked-lead-test";
const SECRET = "linked-lead-test-secret-0123456789";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

(async () => {
  const { setWhatsAppConfig } = await import("@/lib/whatsapp/config");
  const { listStages } = await import("@/lib/pipeline/stageRepo");
  const { setStageToId } = await import("@/lib/pipeline/stage");
  const { POST } = await import("./route");

  const sentTo: string[] = [];
  const realFetch = globalThis.fetch;
  // Whapi sends are recorded, never made.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/messages/text")) {
      sentTo.push(String((JSON.parse(String(init?.body ?? "{}")) as { to?: string }).to ?? ""));
      return new Response(JSON.stringify({ sent: true, message: { id: `out-${sentTo.length}` } }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const inbound = (id: string, fromDigits: string, text: string) =>
    POST(
      new Request(`http://localhost/api/whatsapp/webhook?t=${SLUG}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-webhook-secret": SECRET },
        body: JSON.stringify({
          messages: [{ id, from_me: false, type: "text", chat_id: `${fromDigits}@s.whatsapp.net`, from: fromDigits, timestamp: Math.floor(Date.now() / 1000), text: { body: text } }],
        }),
      }) as never,
    );
  const settle = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  };

  let n = 0;
  const ok = (c: boolean, m: string) => {
    assert.ok(c, m);
    n++;
  };
  try {
    const ids = await runWithTenant(scratch.tid, async () => {
      setWhatsAppConfig({ provider: "whapi", token: "whapi-test-token", channel: "", baseUrl: "", webhookSecret: SECRET, webhookHeaderMode: true });
      setFlowEnabled(scratch.tid, "lead_thinking", true);
      const thinking = listStages().find((s) => s.systemKey === "thinking")!;
      const client = db.insert(schema.clients).values({ firstName: "Client", lastName: "Example", phone: "+353870000001" }).returning().get();
      // The older lead, under another number: the first row leadIdForClient would pick.
      const older = db.insert(schema.leads).values({ source: "ghl", firstName: "Client", phone: "087 000 0009", clientId: client.id }).returning().get();
      const current = db.insert(schema.leads).values({ source: "facebook", firstName: "Client", phone: "087 000 0001", clientId: client.id }).returning().get();
      setStageToId(current.id, thinking.id);
      return { client: client.id, older: older.id, current: current.id, olderStage: older.stageId, thinking: thinking.id };
    });

    ok((await inbound("wamid-1", "353870000001", "No thanks, not for now")).status === 200, "accepted");

    await runWithTenant(scratch.tid, async () => {
      const onClient = () => db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, ids.client)).all();
      await settle(() => onClient()[0]?.aiTriagedAt != null);
      ok(onClient().length === 1 && onClient()[0].providerMessageId === "wamid-1", "the message lands on the client, once");
      ok(db.select().from(schema.leadMessages).all().length === 0, "on no lead");
      const lead = (id: number) => db.select().from(schema.leads).where(eq(schema.leads.id, id)).get()!;
      ok(lead(ids.current).status === "replied", "the lead under that number reads as replied");
      const queue = (leadId: number, kind: "reply_check" | "move") =>
        db.select().from(schema.automationQueue).where(and(eq(schema.automationQueue.leadId, leadId), eq(schema.automationQueue.kind, kind))).all();
      const checks = queue(ids.current, "reply_check");
      ok(checks.length === 1 && JSON.parse(checks[0].payload!).messageOwner === "client", "a reply check keyed to the client's message");
      ok(checks[0].status === "sent" && /inbox triage/.test(checks[0].error ?? ""), "settled by the triage, not the 15-minute fallback");
      ok(queue(ids.current, "move").some((m) => m.status === "queued" && JSON.parse(m.payload!).column === "key:nurture"), "not a yes: Long-term nurture queued");
      ok(lead(ids.current).stageId === ids.thinking, "still in Thinking about it for now");
      ok(lead(ids.older).stageId === ids.olderStage && lead(ids.older).status !== "replied", "the client's other lead is left alone");
      ok(queue(ids.older, "reply_check").length === 0, "and has no reply check");
    });

    ok((await inbound("wamid-2", "353870000009", "Hello again")).status === 200, "accepted");
    await runWithTenant(scratch.tid, async () => {
      const onOlder = db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, ids.older)).all();
      ok(onOlder.length === 1 && onOlder[0].providerMessageId === "wamid-2", "a different number keeps its own chat: on the older lead");
      ok(db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, ids.client)).all().length === 1, "not on the client");
      ok(db.select().from(schema.leads).all().length === 2, "no new lead was made");
    });

    // STOP from a linked lead of a client with no number: the confirmation goes to the number that wrote.
    const bare = await runWithTenant(scratch.tid, async () => {
      const { recordConsent } = await import("@/lib/marketingConsent");
      const c = db.insert(schema.clients).values({ firstName: "Bare", lastName: "Example", phone: "" }).returning().get();
      db.insert(schema.leads).values({ source: "ghl", firstName: "Bare", phone: "087 000 0007", clientId: c.id }).run();
      recordConsent(scratch.tid, c, "Example Studio", "sms", true, "staff");
      return c.id;
    });
    ok((await inbound("wamid-3", "353870000007", "STOP")).status === 200, "accepted");
    ok(sentTo.length === 1 && sentTo[0] === "353870000007", "the STOP confirmation goes to the number that wrote");
    await runWithTenant(scratch.tid, async () => {
      ok(db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, bare)).all().length === 2, "the STOP and its confirmation are on the client");
    });

    // A second lead of the numberless client, under another number, writes: the reply goes back to it.
    const bareLead2 = await runWithTenant(scratch.tid, async () =>
      db.insert(schema.leads).values({ source: "facebook", firstName: "Bare", phone: "087 000 0010", clientId: bare }).returning().get().id,
    );
    ok((await inbound("wamid-4", "353870000010", "Is 6pm free?")).status === 200, "accepted");
    await runWithTenant(scratch.tid, async () => {
      const row = db.select().from(schema.clientMessages).where(eq(schema.clientMessages.providerMessageId, "wamid-4")).get();
      ok(row?.clientId === bare && row.viaLeadId === bareLead2, "on the client, noting the lead whose number wrote");
      await settle(() => db.select().from(schema.clientMessages).where(eq(schema.clientMessages.providerMessageId, "wamid-4")).get()?.aiTriagedAt != null);
      const { sendReply } = await import("@/lib/messaging/reply");
      await sendReply({ subjectType: "client", subjectId: bare, text: "Yes, 6pm works" });
      ok(sentTo.at(-1) === "353870000010", "an inbox reply goes to the number that wrote, not the first lead's");
    });

    // The client's own number, no lead of theirs on it: their one open lead is the card.
    const solo = await runWithTenant(scratch.tid, async () => {
      const thinking = listStages().find((st) => st.systemKey === "thinking")!;
      const c = db.insert(schema.clients).values({ firstName: "Solo", lastName: "Example", phone: "+353870000020" }).returning().get();
      const l = db.insert(schema.leads).values({ source: "facebook", firstName: "Solo", phone: "087 000 0021", clientId: c.id }).returning().get();
      setStageToId(l.id, thinking.id);
      const r = db.insert(schema.clients).values({ firstName: "Pair", lastName: "Example", phone: "+353870000040" }).returning().get();
      const a = db.insert(schema.leads).values({ source: "facebook", firstName: "Pair", phone: "087 000 0041", clientId: r.id }).returning().get();
      const b = db.insert(schema.leads).values({ source: "ghl", firstName: "Pair", phone: "087 000 0042", clientId: r.id }).returning().get();
      return { client: c.id, lead: l.id, thinking: thinking.id, pair: r.id, pairLeads: [a.id, b.id] };
    });
    ok((await inbound("wamid-5", "353870000020", "No thanks")).status === 200, "accepted");
    ok((await inbound("wamid-6", "353870000040", "Hello")).status === 200, "accepted");
    await runWithTenant(scratch.tid, async () => {
      const triaged = (id: string) => db.select().from(schema.clientMessages).where(eq(schema.clientMessages.providerMessageId, id)).get()?.aiTriagedAt != null;
      await settle(() => triaged("wamid-5") && triaged("wamid-6"));
      const q = (leadId: number) => db.select().from(schema.automationQueue).where(eq(schema.automationQueue.leadId, leadId)).all();
      const check = q(solo.lead).find((r) => r.kind === "reply_check");
      ok(!!check && check.status === "sent" && JSON.parse(check.payload!).messageOwner === "client", "the one open lead's reply check is settled by the triage");
      ok(q(solo.lead).some((r) => r.kind === "move" && r.status === "queued" && JSON.parse(r.payload!).column === "key:nurture"), "a no thanks goes to nurture, not the 15-minute fallback");
      const lead = (id: number) => db.select().from(schema.leads).where(eq(schema.leads.id, id)).get()!;
      ok(lead(solo.lead).status === "replied", "and reads as replied");
      ok(solo.pairLeads.every((id) => lead(id).status !== "replied" && q(id).length === 0), "two open leads and neither on the number: no lead moves");
    });
    console.log(`whatsapp webhook, linked lead: ${n} checks passed.`);
  } finally {
    globalThis.fetch = realFetch;
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
