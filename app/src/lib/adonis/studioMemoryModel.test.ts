// Run: npm test -- src/lib/adonis/studioMemoryModel.test.ts
import assert from "node:assert/strict";

import {
  appendRuleToMemorySections,
  buildStudioMemoryStarter,
  buildStudioMemoryStarterSections,
  formatStudioMemoryPromptSection,
  normalizeStudioMemory,
  parseStudioMemorySections,
  serializeStudioMemorySections,
  STUDIO_MEMORY_MAX_CHARS,
} from "./studioMemoryModel";

// 1. Normalization handles null, raw string, null bytes, CRLF, and max length.
const empty = normalizeStudioMemory(null);
assert.equal(empty.content, "");
assert.equal(empty.updatedAt, null);

const fromStr = normalizeStudioMemory("Line 1\r\nLine 2\0");
assert.equal(fromStr.content, "Line 1\nLine 2");

const huge = normalizeStudioMemory({
  content: "x".repeat(STUDIO_MEMORY_MAX_CHARS + 500),
  updatedBy: "  Shane  ",
});
assert.equal(huge.content.length, STUDIO_MEMORY_MAX_CHARS);
assert.equal(huge.updatedBy, "Shane");

// 2. Prompt formatter omits blank memory and wraps non-blank rules cleanly.
assert.equal(formatStudioMemoryPromptSection("   \n  "), "");
const section = formatStudioMemoryPromptSection("• Always mention 24h notice");
assert.ok(section.includes("=== STUDIO MEMORY"));
assert.ok(section.includes("Always mention 24h notice"));

// 3. Starter template incorporates business name, has clinical boundaries, and has zero Markdown hashes.
const starter = buildStudioMemoryStarter("Optimal Health");
assert.ok(starter.includes("Optimal Health"));
assert.ok(starter.includes("Clinical & escalation boundaries"));
assert.ok(!starter.includes("#"), "starter must not contain raw Markdown hashes");
assert.equal(buildStudioMemoryStarterSections("Optimal Health").length, 4);

// 4. Legacy Markdown with #, ##, and - bullets parses cleanly with zero hashes and round-trips losslessly.
const legacyMarkdown = [
  "# Alder Recovery Studio — Studio Memory",
  "",
  "## Brand voice & tone",
  "- Direct, calm, and human — never hypey or overly salesy.",
  "- Address members by first name; keep WhatsApp replies under 3 short sentences.",
  "",
  "## Booking & cancellation rules",
  "- Mention our 24-hour reschedule policy politely when moving a session.",
  "",
  "## Clinical & escalation boundaries",
  "Always hold medical questions for a clinician.",
].join("\n");

const parsedLegacy = parseStudioMemorySections(legacyMarkdown);
assert.equal(parsedLegacy.length, 3);
assert.equal(parsedLegacy[0].title, "Brand voice & tone");
assert.equal(parsedLegacy[0].rules.length, 2);
assert.equal(parsedLegacy[0].rules[0], "Direct, calm, and human — never hypey or overly salesy.");
assert.equal(parsedLegacy[2].title, "Clinical & escalation boundaries");
assert.deepEqual(parsedLegacy[2].rules, ["Always hold medical questions for a clinician."]);

const serialized = serializeStudioMemorySections(parsedLegacy);
assert.ok(!serialized.includes("#"), "serialized output must never include Markdown hashes");
assert.ok(serialized.includes("Brand voice & tone\n• Direct, calm, and human"));

const reparsed = parseStudioMemorySections(serialized);
assert.deepEqual(
  reparsed.map((s) => ({ title: s.title, rules: s.rules })),
  parsedLegacy.map((s) => ({ title: s.title, rules: s.rules })),
  "clean serialized format round-trips identically",
);

// 5. Plain unheaded notes fall back cleanly to General rules without losing text.
const plainNote = parseStudioMemorySections(
  "Always mention free parking behind the clinic.\nNever offer ad-hoc discounts.",
);
assert.equal(plainNote.length, 1);
assert.equal(plainNote[0].title, "General rules");
assert.equal(plainNote[0].rules.length, 2);

// 6. Promoting a learned rule appends into a matching section or creates one without duplicates.
const withPromoted = appendRuleToMemorySections(
  parsedLegacy,
  "Learned rules",
  "Keep Instagram DMs under two short sentences.",
);
assert.equal(withPromoted.length, 4);
assert.equal(withPromoted[3].title, "Learned rules");
assert.deepEqual(withPromoted[3].rules, ["Keep Instagram DMs under two short sentences."]);

const deduped = appendRuleToMemorySections(
  withPromoted,
  "learned rules",
  "Keep Instagram DMs under two short sentences.",
);
assert.equal(deduped[3].rules.length, 1, "duplicate promoted rule is not added twice");

console.log("studioMemoryModel.test.ts: all checks passed.");
