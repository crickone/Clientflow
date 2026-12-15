// Run: npm test -- src/lib/customFields/aiVisibility.test.ts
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
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "@/lib/automations") return { fireTrigger: async () => {} };
  return realLoad.call(this, request, ...rest);
};

const req = createRequire(import.meta.url);
const { controlSqlite } = req("../db/control");
const { db } = req("../db");
const { runWithTenant } = req("../db/tenant");
const schema = req("../db/schema");
const { saveEntityCustomFields } = req("./store") as typeof import("./store");
const { CLIENT_TOOLS } = req("../agents/tools.clients");

const slug = `cf-ai-vis-${Date.now()}`;
const dbFile = `${slug}.db`;
const { id: tid } = controlSqlite
  .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
  .get(slug, "CF AI Vis Test", dbFile) as { id: number };

async function main() {
  try {
    await runWithTenant(tid, async () => {
      const client = db
        .insert(schema.clients)
        .values({
          firstName: "Aidan",
          lastName: "Cashin",
          email: "aidan.vis@example.test",
          phone: "+353862588170",
        })
        .returning()
        .get();

      saveEntityCustomFields(
        "client",
        client.id,
        [
          { keyOrLabel: "Pain Scale", value: "7" },
          { keyOrLabel: "Reason for treatment", value: "Lower back recovery" },
          { keyOrLabel: "Any medical issues we should know about?", value: "Secret heart pacemaker" },
        ],
        "import",
        db,
      );

      const raw = await CLIENT_TOOLS.get_client.run({ tenantId: tid }, { name: "Aidan Cashin" });
      const parsed = JSON.parse(raw) as { clients: Array<{ name: string; customFields?: Record<string, string> }> };
      assert.equal(parsed.clients.length, 1);
      const cf = parsed.clients[0].customFields ?? {};
      assert.equal(cf["Pain Scale"], "7");
      assert.equal(cf["Reason for treatment"], "Lower back recovery");
      assert.ok(!raw.includes("Secret heart pacemaker"), "sensitive medical custom field MUST NOT appear in get_client output");
    });
    console.log("customFields/aiVisibility.test.ts: all assertions passed");
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    const full = path.join(process.cwd(), "data", dbFile);
    for (const suf of ["", "-wal", "-shm"]) {
      try { fs.rmSync(full + suf, { force: true }); } catch {}
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
