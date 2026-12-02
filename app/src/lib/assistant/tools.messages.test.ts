// Run: npm test -- src/lib/assistant/tools.messages.test.ts
//
// search_messages and list_recent_messages read every chat table and say
// which channel each message came in on:
//   1. search_messages finds a lead's message (lead_messages), including an
//      Inbox-only DM contact's, as well as client messages;
//   2. both tools report the row's own channel (messenger, instagram,
//      whatsapp), never a blanket "whatsapp";
//   3. list_recent_messages filters by a real channel;
//   4. the output stays fenced as untrusted content;
//   5. a row with no channel is legacy WhatsApp: shown and filtered as
//      "whatsapp", as the business map reads it;
//   6. search_messages leaves out staff notes;
//   7. one person, each message once (lib/conversation): a linked lead's copy
//      of a client's message shows once, as the client.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in tools.messages.test.ts");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

type Msg = { channel: string; who?: string; content?: string };

function unfence(text: string): { matches?: Msg[]; messages?: Msg[] } {
  const open = "<untrusted_external_content>";
  const close = "</untrusted_external_content>";
  const a = text.indexOf(open);
  const b = text.indexOf(close);
  assert.ok(a !== -1 && b > a, "the result is fenced as untrusted content");
  return JSON.parse(text.slice(a + open.length, b).trim());
}

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("@/lib/db/control");
  const { getTenantDbById } = requireLocal("../db/tenant") as typeof import("@/lib/db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("@/lib/db/schema");
  const { executeTool } = requireLocal("./tools") as typeof import("./tools");

  const slug = "assistant-messages-tools-test";
  const tenantDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(tenantDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Assistant Messages Tools Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const ctx = { tenantId: tid };

  try {
    const db = getTenantDbById(tid);
    const client = db.insert(schema.clients).values({ firstName: "Test", lastName: "Client", phone: "0800 000 001" }).returning().get();
    const boardLead = db.insert(schema.leads).values({ firstName: "Board", lastName: "Lead", source: "facebook" }).returning().get();
    const dmContact = db.insert(schema.leads).values({ firstName: "Dm", lastName: "Contact", source: "instagram", inboxOnly: true }).returning().get();

    db.insert(schema.clientMessages).values({ clientId: client.id, direction: "inbound", channel: "whatsapp", content: "Is the sauna open on Sunday?" }).run();
    db.insert(schema.leadMessages).values({ leadId: boardLead.id, direction: "inbound", channel: "messenger", content: "What does the sauna cost?" }).run();
    db.insert(schema.leadMessages).values({ leadId: dmContact.id, direction: "inbound", channel: "instagram", content: "Do you have a sauna?" }).run();
    const legacy = db.insert(schema.clients).values({ firstName: "Legacy", lastName: "Client", phone: "0800 000 002" }).returning().get();
    db.insert(schema.clientMessages).values({ clientId: legacy.id, direction: "inbound", channel: null, content: "Booking for Tuesday please" }).run();
    db.insert(schema.leadMessages).values({ leadId: boardLead.id, direction: "note", channel: "manual", content: "Note: asked about the sauna price on the phone" }).run();

    // 1 + 2: search reaches lead_messages (board lead and Inbox-only contact) and reports real channels.
    const search = unfence((await executeTool("search_messages", { query: "sauna" }, ctx)).text);
    const found = (search.matches ?? []).map((m) => `${m.who}|${m.channel}`).sort();
    assert.deepEqual(found, ["Board Lead|messenger", "Dm Contact|instagram", "Test Client|whatsapp"], "search_messages covers client and lead messages, each with its own channel, and leaves out notes");

    // 2: list_recent_messages reports real channels.
    const recent = unfence((await executeTool("list_recent_messages", { days: 7 }, ctx)).text);
    const channels = (recent.messages ?? []).map((m) => `${m.who}|${m.channel}`).sort();
    assert.deepEqual(
      channels,
      ["Board Lead|manual", "Board Lead|messenger", "Dm Contact|instagram", "Legacy Client|whatsapp", "Test Client|whatsapp"],
      "list_recent_messages labels each row with its own channel; a row with none is legacy WhatsApp",
    );

    // 3: a channel filter returns only that channel.
    const ig = unfence((await executeTool("list_recent_messages", { days: 7, channel: "instagram" }, ctx)).text);
    assert.deepEqual((ig.messages ?? []).map((m) => m.who), ["Dm Contact"], "the instagram filter keeps only Instagram messages");
    const wa = unfence((await executeTool("list_recent_messages", { days: 7, channel: "whatsapp" }, ctx)).text);
    assert.deepEqual((wa.messages ?? []).map((m) => m.who).sort(), ["Legacy Client", "Test Client"], "the whatsapp filter keeps legacy rows with no channel, not Messenger or Instagram");

    // 5: search finds the legacy row as WhatsApp.
    const legacySearch = unfence((await executeTool("search_messages", { query: "Tuesday" }, ctx)).text);
    assert.deepEqual((legacySearch.matches ?? []).map((m) => `${m.who}|${m.channel}`), ["Legacy Client|whatsapp"]);

    // 7: one person, each message once (lib/conversation): a message stored on a
    // client and on its linked lead (same number) is one message, the client's.
    const shared = db.insert(schema.clients).values({ firstName: "Shared", lastName: "Person", phone: "+353800000003" }).returning().get();
    const sharedLead = db.insert(schema.leads).values({ firstName: "Shared", lastName: "Lead", source: "facebook", phone: "0800 000 003", clientId: shared.id }).returning().get();
    const copy = { direction: "inbound" as const, channel: "whatsapp" as const, content: "Is the plunge pool free at 7?", providerMessageId: "wamid-shared-1", createdAt: new Date() };
    db.insert(schema.clientMessages).values({ clientId: shared.id, ...copy }).run();
    db.insert(schema.leadMessages).values({ leadId: sharedLead.id, ...copy }).run();
    const plunge = unfence((await executeTool("search_messages", { query: "plunge" }, ctx)).text);
    assert.deepEqual((plunge.matches ?? []).map((m) => m.who), ["Shared Person"], "search_messages: the doubled message once, as the person");
    const recentShared = unfence((await executeTool("list_recent_messages", { days: 7 }, ctx)).text);
    assert.deepEqual((recentShared.messages ?? []).filter((m) => m.content === copy.content).map((m) => m.who), ["Shared Person"], "list_recent_messages: once, as the person");

    console.log("tools.messages.test.ts: all assertions passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(tenantDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
