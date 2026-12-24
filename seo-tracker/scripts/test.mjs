#!/usr/bin/env node
/**
 * Minimal test runner: discovers all *.test.ts files under src/ and executes
 * them with tsx. Plain node:assert/strict scripts exit non-zero on failure.
 *
 *   npm test            # run all
 *   npm test -- <path>  # run one file
 */
import { readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const cwd = process.cwd();
const tsx = join(cwd, "node_modules", ".bin", "tsx");
if (!existsSync(tsx)) {
  console.error("tsx not found - run `npm install` first.");
  process.exit(1);
}

function findTests(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...findTests(p));
    else if (entry.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

const arg = process.argv[2];
const files = arg ? [join(cwd, arg)] : findTests(join(cwd, "src")).sort();

if (files.length === 0) {
  console.log("No *.test.ts files found under src/.");
  process.exit(0);
}

let failed = 0;
for (const file of files) {
  const rel = file.replace(cwd + "/", "");
  console.log(`\n[RUN] ${rel}`);
  const res = spawnSync(tsx, [file], {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, "--conditions=react-server"]
        .filter(Boolean)
        .join(" "),
    },
  });
  if (res.status !== 0) {
    failed++;
    console.log(`[FAIL] ${rel}`);
  } else {
    console.log(`[PASS] ${rel}`);
  }
}

const total = files.length;
console.log(
  `\n${failed ? "FAIL" : "PASS"}: ${total - failed}/${total} test file(s) passed`,
);
process.exit(failed ? 1 : 0);
