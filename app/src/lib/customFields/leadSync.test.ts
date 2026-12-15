// Run: npm test -- src/lib/customFields/leadSync.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

process.env.APP_URL = "http://app.test";
process.env.EMAIL_TOKEN_SECRET = process.env.EMAIL_TOKEN_SECRET || "test-secret-not-real";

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
const { enquiryArrived } = req("../leads/intake");
const { copyLeadCustomFieldsToClient, getEntityCustomFields, getPublicClientCustomFields, setEntityCustomFieldValuesById } = req("./store") as typeof import("./store");
const { findOrCreateClient } = req("../people/clients");

const slug = `cf-sync-test-${Date.now()}`;
const dbFile = `${slug}.db`;
const { id: tid } = controlSqlite
  .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
  .get(slug, "CF Sync Test", dbFile) as { id: number };

async function main() {
  try {
    await runWithTenant(tid, async () => {
      const tdb = db;

      // 1. Facebook lead ad arrives with custom questions in raw.answers
      const { lead } = await enquiryArrived({
        channel: "lead_ad",
        metaLeadId: `fb-cf-${Date.now()}`,
        campaign: "Optimal Health Back Pain",
        person: {
          firstName: "Aidan",
          lastName: "Fitzpatrick",
          email: "aidan.cf@example.test",
          phone: "+353860676650",
        },
        raw: {
          campaign_name: "Optimal Health Back Pain",
          answers: {
            pain_scale: "8",
            "Any medical issues we should know about?": "Knee replacement 2023",
            reason_for_treatment: "Back, knee and legs pains 8/10",
            how_did_you_hear_about_us: "Facebook",
            ignored_placeholder: "Type here",
          },
        },
      });

      const leadFields = getEntityCustomFields("lead", lead.id, {}, tdb);
      assert.equal(leadFields.length, 4, "4 real answers saved, placeholder ignored");
      assert.equal(leadFields.find((f) => f.key === "pain_scale")?.value, "8");
      assert.equal(
        leadFields.find((f) => f.key === "any_medical_issues_we_should_know_about")?.sensitive,
        true,
        "medical question auto-marked Staff only",
      );

      // 2. Convert lead -> client and carry over custom fields
      const { client } = findOrCreateClient(
        {
          firstName: "Aidan",
          lastName: "Fitzpatrick",
          email: "aidan.cf@example.test",
          phone: "+353860676650",
        },
        tdb,
      );
      copyLeadCustomFieldsToClient(lead.id, client.id, "lead_copy", tdb);

      const clientFields = getEntityCustomFields("client", client.id, {}, tdb);
      assert.equal(clientFields.length, 4);
      const publicForAi = getPublicClientCustomFields(client.id, tdb);
      assert.equal(Object.keys(publicForAi).length, 3, "AI gets 3 non-sensitive fields");
      assert.ok(!JSON.stringify(publicForAi).includes("Knee replacement 2023"), "medical answer excluded from AI");

      // 3. Staff edits Pain Scale manually; then Aidan fills another FB form with pain_scale = 5 and a new question
      const painField = clientFields.find((f) => f.key === "pain_scale")!;
      setEntityCustomFieldValuesById("client", client.id, [{ fieldId: painField.fieldId, value: "6 (post-session)" }], tdb);

      await enquiryArrived({
        channel: "lead_ad",
        metaLeadId: `fb-cf-2-${Date.now()}`,
        campaign: "Follow-up Ad",
        person: {
          firstName: "Aidan",
          lastName: "Fitzpatrick",
          email: "aidan.cf@example.test",
          phone: "+353860676650",
        },
        raw: {
          answers: {
            pain_scale: "5",
            preferred_time_of_day: "Evenings",
          },
        },
      });

      const afterSecond = getEntityCustomFields("client", client.id, {}, tdb);
      assert.equal(
        afterSecond.find((f) => f.key === "pain_scale")?.value,
        "6 (post-session)",
        "manual staff edit on client is preserved",
      );
      assert.equal(
        afterSecond.find((f) => f.key === "preferred_time_of_day")?.value,
        "Evenings",
        "new FB form question auto-created and synced to existing matching client",
      );
    });
    console.log("customFields/leadSync.test.ts: all assertions passed");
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
