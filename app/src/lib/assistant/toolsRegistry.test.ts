// Run: npm test -- src/lib/assistant/toolsRegistry.test.ts
//
// GOLDEN MASTER for the tool registry. Every tool is a tool definition
// (lib/agents/toolDefinition.ts) and TOOLS, WRITE_TOOLS, isWriteTool and
// summarizeToolAction are derived from the one list, TOOL_DEFINITIONS in
// tools.ts (2026-12-01; before that, from WRITE_TOOL_META and a dispatch
// switch, 2026-08-31).
//
// This test pins the behaviour byte-for-byte across those refactors:
//   1. WRITE_TOOLS still contains EXACTLY the frozen names (the count is the
//      fixture's length; order is not pinned since the set is derived from
//      the definitions in list order). The security boundary: a tool silently
//      dropping out would auto-execute a write without operator approval; a
//      tool silently added would gate a read.
//   2. summarizeToolAction returns the IDENTICAL string (curly vs straight
//      quotes and all) for every write tool, for both a fully-populated input
//      and an empty one (exercising the fallback branches).
//   3. isWriteTool stays false for representative READ tools.
//   5. What the model is offered (TOOLS: names, descriptions, schemas, order)
//      hashes to the captured value.
//
// The golden values live in toolsRegistry.golden.json, captured from the
// original code by _capture (a throwaway script). If a summary is DELIBERATELY
// changed later, regenerate the fixture; an ACCIDENTAL change fails here.
//
// Shim mirrors tools.addExercise.test.ts: tools.ts -> @/lib/db/tenant (react
// `cache`, next/headers) and -> the specialist tool modules -> @/lib/auth ->
// next/navigation, so `cache` and `redirect` are stubbed under
// --conditions=react-server. summarizeToolAction/WRITE_TOOLS/isWriteTool are
// all pure (no DB), so no tenant fixture is needed.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("next/navigation.redirect() stub called unexpectedly in toolsRegistry.test.ts"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

(async () => {
  const { TOOLS, WRITE_TOOLS, isWriteTool, summarizeToolAction } = requireLocal("./tools") as typeof import("./tools");

  const fixture = JSON.parse(
    fs.readFileSync(path.join(__dirname, "toolsRegistry.golden.json"), "utf8"),
  ) as {
    full: Record<string, unknown>;
    /** A tool whose schema does not match `full`'s shared fields gets its own full input. */
    fullByTool?: Record<string, Record<string, unknown>>;
    frozenWriteTools: string[];
    golden: Record<string, [string, string]>;
    readSamplesAllFalse: string[];
    modelTools: { sha256: string; names: string[] };
  };

  // 1. WRITE_TOOLS membership frozen. The set is derived from the tool
  // definitions in list order, so membership is compared, not insertion order
  // (the old order was WRITE_TOOL_META's, which no longer exists).
  const frozenCount = fixture.frozenWriteTools.length;
  assert.deepStrictEqual([...WRITE_TOOLS].sort(), [...fixture.frozenWriteTools].sort(),
    `WRITE_TOOLS drifted from the frozen ${frozenCount} (membership changed)`);
  passed++;
  ok(`WRITE_TOOLS has exactly ${frozenCount} entries`, WRITE_TOOLS.size === frozenCount);

  // 2. isWriteTool agrees with WRITE_TOOLS, and stays false for read tools.
  for (const n of fixture.frozenWriteTools) ok(`isWriteTool("${n}") is true`, isWriteTool(n) === true);
  for (const n of fixture.readSamplesAllFalse) ok(`isWriteTool("${n}") is false (read tool)`, isWriteTool(n) === false);

  // 3. summarizeToolAction byte-identical for full + empty input, every write tool.
  for (const n of fixture.frozenWriteTools) {
    const [full, empty] = fixture.golden[n];
    assert.strictEqual(summarizeToolAction(n, fixture.fullByTool?.[n] ?? fixture.full), full, `summarizeToolAction("${n}", full) drifted`);
    assert.strictEqual(summarizeToolAction(n, {}), empty, `summarizeToolAction("${n}", {}) drifted`);
    passed += 2;
  }

  // 4. Unknown tool falls back to the humanised name (default branch).
  ok("summarizeToolAction unknown → humanised name",
    summarizeToolAction("some_new_tool", {}) === "some new tool");

  // 5. The model's tool list is unchanged: same names in the same order, and
  // the same names, descriptions and schemas byte for byte.
  assert.deepStrictEqual(TOOLS.map((t) => t.name), fixture.modelTools.names, "TOOLS names or order drifted");
  passed++;
  ok("TOOLS (names, descriptions, schemas, order) unchanged",
    crypto.createHash("sha256").update(JSON.stringify(TOOLS)).digest("hex") === fixture.modelTools.sha256);

  console.log(`toolsRegistry.test.ts: all ${passed} assertions passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
