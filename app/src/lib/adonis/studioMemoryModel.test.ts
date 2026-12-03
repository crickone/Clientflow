// Run: npm test -- src/lib/adonis/studioMemoryModel.test.ts
import assert from "node:assert/strict";

import {
  buildStudioMemoryStarter,
  formatStudioMemoryPromptSection,
  normalizeStudioMemory,
  STUDIO_MEMORY_MAX_CHARS,
} from "./studioMemoryModel";

// 1. Normalization handles null, raw string, null bytes, CRLF, and max length.
const empty = normalizeStudioMemory(null);
assert.equal(empty.content, "");
assert.equal(empty.updatedAt, null);

const fromStr = normalizeStudioMemory("Line 1\r\nLine 2\0");
assert.equal(fromStr.content, "Line 1\nLine 2");

const huge = normalizeStudioMemory({ content: "x".repeat(STUDIO_MEMORY_MAX_CHARS + 500), updatedBy: "  Shane  " });
assert.equal(huge.content.length, STUDIO_MEMORY_MAX_CHARS);
assert.equal(huge.updatedBy, "Shane");

// 2. Prompt formatter omits blank memory and wraps non-blank Markdown cleanly.
assert.equal(formatStudioMemoryPromptSection("   \n  "), "");
const section = formatStudioMemoryPromptSection("- Always mention 24h notice");
assert.ok(section.includes("=== STUDIO MEMORY"));
assert.ok(section.includes("Always mention 24h notice"));

// 3. Starter template incorporates business name and clinical boundary section.
const starter = buildStudioMemoryStarter("Optimal Health");
assert.ok(starter.includes("# Optimal Health — Studio Memory"));
assert.ok(starter.includes("## Clinical & escalation boundaries"));

console.log("studioMemoryModel.test.ts: all checks passed.");
