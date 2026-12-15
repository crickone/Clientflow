// Run: npm test -- src/lib/people/importMembers.test.ts
//
// Scratch-tenant tests for the unified Bulk Member Import module:
//  1. Deduplicates same-person rows (filling blanks + saving custom fields) while keeping
//     household members with different first names separate.
//  2. Enforces the blank-first-name household guard: a nameless row matching on email/phone
//     fills missing contact details ONLY (never notes, custom fields, or memberships).
//  3. Delegates membership attachment through `assignMembership`: links active plans for both
//     new AND matched existing clients, auto-creates missing plans when requested, and never
//     creates duplicate active client_memberships on re-import.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { clientMemberships, clients, membershipPlans } = requireLocal("../db/schema") as typeof import("../db/schema");
  const { getEntityCustomFields } = requireLocal("../customFields/store") as typeof import("../customFields/store");
  const { importMembers } = requireLocal("./importMembers") as typeof import("./importMembers");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");

  const slug = "import-members-seam-test";
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };
  cleanup();

  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, slug, `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  try {
    const tdb = getTenantDbById(tid);

    await runWithTenant(tid, async () => {
      // Seed an existing client with missing phone and no membership yet
      const existing = tdb
        .insert(clients)
        .values({
          firstName: "Aoife",
          lastName: "Walsh",
          email: "aoife@example.ie",
          phone: "",
          medicalNotes: null,
        })
        .returning()
        .get();

      const firstRun = await importMembers(
        [
          // Invalid row
          {
            valid: false,
            firstName: "",
            lastName: "",
            email: "bad",
            phone: "",
            joinDateIso: null,
            medicalNotes: null,
            membershipPlan: null,
          },
          // Same person as existing Aoife -> fills phone + custom field + attaches membership
          {
            valid: true,
            firstName: "Aoife",
            lastName: "Walsh",
            email: "AOIFE@EXAMPLE.IE",
            phone: "0871112222",
            joinDateIso: "2026-01-10",
            medicalNotes: "Knee rehab",
            membershipPlan: "Unlimited Reformer",
            membershipActive: true,
            customFields: [{ keyOrLabel: "Pain Scale", label: "Pain Scale", value: "4", sensitive: false }],
          },
          // Household partner sharing Aoife's email with DIFFERENT first name -> new client
          {
            valid: true,
            firstName: "Sean",
            lastName: "Walsh",
            email: "aoife@example.ie",
            phone: "0871112222",
            joinDateIso: "2026-02-01",
            medicalNotes: null,
            membershipPlan: "Unlimited Reformer",
            membershipActive: true,
          },
          // Blank-first-name row matching Sean's contact -> must NOT overwrite notes, custom fields, or attach plan
          {
            valid: true,
            firstName: "",
            lastName: "Walsh",
            hasFirstName: false,
            email: "aoife@example.ie",
            phone: "0871112222",
            joinDateIso: null,
            medicalNotes: "SHOULD NOT BE APPLIED",
            membershipPlan: "VIP Plan",
            membershipActive: true,
            customFields: [{ keyOrLabel: "Secret Note", label: "Secret Note", value: "blocked", sensitive: true }],
          },
        ],
        {
          linkMemberships: true,
          createMissingPlans: true,
          planOriginLabel: "Mindbody",
          sourceLabel: "Mindbody",
          entityLabel: "clients",
        },
      );

      assert.equal(firstRun.ok, true);
      if (!firstRun.ok) return;
      assert.equal(firstRun.invalid, 1);
      assert.equal(firstRun.updated, 1, "existing Aoife updated");
      assert.equal(firstRun.inserted, 1, "household partner Sean inserted as distinct client");
      assert.equal(firstRun.duplicates, 1, "blank-first-name household row did not modify matched client");
      assert.equal(firstRun.plansCreated, 2, "distinct active plans created (Unlimited Reformer + VIP Plan)");
      assert.equal(firstRun.membershipsLinked, 2, "linked for both existing Aoife and new Sean, NOT nameless row");
      assert.equal(firstRun.customFieldsSaved, 1, "custom field saved for Aoife, blocked on nameless row");

      const reloadedAoife = tdb.select().from(clients).where(eq(clients.id, existing.id)).get()!;
      assert.equal(reloadedAoife.phone, "0871112222");
      assert.equal(reloadedAoife.medicalNotes, "Knee rehab");
      const aoifeFields = getEntityCustomFields("client", existing.id, { includeSensitive: true }, tdb);
      assert.equal(aoifeFields.find((f) => f.key === "pain_scale")?.value, "4");
      assert.equal(aoifeFields.find((f) => f.key === "secret_note"), undefined);

      // Re-importing the exact same valid rows must be idempotent — ZERO duplicate memberships!
      const secondRun = await importMembers(
        [
          {
            valid: true,
            firstName: "Aoife",
            lastName: "Walsh",
            email: "aoife@example.ie",
            phone: "0871112222",
            joinDateIso: "2026-01-10",
            medicalNotes: "Knee rehab",
            membershipPlan: "Unlimited Reformer",
            membershipActive: true,
          },
          {
            valid: true,
            firstName: "Sean",
            lastName: "Walsh",
            email: "aoife@example.ie",
            phone: "0871112222",
            joinDateIso: "2026-02-01",
            medicalNotes: null,
            membershipPlan: "Unlimited Reformer",
            membershipActive: true,
          },
        ],
        {
          linkMemberships: true,
          createMissingPlans: true,
          sourceLabel: "spreadsheet",
        },
      );

      assert.equal(secondRun.ok, true);
      if (!secondRun.ok) return;
      assert.equal(secondRun.inserted, 0);
      assert.equal(secondRun.updated, 0);
      assert.equal(secondRun.duplicates, 2);
      assert.equal(secondRun.plansCreated, 0);
      assert.equal(secondRun.membershipsLinked, 0, "re-import must never create duplicate active memberships");

      const allMemberships = tdb.select().from(clientMemberships).all();
      assert.equal(allMemberships.length, 2, "exactly 2 active memberships total");
      const allPlans = tdb.select().from(membershipPlans).all();
      assert.equal(allPlans.length, 2);
    });

    console.log("people/importMembers.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
