// Run: npm test -- src/lib/platform/flags.test.ts
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { listPlatformFlags, setPlatformFlag, rolloutCount, flagModules } = requireLocal("./flags") as typeof import("./flags");
  const { MODULE_CATALOG } = requireLocal("../features") as typeof import("../features");

  const key = "leads";
  const savedRows = controlSqlite
    .prepare("SELECT key, mode, percent, allow, updated_at FROM platform_flags")
    .all() as Array<{ key: string; mode: string; percent: number; allow: string; updated_at: number }>;
  try {
    controlSqlite.prepare("DELETE FROM platform_flags").run();
    const fresh = listPlatformFlags();
    assert.equal(fresh.length, MODULE_CATALOG.length);
    assert.ok(
      fresh.every((f) => f.mode === (MODULE_CATALOG.find((m) => m.key === f.key)!.defaultRollout ?? "all") && f.percent === 100 && f.allow.length === 0),
      "with no row: everyone, except a module that starts with nobody",
    );
    assert.equal(fresh.find((f) => f.key === "programs")!.mode, "all", "Programs graduated to default-on");
    assert.equal(fresh.find((f) => f.key === "voucher_store")!.mode, "all", "Online voucher store graduated to default-on");
    setPlatformFlag({ key: "programs", mode: "allow", percent: 100, allow: [42] });
    assert.deepEqual(listPlatformFlags().find((f) => f.key === "programs"), { key: "programs", mode: "allow", percent: 100, allow: [42] }, "a saved rollout wins");

    setPlatformFlag({ key, mode: "allow", percent: 150, allow: [3, 9] });
    const f = listPlatformFlags().find((x) => x.key === key)!;
    assert.deepEqual(f, { key, mode: "allow", percent: 100, allow: [3, 9] });
    assert.equal(rolloutCount(f, [1, 3, 9, 12]), 2);

    const all = listPlatformFlags();
    const mods = flagModules(all);
    assert.equal(mods.length, all.length, "one module entry per flag");
    assert.deepEqual(mods.map((m) => m.key), all.map((x) => x.key));
    assert.ok(mods.every((m) => m.label.length > 0 && m.blurb.length > 0), "each module has a label and blurb");
    assert.deepEqual(flagModules([all[0]]).map((m) => m.key), [all[0].key], "only keys in flags");

    setPlatformFlag({ key, mode: "none", percent: 0, allow: [] });
    assert.equal(listPlatformFlags().find((x) => x.key === key)!.mode, "none");
    console.log("platform flags: ok");
  } finally {
    controlSqlite.prepare("DELETE FROM platform_flags").run();
    const insert = controlSqlite.prepare("INSERT INTO platform_flags (key, mode, percent, allow, updated_at) VALUES (?,?,?,?,?)");
    for (const r of savedRows) insert.run(r.key, r.mode, r.percent, r.allow, r.updated_at);
  }
})().catch((e) => { console.error(e); process.exit(1); });
