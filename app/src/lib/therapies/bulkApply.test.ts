// Run: npm test -- src/lib/therapies/bulkApply.test.ts
//
// Bulk editing treatments against a scratch tenant:
//   - applying changes only the ticked treatments and only the asked-for
//     columns; everything else stays as it was;
//   - a bad start pattern is refused with the editor's words and writes nothing;
//   - one activity entry per apply;
//   - Adonis's update_therapies (a gated write) goes through the same library
//     and gives the same result; its card names the treatments and each
//     change; it refuses when nothing matches;
//   - the approval runs only what the card showed: the gate freezes the
//     matched treatments and their values, and approval refuses when they
//     changed, when the match changed, or when the input was never frozen;
//   - an unknown id and a conflicting set are refused with a plain reason;
//   - a card whose treatments cannot be read says so.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { applyBulkTherapyUpdate } = requireLocal("./bulkApply") as typeof import("./bulkApply");
  const tools = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { eq: eqOp, sql: sqlTag } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { SPECIALISTS } = requireLocal("../agents/specialists") as typeof import("../agents/specialists");

  const slug = "therapies-bulk-test";
  const scratchDir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Therapies Bulk Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  let checks = 0;
  const eq = (a: unknown, b: unknown, msg: string) => {
    assert.deepEqual(a, b, msg);
    checks++;
  };

  try {
    getTenantDbById(tid);
    await runWithTenant(tid, async () => {
      const tdb = getTenantDbById(tid);
      type Insert = typeof schema.therapies.$inferInsert;
      const seed = (): Insert[] => [
        { name: "Swedish Massage", colourHex: "#111111", defaultDurationMinutes: 60, defaultPriceEur: 80, description: "Full body" },
        { name: "Sports Massage", colourHex: "#222222", defaultDurationMinutes: 30, defaultPriceEur: 50, bufferMinutes: 5 },
        { name: "Infrared Sauna", colourHex: "#333333", defaultDurationMinutes: 30, defaultPriceEur: 40, slotIntervalMinutes: 20, slotOffsetMinutes: 10, staffing: "setup" },
      ];
      const insert = () => tdb.insert(schema.therapies).values(seed()).returning().all();
      const read = (ids: number[]) =>
        tdb.select().from(schema.therapies).all().filter((r) => ids.includes(r.id)).sort((a, b) => a.id - b.id);
      const strip = (r: typeof schema.therapies.$inferSelect) => ({ ...r, id: 0 });
      const logs = () => tdb.select().from(schema.activityLog).all().filter((a) => a.type === "therapies.bulk_update");

      // ── the page's path: tick the two massages ──
      const a = insert();
      const before = read(a.map((r) => r.id));
      const res = applyBulkTherapyUpdate([a[0].id, a[1].id], { start: { preset: "hour" }, gap: "10", price: { mode: "increase", amount: "5" } }, { source: "settings" });
      assert.ok(res.ok);
      eq([res.changed, res.matched], [2, 2], "both ticked treatments change");
      eq(
        res.lines,
        [
          "Start times: Any free time -> On the hour on 2 therapies",
          "Gap after each session: 5 -> 10 on 1, Standard (0) -> 10 on 1",
          "Price: €50 -> €55 on 1, €80 -> €85 on 1",
        ],
        "the summary lines",
      );
      const after = read(a.map((r) => r.id));
      eq(
        [after[0].slotIntervalMinutes, after[0].slotOffsetMinutes, after[0].bufferMinutes, after[0].defaultPriceEur],
        [60, 0, 10, 85],
        "first massage changed",
      );
      eq([after[1].slotIntervalMinutes, after[1].bufferMinutes, after[1].defaultPriceEur], [60, 10, 55], "second massage changed");
      eq(
        { ...after[0], slotIntervalMinutes: null, slotOffsetMinutes: null, bufferMinutes: null, defaultPriceEur: 80 },
        before[0],
        "untouched fields kept (name, colour, length, description, staffing, active)",
      );
      eq(after[2], before[2], "the unticked treatment is untouched");
      eq(logs().length, 1, "one activity entry");
      eq(JSON.parse(logs()[0].meta ?? "{}").therapyIds, [a[0].id, a[1].id], "it names the changed treatments");

      // ── a bad start pattern is refused and nothing is written ──
      const snapshot = read(a.map((r) => r.id));
      const bad = applyBulkTherapyUpdate([a[0].id], { start: { every: "20", startingAt: "30" }, price: { mode: "set", amount: 1 } }, { source: "settings" });
      eq(bad, { ok: false, error: "Starting at must be less than Every." }, "parseSlotPattern's rule");
      const badGap = applyBulkTherapyUpdate([a[0].id], { gap: "200" }, { source: "settings" });
      eq(badGap.ok, false, "a gap over 120 is refused");
      const stale = applyBulkTherapyUpdate([a[0].id, 999999], { isActive: false }, { source: "settings" });
      eq(stale.ok, false, "a missing id is refused");
      eq(read(a.map((r) => r.id)), snapshot, "nothing changed");
      eq(logs().length, 1, "no activity entry for a refusal");

      // ── Adonis: same request on a fresh copy gives the same result ──
      eq(tools.isWriteTool("update_therapies"), true, "update_therapies is gated");
      eq(new Set(SPECIALISTS.orchestrator.toolNames).has("update_therapies"), true, "Adonis has it");
      tdb.delete(schema.therapies).run();
      const b = insert();
      const asked = { nameContains: "MASSAGE", set: { startPreset: "hourly", gapMinutes: 10, priceIncreaseBy: 5 } };
      const input = tools.freezeToolInput("update_therapies", { ...asked, expected: [{ id: 1 }] });
      eq(
        (input.expected as { id: number; name: string }[]).map((e) => [e.id, e.name]),
        [[b[0].id, "Swedish Massage"], [b[1].id, "Sports Massage"]],
        "the gate freezes the matched treatments (the model's own expected is dropped)",
      );
      eq(Object.keys((input.expected as object[])[0]).sort(), ["bufferMinutes", "defaultPriceEur", "id", "name", "slotIntervalMinutes", "slotOffsetMinutes"], "with the columns the change touches");
      const notFrozen = JSON.parse((await tools.executeTool("update_therapies", asked, { tenantId: tid, userId: 7 })).text) as { error?: string };
      eq(notFrozen.error, "This change was not checked against the therapies before it was approved. Ask again.", "an input the gate never froze is refused");
      const card = tools.summarizeToolAction("update_therapies", input);
      eq(
        card,
        "Change 2 therapies (Swedish Massage and Sports Massage). Start times: Any free time -> On the hour on 2 therapies; Gap after each session: 5 -> 10 on 1, Standard (0) -> 10 on 1; Price: €50 -> €55 on 1, €80 -> €85 on 1",
        "the card lists the treatments and each change",
      );
      const out = JSON.parse((await tools.executeTool("update_therapies", input, { tenantId: tid, userId: 7 })).text) as { result?: string; changes?: string[] };
      eq(out.result, "Changed 2 of 2 therapies.", "the tool's result");
      eq(out.changes, res.lines, "the same summary as the page");
      eq(read(b.map((r) => r.id)).map(strip), after.map(strip), "the same rows as the page's apply");
      eq(JSON.parse(logs()[1].meta ?? "{}").source, "adonis", "logged as Adonis");

      // ── what the card showed changed before approval ──
      const runFrozen = async (sel: Record<string, unknown>) => {
        const frozen = tools.freezeToolInput("update_therapies", sel);
        return { frozen, run: async () => JSON.parse((await tools.executeTool("update_therapies", frozen, { tenantId: tid, userId: 7 })).text) as { error?: string; result?: string } };
      };
      const staleMsg = "The therapies changed since this was suggested. Ask again.";
      const pinned = read(b.map((r) => r.id));
      const logCount = logs().length;

      let pending = await runFrozen({ nameContains: "massage", set: { priceIncreaseBy: 5 } });
      tdb.update(schema.therapies).set({ defaultPriceEur: 99 }).where(eqOp(schema.therapies.id, b[1].id)).run();
      eq(
        tools.summarizeToolAction("update_therapies", pending.frozen),
        `Change 2 therapies (Swedish Massage and Sports Massage): ${staleMsg}`,
        "a card rebuilt after a price moved says so",
      );
      eq((await pending.run()).error, staleMsg, "a price that moved since the card is refused");
      eq(read([b[0].id])[0].defaultPriceEur, pinned[0].defaultPriceEur, "the other massage was not changed either");
      tdb.update(schema.therapies).set({ defaultPriceEur: pinned[1].defaultPriceEur }).where(eqOp(schema.therapies.id, b[1].id)).run();

      pending = await runFrozen({ nameContains: "massage", set: { active: false } });
      const added = tdb.insert(schema.therapies).values({ name: "Hot stone massage", colourHex: "#555555", defaultDurationMinutes: 60, defaultPriceEur: 70 }).returning().get();
      eq((await pending.run()).error, staleMsg, "a massage added since the card is refused");
      tdb.delete(schema.therapies).where(eqOp(schema.therapies.id, added.id)).run();

      pending = await runFrozen({ therapyIds: [b[0].id, b[1].id], set: { durationMinutes: 45 } });
      tdb.update(schema.therapies).set({ name: "Swedish Massage 60" }).where(eqOp(schema.therapies.id, b[0].id)).run();
      eq((await pending.run()).error, staleMsg, "a renamed treatment is refused");
      tdb.update(schema.therapies).set({ name: "Swedish Massage" }).where(eqOp(schema.therapies.id, b[0].id)).run();

      pending = await runFrozen({ nameContains: "massage", set: { durationMinutes: 45 } });
      tdb.update(schema.therapies).set({ bufferMinutes: 30 }).where(eqOp(schema.therapies.id, b[0].id)).run();
      eq((await pending.run()).result, "Changed 2 of 2 therapies.", "a column the change does not touch does not block it");
      tdb.update(schema.therapies).set({ defaultDurationMinutes: pinned[0].defaultDurationMinutes, bufferMinutes: pinned[0].bufferMinutes }).where(eqOp(schema.therapies.id, b[0].id)).run();
      tdb.update(schema.therapies).set({ defaultDurationMinutes: pinned[1].defaultDurationMinutes }).where(eqOp(schema.therapies.id, b[1].id)).run();
      eq(read(b.map((r) => r.id)), pinned, "back as they were");
      eq(logs().length, logCount + 1, "only the approved, unchanged one was logged");

      // ── unknown ids and conflicting fields are refused ──
      pending = await runFrozen({ therapyIds: [b[0].id, 999999], set: { active: false } });
      eq(pending.frozen.expected, undefined, "nothing is frozen for an unknown id");
      eq((await pending.run()).error, "Treatment #999999 does not exist.", "an unknown id is refused, never dropped");
      eq(tools.summarizeToolAction("update_therapies", pending.frozen), `Change therapies #${b[0].id}, #999999: Treatment #999999 does not exist.`, "the card says so");
      pending = await runFrozen({ nameContains: "massage", set: { priceSet: 60, priceDecreaseBy: 5 } });
      eq((await pending.run()).error, "Give only one of priceSet, priceIncreaseBy and priceDecreaseBy.", "two price changes are refused");
      eq(read(b.map((r) => r.id)), pinned, "nothing changed");

      // ── the card for many names ──
      tdb.insert(schema.therapies).values(["One", "Two", "Three", "Four", "Five", "Six", "Seven"].map((n) => ({ name: `${n} massage`, colourHex: "#444444", defaultDurationMinutes: 60, defaultPriceEur: 70 }))).run();
      eq(
        /^Change 9 therapies \(Swedish Massage, Sports Massage, One massage, Two massage, Three massage and 4 more\)\. Active: Active -> Inactive on 9 therapies$/.test(
          tools.summarizeToolAction("update_therapies", { nameContains: "massage", set: { active: false } }),
        ),
        true,
        "first 5 names and N more",
      );

      // ── an empty match is refused ──
      const countBefore = logs().length;
      const none = JSON.parse((await tools.executeTool("update_therapies", { nameContains: "reiki", set: { active: false } }, { tenantId: tid, userId: 7 })).text) as { error?: string; treatments?: unknown[] };
      eq(none.error, 'No therapies match named "reiki". Nothing was changed.', "empty match refused");
      eq(Array.isArray(none.treatments) && none.treatments.length, 10, "it lists the treatments to pick from");
      const noSel = JSON.parse((await tools.executeTool("update_therapies", { set: { active: false } }, { tenantId: tid, userId: 7 })).text) as { error?: string };
      eq(typeof noSel.error, "string", "no selector refused");
      eq(tools.summarizeToolAction("update_therapies", { nameContains: "reiki", set: { active: false } }), 'Change therapies named "reiki": none match, nothing will change', "the card says nothing matches");
      eq(tdb.select().from(schema.therapies).all().every((r) => r.isActive), true, "nothing was switched off");
      eq(logs().length, countBefore, "no activity entry");

      // ── a card whose treatments cannot be read says so ──
      const errors: unknown[] = [];
      const realError = console.error;
      console.error = (...a: unknown[]) => void errors.push(a);
      tdb.run(sqlTag`ALTER TABLE therapies RENAME TO therapies_hidden`);
      try {
        eq(
          tools.summarizeToolAction("update_therapies", { nameContains: "massage", set: { active: false } }),
          'Change the treatments named "massage": the treatment details could not be read. Asked for: Active: Inactive',
          "a read error shows on the card",
        );
      } finally {
        tdb.run(sqlTag`ALTER TABLE therapies_hidden RENAME TO therapies`);
        console.error = realError;
      }
      eq(errors.length, 1, "and is logged");
    });
    console.log(`therapies bulk apply: ${checks} checks passed.`);
  } finally {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
