// Run: npm test -- src/lib/cms/blogIndexInject.test.ts
import assert from "node:assert/strict";

import { injectPublishedBlogCards, type BlogIndexCard } from "./blogIndexInject";

const sampleCard: BlogIndexCard = {
  href: "/blog/how-to-choose-a-recovery-gift",
  title: "How to Choose a Recovery Gift & Relax",
  excerpt: "A quick guide to gifting recovery sessions in Clonmel.",
  eyebrow: "3 December 2026",
  imageUrl: "/site-media/optimal-health/12",
  imagePosition: "50% 40%",
};

// 1. Prepends native .tile cards inside .grid3 ahead of existing static cards.
const bespokeHtml = `<main><div class="grid3" data-stagger>\n<a class="tile" href="/blog-old">Old</a>\n</div></main>`;
const out = injectPublishedBlogCards(bespokeHtml, [sampleCard]);
assert.ok(out.includes('href="/blog/how-to-choose-a-recovery-gift"'), "new CMS post link injected");
assert.ok(out.includes("How to Choose a Recovery Gift &amp; Relax"), "title is HTML-escaped");
assert.ok(out.includes('class="tile__n">3 December 2026</p>'), "eyebrow uses native .tile__n");
assert.ok(
  out.indexOf("/blog/how-to-choose-a-recovery-gift") < out.indexOf("/blog-old"),
  "newest CMS post appears before static articles",
);

// 2. Deduplicates if the exact href is already present.
assert.equal(injectPublishedBlogCards(out, [sampleCard]), out, "does not duplicate an existing href");

// 3. Empty card list returns HTML unchanged.
assert.equal(injectPublishedBlogCards(bespokeHtml, []), bespokeHtml);

// 4. Fallback inserts before <footer> when no .grid3 exists.
const otherHtml = `<main><h1>Articles</h1></main><footer>Foot</footer>`;
const fallbackOut = injectPublishedBlogCards(otherHtml, [sampleCard]);
assert.ok(fallbackOut.includes('class="cms-grid"'));
assert.ok(fallbackOut.indexOf("cms-grid") < fallbackOut.indexOf("<footer>"));

console.log("blogIndexInject.test.ts: all checks passed.");
