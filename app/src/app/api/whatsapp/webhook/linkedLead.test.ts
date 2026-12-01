// Run: npm test -- src/app/api/whatsapp/webhook/linkedLead.test.ts
//
// The real webhook POST on a scratch business: an inbound WhatsApp from the
// number of a lead that is linked to a client lands on the client (the
// client owns that person's chat), once; the lead still reads as replied.
// An inbound from a lead with no client lands on the lead, as before. AI
// triage is stubbed out; no provider is reached.
import Module from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "@/lib/inbox/triagePipeline") return { runTriage: async () => null };
  return realLoad.call(this, request, ...rest);
};

import "@/lib/leadFlows/testing/stubs";

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

import { runWithTenant } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { makeScratchTenant } from "@/lib/leadFlows/testing/harness";

const SLUG = "wa-linked-lead-test";
const SECRET = "linked-lead-test-secret-0123456789";
fs.rmSync(path.join(process.cwd(), "data", "tenants", SLUG), { recursive: true, force: true });
const scratch = makeScratchTenant(SLUG);

(async () => {
  const { setWhatsAppConfig } = await import("@/lib/whatsapp/config");
  const { POST } = await import("./route");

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

  let n = 0;
  const ok = (c: boolean, m: string) => {
    assert.ok(c, m);
    n++;
  };
  try {
    const ids = await runWithTenant(scratch.tid, async () => {
      setWhatsAppConfig({ provider: "whapi", token: "whapi-test-token", channel: "", baseUrl: "", webhookSecret: SECRET, webhookHeaderMode: true });
      const client = db.insert(schema.clients).values({ firstName: "Client", lastName: "Example", phone: "+353870000002" }).returning().get();
      const linked = db.insert(schema.leads).values({ source: "ghl", firstName: "Client", phone: "087 000 0001", clientId: client.id }).returning().get();
      const solo = db.insert(schema.leads).values({ source: "whatsapp", firstName: "Solo", phone: "087 000 0003" }).returning().get();
      return { client: client.id, linked: linked.id, solo: solo.id };
    });

    ok((await inbound("wamid-linked-1", "353870000001", "Can I come at 4?")).status === 200, "accepted");
    ok((await inbound("wamid-solo-1", "353870000003", "Are you open Sunday?")).status === 200, "accepted");

    await runWithTenant(scratch.tid, async () => {
      const onClient = db.select().from(schema.clientMessages).where(eq(schema.clientMessages.clientId, ids.client)).all();
      const onLinked = db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, ids.linked)).all();
      ok(onClient.length === 1 && onClient[0].providerMessageId === "wamid-linked-1" && onClient[0].direction === "inbound", "the linked lead's message lands on the client");
      ok(onLinked.length === 0, "and not on the lead");
      ok(db.select().from(schema.leads).where(eq(schema.leads.id, ids.linked)).get()?.status === "replied", "the lead reads as replied");
      const onSolo = db.select().from(schema.leadMessages).where(eq(schema.leadMessages.leadId, ids.solo)).all();
      ok(onSolo.length === 1 && onSolo[0].providerMessageId === "wamid-solo-1", "an unlinked lead's message lands on the lead, as before");
      ok(db.select().from(schema.leads).all().length === 2, "no new lead was made");
    });
    console.log(`whatsapp webhook, linked lead: ${n} checks passed.`);
  } finally {
    scratch.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
