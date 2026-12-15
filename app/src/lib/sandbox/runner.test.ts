// Run: npm test -- src/lib/sandbox/runner.test.ts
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
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { deleteLibraryAsset } = requireLocal("../image/library") as typeof import("../image/library");
  const { runSandboxTask, truncateOutput, progressLabelForInnerTool } = requireLocal("./runner") as typeof import("./runner");
  type SandboxHandle = import("./types").SandboxHandle;
  type ModelProvider = import("../ai/providers/types").ModelProvider;
  type ProviderTurnResult = import("../ai/providers/types").ProviderTurnResult;

  // 1. Output truncation keeps head + tail
  const huge = "A".repeat(10_000) + "B".repeat(10_000);
  const truncated = truncateOutput(huge, 1000);
  assert.ok(truncated.length <= 1050);
  assert.ok(truncated.startsWith("AAA"));
  assert.ok(truncated.endsWith("BBB"));
  assert.ok(truncated.includes("truncated"));

  function makeFakeSandbox() {
    const fsMap = new Map<string, Uint8Array>([
      ["/skills/hyperframes/SKILL.md", Buffer.from("# HyperFrames Skill\nUse paused GSAP timelines.")],
    ]);
    let killed = 0;
    const commands: string[] = [];

    const handle: SandboxHandle = {
      sandboxId: "sbx_fake_runner",
      async runCommand(command) {
        commands.push(command);
        if (command.includes("render-demo")) {
          fsMap.set("/workspace/out/frame.png", Buffer.from("fake-png-bytes"));
          fsMap.set("/workspace/out/promo.mp4", Buffer.from("fake-rendered-mp4-bytes"));
          return { exitCode: 0, stdout: "Rendered promo.mp4 (1080x1920)", stderr: "" };
        }
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
      async readFile(p) {
        const b = fsMap.get(p);
        if (!b) throw new Error(`File not found: ${p}`);
        return Buffer.from(b).toString("utf8");
      },
      async readFileBytes(p) {
        const b = fsMap.get(p);
        if (!b) throw new Error(`File not found: ${p}`);
        return b;
      },
      async writeFile(p, content) {
        fsMap.set(p, Buffer.from(content, "utf8"));
      },
      async writeFileBytes(p, data) {
        fsMap.set(p, new Uint8Array(data));
      },
      async listFiles(dir) {
        const prefix = dir.endsWith("/") ? dir : `${dir}/`;
        return Array.from(fsMap.entries())
          .filter(([k]) => k.startsWith(prefix))
          .map(([k, v]) => ({ name: k.slice(prefix.length), path: k, type: "file" as const, size: v.byteLength }));
      },
      async kill() {
        killed++;
      },
    };
    return { handle, fsMap, commands, getKilled: () => killed };
  }

  function makeSequenceProvider(turns: ProviderTurnResult[]): ModelProvider {
    let idx = 0;
    return {
      async streamTurn() {
        const next = turns[idx++];
        if (!next) throw new Error(`Unexpected extra provider turn #${idx}`);
        return next;
      },
    };
  }

  const zeroUsage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreateTokens: 0 };

  await withScratchTenant(`sandbox-runner-test-${Date.now()}`, async (tenantId) => {
    // 2. Full happy path: read skill -> blocked write outside /workspace -> write inside /workspace -> bash -> inspect_image -> export_file -> kill
    const sbx = makeFakeSandbox();
    const seenVisionQuestions: string[] = [];
    const seenToolResults: string[] = [];

    const provider: ModelProvider = {
      async streamTurn(args) {
        const last = args.messages[args.messages.length - 1];
        if (last?.toolResults) {
          for (const tr of last.toolResults) seenToolResults.push(tr.content);
        }
        const turnNum = args.messages.filter((m) => m.role === "assistant").length;
        if (turnNum === 0) {
          return {
            text: "Reading HyperFrames skill and attempting disallowed write + valid write.",
            toolCalls: [
              { id: "c1", name: "sandbox_read_file", input: { path: "/skills/hyperframes/SKILL.md" } },
              { id: "c2", name: "sandbox_write_file", input: { path: "/skills/hack.txt", content: "nope" } },
              { id: "c3", name: "sandbox_write_file", input: { path: "/workspace/work/index.html", content: "<html>ok</html>" } },
            ],
            usage: zeroUsage,
            stopReason: "tool_use",
          };
        }
        if (turnNum === 1) {
          return {
            text: "Rendering and visually inspecting frame.",
            toolCalls: [
              { id: "c4", name: "sandbox_bash", input: { command: "render-demo" } },
              { id: "c5", name: "sandbox_inspect_image", input: { path: "/workspace/out/frame.png", question: "Check title legibility" } },
              { id: "c6", name: "sandbox_export_file", input: { path: "/workspace/out/promo.mp4", label: "Promo Reel" } },
            ],
            usage: zeroUsage,
            stopReason: "tool_use",
          };
        }
        return {
          text: "Rendered and exported Promo Reel (1080x1920).",
          toolCalls: [],
          usage: zeroUsage,
          stopReason: "end",
        };
      },
    };

    const outcome = await runSandboxTask(
      {
        tenantId,
        model: "claude-sonnet-5-5",
        title: "Render Promo Reel",
        goal: "Build a 1080x1920 animated promo reel.",
        skills: ["hyperframes"],
        saveToLibrary: true,
        libraryFolder: "Sandbox Exports",
      },
      {
        sandboxFactory: async () => sbx.handle,
        provider,
        skipBilling: true,
        inspectImage: async ({ question }) => {
          seenVisionQuestions.push(question);
          return "Frame looks crisp, high contrast, zero clipping.";
        },
      },
    );

    assert.equal(outcome.ok, true);
    assert.equal(outcome.sandboxId, "sbx_fake_runner");
    assert.equal(outcome.turnsUsed, 3);
    assert.equal(outcome.exportedFiles.length, 1);
    assert.equal(outcome.artifacts.length, 1);
    assert.equal(outcome.exportedFiles[0].filename, "promo.mp4");
    assert.equal(sbx.getKilled(), 1, "sandbox.kill() called exactly once on success");
    assert.equal(seenVisionQuestions[0], "Check title legibility");
    assert.ok(seenToolResults.some((t) => t.includes("Use paused GSAP timelines")), "skill file read");
    assert.ok(seenToolResults.some((t) => t.includes("outside allowed sandbox directories")), "write outside /workspace blocked");
    assert.equal(sbx.fsMap.has("/skills/hack.txt"), false, "disallowed write never touched /skills");
    assert.ok(sbx.fsMap.has("/workspace/brand/brand.json"), "brand.json staged");
    assert.ok(sbx.fsMap.has("/workspace/input/MANIFEST.json"), "MANIFEST.json staged");

    // Clean up exported library file from disk
    if (outcome.exportedFiles[0].libraryAssetId) {
      runWithTenant(tenantId, () => deleteLibraryAsset(outcome.exportedFiles[0].libraryAssetId!));
    }

    // 3. Guaranteed sandbox.kill() when provider throws mid-run
    const failingSbx = makeFakeSandbox();
    const throwingProvider = makeSequenceProvider([]); // throws on turn 1
    const failOutcome = await runSandboxTask(
      {
        tenantId,
        model: "claude-sonnet-5-5",
        title: "Failing Task",
        goal: "Trigger provider error.",
      },
      {
        sandboxFactory: async () => failingSbx.handle,
        provider: throwingProvider,
        skipBilling: true,
      },
    );

    assert.equal(failOutcome.ok, false);
    assert.ok(failOutcome.error?.includes("Unexpected extra provider turn"));
    assert.equal(failingSbx.getKilled(), 1, "sandbox.kill() MUST run even on exception");

    // 4. Exhausting maxTurns mid-tool-loop with 0 exported files returns ok:false (never a mid-thought false success)
    const capSbx = makeFakeSandbox();
    const endlessToolProvider = makeSequenceProvider([
      {
        text: "Panel 3 contrast looks weak, checking again.",
        toolCalls: [{ id: "c1", name: "sandbox_list_files", input: { path: "/workspace" } }],
        stopReason: "tool_use",
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheCreateTokens: 0 },
      },
      {
        text: "Still checking panel 3.",
        toolCalls: [{ id: "c2", name: "sandbox_list_files", input: { path: "/workspace" } }],
        stopReason: "tool_use",
        usage: { inputTokens: 120, outputTokens: 20, cacheReadTokens: 0, cacheCreateTokens: 0 },
      },
    ]);
    const capOutcome = await runSandboxTask(
      {
        tenantId,
        model: "claude-sonnet-5-5",
        title: "Stuck QA Video",
        goal: "Build a reel",
      },
      {
        sandboxFactory: async () => capSbx.handle,
        provider: endlessToolProvider,
        maxTurns: 2,
        skipBilling: true,
      },
    );
    assert.equal(capOutcome.ok, false, "exhausting maxTurns with 0 exports must fail honestly");
    assert.ok(capOutcome.error?.includes("2-step limit"));
    assert.equal(capOutcome.exportedFiles.length, 0);
    assert.equal(capSbx.getKilled(), 1);

    // 5. Plain-English progress milestones map inner tools cleanly (no VM/sandbox jargon)
    assert.equal(
      progressLabelForInnerTool("sandbox_bash", { command: "npx hyperframes render --output /workspace/out/reel.mp4" }),
      "Rendering final video",
    );
    assert.equal(
      progressLabelForInnerTool("sandbox_bash", { command: "node /skills/hyperframes/scripts/plugin-cli.mjs check --json" }),
      "Capturing preview frames",
    );
    assert.equal(
      progressLabelForInnerTool("sandbox_inspect_image", { path: "/workspace/work/preview_sheet.png" }),
      "Checking layout & visual quality",
    );
    assert.equal(
      progressLabelForInnerTool("sandbox_export_file", { path: "/workspace/out/reel.mp4" }),
      "Saving to Media Library",
    );
  });

  console.log("sandbox runner tests passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
