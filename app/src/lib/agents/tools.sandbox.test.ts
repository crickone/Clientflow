// Run: npm test -- src/lib/agents/tools.sandbox.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => { throw new Error("redirect() stub called in a test"); },
      notFound: () => { throw new Error("notFound() stub called in a test"); },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { ensureAgents } = requireLocal("./registry") as typeof import("./registry");
  const { resolveChatAgent } = requireLocal("./chatAgent") as typeof import("./chatAgent");
  const { WRITE_TOOLS, outsideChatRefusal, summarizeToolAction } = requireLocal("../assistant/tools") as typeof import("../assistant/tools");
  const { listSandboxSkillsTool, runSandboxTaskTool, SANDBOX_TOOLS } = requireLocal("./tools.sandbox") as typeof import("./tools.sandbox");
  const { SANDBOX_TOOL_NAMES } = requireLocal("../sandbox/names") as typeof import("../sandbox/names");
  type SandboxHandle = import("../sandbox/types").SandboxHandle;
  type ModelProvider = import("../ai/providers/types").ModelProvider;

  // 1. Security boundaries: list_sandbox_skills is READ; run_sandbox_task is WRITE + chatOnly
  assert.equal(SANDBOX_TOOLS.length, 2);
  assert.equal(WRITE_TOOLS.has("list_sandbox_skills"), false, "list_sandbox_skills must be read-only");
  assert.equal(WRITE_TOOLS.has("run_sandbox_task"), true, "run_sandbox_task must be write-gated");
  assert.ok(
    outsideChatRefusal("run_sandbox_task") !== null,
    "run_sandbox_task must be chatOnly so long renders run detached",
  );

  // 2. Approve card summary formatting
  const card = summarizeToolAction("run_sandbox_task", {
    title: "Render Christmas Voucher Reel",
    goal: "15s 9:16 animated voucher promo",
    skills: ["hyperframes"],
    libraryAssetIds: [10, 11],
  });
  assert.ok(card.includes("Render Christmas Voucher Reel"));
  assert.ok(card.includes("skills: hyperframes"));
  assert.ok(card.includes("2 library files"));

  // 3. list_sandbox_skills returns key capabilities
  const skillsRes = await listSandboxSkillsTool();
  assert.ok(skillsRes.text.includes("hyperframes"));
  assert.ok(skillsRes.text.includes("remotion-best-practices"));
  assert.ok(skillsRes.text.includes("ffmpeg-analyse-video"));
  assert.ok(skillsRes.text.includes("Playwright"));

  // 4. resolveChatAgent hides sandbox tools when E2B_API_KEY is unset and exposes them when set
  const prevKey = process.env.E2B_API_KEY;
  try {
    await withScratchTenant(`sandbox-tools-test-${Date.now()}`, async (tenantId) => {
      ensureAgents(tenantId);

      delete process.env.E2B_API_KEY;
      const hidden = resolveChatAgent(tenantId, "orchestrator");
      assert.ok(hidden);
      for (const name of SANDBOX_TOOL_NAMES) {
        assert.equal(
          hidden!.tools.some((t) => t.name === name),
          false,
          `${name} hidden when E2B_API_KEY unset`,
        );
      }

      // Direct call without key fails cleanly with actionable message
      const unconfigured = await runSandboxTaskTool(
        { tenantId, agentKey: "orchestrator" },
        { title: "Test", goal: "Do something" },
      );
      assert.ok(unconfigured.text.includes("E2B_API_KEY"));

      // Enabled when E2B_API_KEY is present
      process.env.E2B_API_KEY = "e2b_test_token";
      const visible = resolveChatAgent(tenantId, "orchestrator");
      assert.ok(visible);
      for (const name of SANDBOX_TOOL_NAMES) {
        assert.equal(
          visible!.tools.some((t) => t.name === name),
          true,
          `${name} visible when E2B_API_KEY set`,
        );
      }

      // End-to-end tool call with injected fake sandbox & provider
      const fakeFiles = new Map<string, Uint8Array>();
      let killed = 0;
      const fakeSandbox: SandboxHandle = {
        sandboxId: "sbx_tool_test",
        async runCommand() {
          fakeFiles.set("/workspace/out/report.pdf", Buffer.from("%PDF-1.4 fake pdf"));
          return { exitCode: 0, stdout: "generated report.pdf", stderr: "" };
        },
        async readFile(p) { return Buffer.from(fakeFiles.get(p) ?? "").toString("utf8"); },
        async readFileBytes(p) {
          const b = fakeFiles.get(p);
          if (!b) throw new Error(`Missing ${p}`);
          return b;
        },
        async writeFile(p, c) { fakeFiles.set(p, Buffer.from(c, "utf8")); },
        async writeFileBytes(p, d) { fakeFiles.set(p, new Uint8Array(d)); },
        async listFiles() { return []; },
        async kill() { killed++; },
      };

      const fakeProvider: ModelProvider = {
        async streamTurn(args) {
          const assistantTurns = args.messages.filter((m) => m.role === "assistant").length;
          if (assistantTurns === 0) {
            return {
              text: "Generating PDF and exporting.",
              toolCalls: [
                { id: "t1", name: "sandbox_bash", input: { command: "python3 gen.py" } },
                { id: "t2", name: "sandbox_export_file", input: { path: "/workspace/out/report.pdf", label: "Monthly Summary PDF" } },
              ],
              usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreateTokens: 0 },
              stopReason: "tool_use",
            };
          }
          return {
            text: "Generated and exported Monthly Summary PDF.",
            toolCalls: [],
            usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheCreateTokens: 0 },
            stopReason: "end",
          };
        },
      };

      const res = await runSandboxTaskTool(
        { tenantId, agentKey: "orchestrator", callerModel: "claude-sonnet-5-5" },
        { title: "Monthly Summary", goal: "Generate PDF report", saveToLibrary: false },
        { sandboxFactory: async () => fakeSandbox, provider: fakeProvider, skipBilling: true },
      );

      assert.equal(killed, 1, "sandbox destroyed after tool call");
      assert.ok(res.text.includes("Monthly Summary PDF"));
      assert.ok(res.artifact?.url.startsWith("/api/assistant/download/"));
      assert.equal(res.artifacts?.length, 1);
    });
  } finally {
    if (prevKey === undefined) delete process.env.E2B_API_KEY;
    else process.env.E2B_API_KEY = prevKey;
  }

  console.log("sandbox tools tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
