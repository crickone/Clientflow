#!/usr/bin/env node
/**
 * Live smoke test for the published `adonis-studio` E2B microVM template.
 * Verifies Node, TypeScript, Python, FFmpeg, Playwright Chromium screenshot,
 * HyperFrames CLI, Remotion starter, and /skills/INDEX.md, then kills the VM.
 *
 * Usage:
 *   E2B_API_KEY="e2b_..." node sandbox/e2b/smoke-test.mjs
 */

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const requireFromApp = createRequire(path.join(repoRoot, "app", "package.json"));

const apiKey = process.env.E2B_API_KEY?.trim();
const templateId = process.env.E2B_TEMPLATE_ID?.trim() || "adonis-studio";

if (!apiKey) {
  console.error("ERROR: E2B_API_KEY is required to run the live smoke test.");
  process.exit(1);
}

const { Sandbox } = requireFromApp("e2b");
console.log(`Booting E2B sandbox from template "${templateId}"...`);
const sbx = await Sandbox.create(templateId, { apiKey, timeoutMs: 180_000 });
console.log(`Sandbox ready: ${sbx.sandboxId}`);

try {
  const checks = [
    ["Node.js", "node -v"],
    ["TypeScript", "tsc -v"],
    ["Python + libs", "python3 -c 'import pandas, PIL, matplotlib, pypdf, openpyxl, reportlab; print(\"python-ok\")'"],
    ["FFmpeg", "ffmpeg -version | head -n 1"],
    ["HyperFrames CLI", "hyperframes --version"],
    ["HyperFrames doctor", "hyperframes doctor --json || true"],
    ["Skills index", "cat /skills/INDEX.md"],
    ["Remotion starter", "ls /opt/templates/remotion/node_modules/remotion/package.json"],
    [
      "Playwright Chromium screenshot",
      `node -e 'const { chromium } = require("playwright"); (async () => { const b = await chromium.launch(); const p = await b.newPage(); await p.setContent("<h1>Adonis Sandbox OK</h1>"); await p.screenshot({ path: "/workspace/out/smoke.png" }); await b.close(); console.log("playwright-ok"); })();'`,
    ],
  ];

  for (const [label, cmd] of checks) {
    const res = await sbx.commands.run(cmd, {
      cwd: "/workspace",
      timeoutMs: 60_000,
      envs: {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        PLAYWRIGHT_BROWSERS_PATH: "/opt/pw-browsers",
        NODE_PATH: "/usr/local/lib/node_modules",
      },
    });
    console.log(`\n[PASS] ${label}`);
    console.log(res.stdout.trim());
  }

  const pngBytes = await sbx.files.read("/workspace/out/smoke.png", { format: "bytes" });
  console.log(`\n[PASS] Downloaded screenshot from sandbox: ${pngBytes.byteLength} bytes`);
} finally {
  await sbx.kill();
  console.log(`\nDestroyed sandbox ${sbx.sandboxId}.`);
}
