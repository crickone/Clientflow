// Run: npm test -- src/lib/blog/blogModel.test.ts
import assert from "node:assert/strict";
import { isGenericBlogTitle, parseBlogDraft, readingTimeMinutes, stripLeadingBlogHeader } from "./blogModel";

assert.equal(isGenericBlogTitle("Blog post"), true);
assert.equal(isGenericBlogTitle("  blog post  "), true);
assert.equal(isGenericBlogTitle("Untitled"), true);
assert.equal(isGenericBlogTitle("How to Choose a Massage This Black Friday"), false);

const full = parseBlogDraft(
  `# Hands-on massage or machine therapy: how to plan your January\n\nTagline: Decide in December while your diary is calm, and start January with five guided sessions already booked.\n\nMost people make their January plans on the first of January.\n\n## How the two approaches differ\n\nMassage adapts minute by minute.`,
  "Blog post",
);
assert.equal(full.title, "Hands-on massage or machine therapy: how to plan your January");
assert.equal(
  full.excerpt,
  "Decide in December while your diary is calm, and start January with five guided sessions already booked.",
);
assert.ok(full.body.startsWith("Most people make their January plans"));
assert.ok(!full.body.includes("# Hands-on massage"));
assert.ok(!full.body.includes("Tagline:"));

// Generic H1 ("# Blog post") falls back to non-generic campaign title or first H2
const genericH1 = parseBlogDraft(`# Blog post\n\nOpening paragraph.\n\n## Hands-on or machine: what the difference actually is\n\nBody.`, "Blog post");
assert.equal(genericH1.title, "Hands-on or machine: what the difference actually is");
assert.equal(genericH1.body.startsWith("Opening paragraph."), true);

const withCampaignFallback = parseBlogDraft(`# Blog post\n\nOpening paragraph.`, "Before Christmas, Plan January");
assert.equal(withCampaignFallback.title, "Before Christmas, Plan January");

// Italic standfirst right below H1 is captured cleanly
const italicDeck = parseBlogDraft(`# Why consistent recovery beats one-off sessions\n\n*Five structured visits build momentum that a single appointment rarely can.*\n\nBody paragraph.`);
assert.equal(italicDeck.title, "Why consistent recovery beats one-off sessions");
assert.equal(italicDeck.excerpt, "Five structured visits build momentum that a single appointment rarely can.");
assert.equal(italicDeck.body, "Body paragraph.");

// Stripping legacy header
const stripped = stripLeadingBlogHeader("# Blog post\n\nFirst paragraph.");
assert.equal(stripped.body, "First paragraph.");

assert.equal(readingTimeMinutes("word ".repeat(420)), 2);
assert.equal(readingTimeMinutes("short"), 1);

console.log("blogModel.test.ts: ok");
