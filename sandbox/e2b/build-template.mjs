#!/usr/bin/env node
/**
 * Build and publish the `adonis-studio` custom template to E2B.
 *
 * Prerequisites:
 *   export E2B_API_KEY="e2b_..."
 *
 * Usage:
 *   node sandbox/e2b/build-template.mjs
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const requireFromApp = createRequire(path.join(repoRoot, "app", "package.json"));

const apiKey = process.env.E2B_API_KEY?.trim();
if (!apiKey) {
  console.error("ERROR: E2B_API_KEY environment variable is required.");
  console.error("Create an API key at https://e2b.dev/dashboard and run:");
  console.error('  E2B_API_KEY="e2b_..." node sandbox/e2b/build-template.mjs');
  process.exit(1);
}

// 1. Sync latest skills.sh folders into sandbox/e2b/skills/
console.log("Step 1/2: Syncing skills into sandbox/e2b/skills/...");
execFileSync(process.execPath, [path.join(__dirname, "sync-skills.mjs")], {
  stdio: "inherit",
});

const dockerfilePath = path.join(__dirname, "e2b.Dockerfile");
if (!fs.existsSync(dockerfilePath)) {
  console.error(`Missing Dockerfile at ${dockerfilePath}`);
  process.exit(1);
}

// 2. Build & publish E2B template via installed e2b SDK
console.log("\nStep 2/2: Building E2B template 'adonis-studio' (4 vCPU, 4096 MB RAM)...");
const { Template, defaultBuildLogger } = requireFromApp("e2b");

const templateName = process.env.E2B_TEMPLATE_ID?.trim() || "adonis-studio";
const template = Template({ fileContextPath: __dirname }).fromDockerfile(dockerfilePath);

const buildInfo = await Template.build(template, templateName, {
  cpuCount: 4,
  memoryMB: 4096,
  apiKey,
  onBuildLogs: defaultBuildLogger(),
});

console.log("\nTemplate built and published successfully!");
console.log("  Name:       ", buildInfo.name ?? templateName);
console.log("  Template ID:", buildInfo.templateId);
console.log("  Build ID:   ", buildInfo.buildId);
console.log("\nNext step — set these variables on Railway (service: clientflow):");
console.log(`  railway variables --set "E2B_API_KEY=${apiKey}" --set "E2B_TEMPLATE_ID=${buildInfo.name ?? templateName}"`);
