// Run: npm test -- src/lib/leadConversion.test.ts
//
// Reports "Lead conversion" and the daily strip's "new leads to follow up"
// read the pipeline stage, not the old leads.status column. A lead moved to
// a won stage (status still 'new') counts as converted and not as new.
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
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("./db/control") as typeof import("./db/control");
  const { runWithTenant } = requireLocal("./db/tenant") as typeof import("./db/tenant");
  const { db, schema } = requireLocal("./db") as typeof import("./db");
  const { leadConversionByTherapy } = requireLocal("./queries") as typeof import("./queries");
  const { getClinicBrief, getNeedsAttention } = requireLocal("./dashboard") as typeof import("./dashboard");
  const { allStages } = requireLocal("./dashboard/metrics/salesQueries") as typeof import("./dashboard/metrics/salesQueries");

  const slug = "lead-conversion-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "lead-conversion-test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  const DAY = 86_400_000;
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  try {
    await runWithTenant(t.id, async () => {
      let stages = allStages();
      const pid = stages[0]?.pipelineId ?? 1;
      const roleIn = (r: string) => stages.find((s) => s.role === r && s.pipelineId === pid);
      const need = ["new", "booked", "attended", "won", "repeat", "lost"];
      need.forEach((r, i) => {
        if (!roleIn(r)) {
          db.insert(schema.pipelineStages).values({ pipelineId: pid, name: `S-${r}`, colour: "#000", position: 20 + i, role: r }).run();
        }
      });
      stages = allStages();
      const stageOf = (r: string) => roleIn(r)!.id;

      const mkLead = (first: string, stageId: number, therapy: string, extra: Record<string, unknown> = {}) =>
        db.insert(schema.leads).values({
          firstName: first, source: "form", therapyInterest: therapy, stageId, pipelineId: pid,
          createdAt: new Date(now - 2 * DAY), updatedAt: new Date(now - DAY),
          ...extra,
        } as never).returning().get();

      // status stays at its default ('new') for every lead: only the stage moves.
      mkLead("Fresh", stageOf("new"), "Massage");
      const replied = mkLead("Replied", stageOf("new"), "Massage");
      mkLead("Won", stageOf("won"), "Massage");
      mkLead("Booked", stageOf("booked"), "Sauna");
      mkLead("Attended", stageOf("attended"), "Sauna");
      mkLead("Repeat", stageOf("repeat"), "Sauna");
      mkLead("Lost", stageOf("lost"), "Sauna");
      mkLead("Dm", stageOf("new"), "Sauna", { inboxOnly: true });

      db.insert(schema.leadMessages).values({
        leadId: replied.id, direction: "outbound", channel: "sms", content: "hi", sentAt: new Date(now - DAY),
      }).run();

      const conv = leadConversionByTherapy(iso(now - 7 * DAY), iso(now));
      const r = await conv;
      assert.equal(r.total, 7, "inbox-only DMs are not leads");
      assert.equal(r.booked, 4, "booked, attended, won and repeat stages count as converted");
      assert.equal(r.lost, 1, "the lost stage counts as lost");
      const massage = r.byTherapy.find((x) => x.therapy === "Massage")!;
      assert.deepEqual({ total: massage.total, booked: massage.booked, lost: massage.lost }, { total: 3, booked: 1, lost: 0 });
      const sauna = r.byTherapy.find((x) => x.therapy === "Sauna")!;
      assert.deepEqual({ total: sauna.total, booked: sauna.booked, lost: sauna.lost }, { total: 4, booked: 3, lost: 1 });

      const leadsItem = getNeedsAttention().find((i) => i.key === "leads");
      assert.ok(leadsItem, "an uncontacted entry-stage lead shows on the strip");
      assert.equal(leadsItem!.count, 1, "only the uncontacted entry-stage lead: the won lead and the replied one are not new");

      // The clinic daily brief reads the same rule, against the real tables.
      const clinic = await getClinicBrief();
      assert.equal(clinic.leadsWaiting, 1, "the brief's leads waiting matches the strip");
      assert.equal(clinic.bookingsToday, 0);
      assert.equal(clinic.googleReviewsWithNoReply, 0, "no reviews synced");
      assert.equal(typeof clinic.moneyReceivedThisMonthEur, "number");
    });
    console.log("leadConversion.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
