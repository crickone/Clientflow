// Run: npm test -- src/lib/agreements.welcome.test.ts
//
// The Welcome Q&A in the member app fires the "Client completes initial Q&A
// form" automation (initial_qa_form) when a member completes it:
//   1. once on completion, with the member's client id;
//   2. never again for the same member (a second submission does not fire);
//   3. not when the answers are refused (a required answer missing);
//   4. once for each member.
// fireTrigger is spied on (the real one sends email); everything else is real.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

const fired: Array<[string, number]> = [];
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  }
  if (request === "next/cache") return { revalidatePath: () => {}, revalidateTag: () => {} };
  if (request === "@/lib/automations") {
    const real = realLoad.call(this, request, ...rest) as Record<string, unknown>;
    return {
      ...real,
      fireTrigger: async (key: string, clientId: number) => {
        fired.push([key, clientId]);
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("./db/control") as typeof import("./db/control");
  const { runWithTenant } = requireLocal("./db/tenant") as typeof import("./db/tenant");
  const { db, schema } = requireLocal("./db") as typeof import("./db");
  const { saveForm, setFormDefault, getForm } = requireLocal("./forms") as typeof import("./forms");
  const { saveWelcome, onboardingFor } = requireLocal("./agreements") as typeof import("./agreements");

  const slug = "agreements-welcome-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "agreements-welcome-test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    await runWithTenant(t.id, async () => {
      const formId = saveForm({
        type: "initial",
        title: "Welcome Q&A",
        isDefault: true,
        status: true,
        triggerStatus: false,
        content: null,
        questions: [{ section: "main", label: "Your goal", fieldType: "short", options: [], required: true, isMetric: false }],
      });
      setFormDefault(formId);
      const q = getForm(formId)!.questions[0];
      const key = `q_${q.id}`;

      const mk = (first: string) =>
        db.insert(schema.clients).values({ firstName: first, lastName: "Member", phone: "1" } as never).returning().get();
      const a = mk("Ann");
      const b = mk("Bob");
      assert.ok(onboardingFor(a.id)?.welcome, "the Welcome Q&A is waiting for the member");

      // 3. Refused answers do not fire.
      const refused = await saveWelcome(t.id, a.id, {});
      assert.equal(refused.ok, false);
      assert.deepEqual(fired, [], "a refused submission fires nothing");

      // 1. Completion fires once, with the member's id.
      assert.deepEqual(await saveWelcome(t.id, a.id, { [key]: "Get stronger" }), { ok: true });
      assert.deepEqual(fired, [["initial_qa_form", a.id]]);
      assert.equal(onboardingFor(a.id), null, "nothing left to do");

      // 2. A second submission by the same member does not fire again.
      await saveWelcome(t.id, a.id, { [key]: "Run a 5k" });
      assert.deepEqual(fired, [["initial_qa_form", a.id]], "fires once per member");

      // 4. Another member fires their own.
      await saveWelcome(t.id, b.id, { [key]: "Feel better" });
      assert.deepEqual(fired, [["initial_qa_form", a.id], ["initial_qa_form", b.id]]);
    });
    console.log("agreements.welcome.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
