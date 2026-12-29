// Run: npm test -- src/lib/agents/toolDefinition.test.ts
//
// The tool definition module (lib/agents/toolDefinition.ts) through its
// interface: defineTool + toolRegistry. Part 1 derives a registry from fake
// definitions and checks every derived piece (the model's list, dispatch, the
// write-approval gate, the freeze step, the chat-only rule, the scheduling
// slice, step labels, categories). Part 2 checks the real list
// (TOOL_DEFINITIONS, @/lib/assistant/tools): every tool has a run, a category
// and a description, every write a label and a card, no name twice, and every
// definition a domain file exports is in the list.
//
// Replaces toolCategories.test.ts (a tool now cannot be without exactly one
// category, and the grouping is checked here).
//
// Shim as in toolsRegistry.test.ts: @/lib/assistant/tools loads the tenant db
// (React's `cache`) and @/lib/auth (next/navigation).
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

import type { ToolDefinition } from "./toolDefinition";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("next/navigation.redirect() stub called unexpectedly in toolDefinition.test.ts"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const td = requireLocal("./toolDefinition") as typeof import("./toolDefinition");
  const { defineTool, toolRegistry, summarizeDefinition, CHAT_ONLY_MESSAGE, FROZEN_ONLY_MESSAGE, TOOL_CATEGORY_HEADINGS } = td;
  const ctx = { tenantId: 1 };
  const schema = { type: "object" as const, properties: {} };

  // ── Part 1: a registry from fake definitions ──────────────────────────────
  const read = defineTool({ name: "read_thing", description: "Reads.", inputSchema: schema, category: "general", stepLabel: "Reading the thing", run: () => "plain text" });
  const write = defineTool({
    name: "send_thing",
    description: "Sends.",
    inputSchema: schema,
    category: "messaging",
    write: { label: "Send thing", summarize: ({ v, who }) => `Send ${v("what") || "it"} to ${who || "someone"}` },
    run: (_c, input) => ({ text: `sent ${String(input.what)}` }),
  });
  const frozen = defineTool({
    name: "change_things",
    description: "Changes.",
    inputSchema: schema,
    category: "appointments",
    modes: { scheduling: "appointments" },
    write: { label: "Change things", summarize: ({ input }) => `Change ${input.pinned ? "pinned" : "unpinned"}`, freeze: (input) => ({ ...input, pinned: true }) },
    run: () => "changed",
  });
  const slow = defineTool({
    name: "upload_thing",
    description: "Uploads.",
    inputSchema: schema,
    category: "ads",
    modes: { needsDrive: true },
    write: { label: "Upload", summarize: () => "Upload it", chatOnly: true },
    run: () => {
      throw new Error("boom");
    },
  });
  const gym = defineTool({ name: "list_gym_things", description: "Lists.", inputSchema: schema, category: "classes", modes: { scheduling: "timetable" }, run: async () => "listed" });
  const r = toolRegistry([read, write, frozen, slow, gym]);

  assert.throws(() => toolRegistry([read, read]), /defined twice/, "a name defined twice is refused");

  assert.deepEqual(r.tools.map((t) => t.name), ["read_thing", "send_thing", "change_things", "upload_thing", "list_gym_things"], "tools keep list order");
  assert.deepEqual(Object.keys(r.tools[0]), ["name", "description", "input_schema"], "the model's schema has the API's keys, in order");
  assert.equal(r.tools[0].input_schema, schema, "the schema object is passed through as is");

  assert.deepEqual([...r.writeTools], ["send_thing", "change_things", "upload_thing"], "a write is a definition with `write`");
  assert.equal(r.isWrite("read_thing"), false);
  assert.equal(r.isWrite("send_thing"), true);
  assert.equal(r.isWrite("constructor"), false, "an Object.prototype key is not a tool");

  assert.deepEqual(r.freeze("change_things", { a: 1 }), { a: 1, pinned: true }, "freeze runs the tool's freeze step");
  const plain = { a: 1 };
  assert.equal(r.freeze("send_thing", plain), plain, "a write without a freeze step stores its input unchanged");

  assert.equal(r.summarize("send_thing", { what: " flowers ", clientName: "Ann" }), "Send flowers to Ann", "card: v() trims, who is clientName");
  assert.equal(r.summarize("send_thing", { name: "Bo" }), "Send it to Bo", "card: who falls back to name");
  assert.equal(r.summarize("read_thing", {}), "read thing", "a read tool is shown with spaces");
  assert.equal(r.summarize("no_such_tool", {}), "no such tool");
  assert.equal(summarizeDefinition(frozen, r.freeze("change_things", {})), "Change pinned", "a definition's own card, from frozen input");

  assert.deepEqual(await r.execute("read_thing", {}, ctx), { text: "plain text" }, "a string result is the text");
  assert.deepEqual(await r.execute("send_thing", { what: "x" }, ctx), { text: "sent x" });
  assert.deepEqual(await r.execute("list_gym_things", {}, ctx), { text: "listed" }, "an async run is awaited");
  assert.deepEqual(await r.execute("nope", {}, ctx), { text: "Unknown tool: nope" });
  assert.deepEqual(await r.execute("upload_thing", {}, ctx), { text: 'Tool "upload_thing" failed: boom' }, "a throw comes back as text");

  assert.equal(r.outsideChatRefusal("upload_thing"), CHAT_ONLY_MESSAGE, "a chat-only write is refused outside the chat");
  assert.equal(r.outsideChatRefusal("change_things"), FROZEN_ONLY_MESSAGE, "a write with a freeze step is refused outside the chat");
  assert.equal(r.outsideChatRefusal("send_thing"), null);
  assert.equal(r.outsideChatRefusal("read_thing"), null);

  const names = (mode: "appointments" | "timetable" | "hybrid", drive: boolean) => r.slice(mode, drive).map((t) => t.name);
  assert.deepEqual(names("appointments", true), ["read_thing", "send_thing", "change_things", "upload_thing"]);
  assert.deepEqual(names("timetable", false), ["read_thing", "send_thing", "list_gym_things"]);
  assert.deepEqual(names("hybrid", true), ["read_thing", "send_thing", "change_things", "upload_thing", "list_gym_things"]);
  assert.deepEqual(names("hybrid", false), ["read_thing", "send_thing", "change_things", "list_gym_things"]);
  assert.equal(r.slice("appointments", true)[0], r.tools[0], "the slice hands out the same schema objects");

  assert.deepEqual(r.stepLabels, { read_thing: "Reading the thing" }, "only tools with a step label are in the map");

  assert.deepEqual(
    r.categories.map((g) => [g.key, g.tools]),
    [["messaging", ["send_thing"]], ["ads", ["upload_thing"]], ["appointments", ["change_things"]], ["classes", ["list_gym_things"]], ["general", ["read_thing"]]],
    "categories follow the heading order, empty ones left out",
  );
  assert.deepEqual(
    r.groupByCategory(["read_thing", "stray"]).map((g) => [g.key, g.label, g.tools]),
    [["general", "General", ["read_thing"]], ["other", "Other", ["stray"]]],
    "a name with no definition goes last under Other",
  );

  // A definition missing a required piece does not typecheck.
  // @ts-expect-error run is required
  defineTool({ name: "x", description: "x", inputSchema: schema, category: "general" });
  // @ts-expect-error category is required
  defineTool({ name: "x", description: "x", inputSchema: schema, run: () => "" });
  // @ts-expect-error a category must be one of the headings
  defineTool({ name: "x", description: "x", inputSchema: schema, category: "misc", run: () => "" });
  // @ts-expect-error a write needs its card line
  defineTool({ name: "x", description: "x", inputSchema: schema, category: "general", write: { label: "X" }, run: () => "" });

  // ── Part 2: the real list ─────────────────────────────────────────────────
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const defs = tools.TOOL_DEFINITIONS;
  const headings = new Set<string>(TOOL_CATEGORY_HEADINGS.map((h) => h.key));
  const seen = new Set<string>();
  for (const d of defs) {
    assert.ok(!seen.has(d.name), `${d.name} is defined once`);
    seen.add(d.name);
    assert.match(d.name, /^[a-z][a-z0-9_]*$/, `${d.name} is a snake_case name`);
    assert.ok(d.description.trim().length > 0, `${d.name} has a description`);
    assert.equal(typeof d.run, "function", `${d.name} has a run`);
    assert.ok(headings.has(d.category), `${d.name} has a known category`);
    if (d.write) {
      assert.ok(d.write.label.trim().length > 0, `${d.name} has an Approve card label`);
      assert.equal(typeof d.write.summarize, "function", `${d.name} has an Approve card line`);
      assert.equal(typeof tools.summarizeToolAction(d.name, {}), "string", `${d.name}'s card renders for an empty input`);
    }
  }
  assert.equal(tools.TOOLS.length, defs.length, "the model is offered every definition");

  // Every definition a domain file exports is in the one list (a tool defined
  // but not listed would never be offered, run or gated).
  const listed = new Set(defs);
  const keyed: Record<string, Record<string, ToolDefinition>> = {
    "./tools.general": (requireLocal("./tools.general") as typeof import("./tools.general")).GENERAL_TOOLS,
    "./tools.messages": (requireLocal("./tools.messages") as typeof import("./tools.messages")).MESSAGE_TOOLS,
    "./tools.money": (requireLocal("./tools.money") as typeof import("./tools.money")).MONEY_TOOLS,
    "./tools.appointments": (requireLocal("./tools.appointments") as typeof import("./tools.appointments")).APPOINTMENT_TOOLS,
    "./tools.clients": (requireLocal("./tools.clients") as typeof import("./tools.clients")).CLIENT_TOOLS,
    "./tools.coaching": (requireLocal("./tools.coaching") as typeof import("./tools.coaching")).COACHING_TOOLS,
    "./tools.classes": (requireLocal("./tools.classes") as typeof import("./tools.classes")).CLASS_TOOLS,
    "./tools.memberships": (requireLocal("./tools.memberships") as typeof import("./tools.memberships")).MEMBERSHIP_TOOLS,
  };
  for (const [file, map] of Object.entries(keyed)) {
    for (const [key, d] of Object.entries(map)) {
      assert.equal(key, d.name, `${file}: key ${key} is its tool's name`);
      assert.ok(listed.has(d), `${file}: ${d.name} is in TOOL_DEFINITIONS`);
    }
  }

  // The tool-access toggles: Adonis's tools group with no "Other" bucket.
  const { SPECIALISTS } = requireLocal("./specialists") as typeof import("./specialists");
  const adonis = SPECIALISTS.orchestrator.toolNames;
  const groups = tools.groupToolsByCategory(adonis);
  assert.ok(!groups.some((g) => g.key === "other"), "every Adonis tool has a category");
  assert.equal(groups.reduce((n, g) => n + g.tools.length, 0), adonis.length, "grouping keeps every tool");
  assert.deepEqual(new Set(adonis), seen, "Adonis has every defined tool");

  for (const name of Object.keys(tools.TOOL_STEP_LABELS)) assert.ok(seen.has(name), `step label for a defined tool (${name})`);

  console.log("toolDefinition.test.ts: all assertions passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
