import { marked } from "marked";

import { sanitizeHtml } from "@/lib/cms/html";

/**
 * Render markdown (blog posts, richtext blocks) to HTML. Synchronous. marked
 * passes raw HTML through, and posts are written by any staff member or
 * drafted by the model from outside sources, so the result goes through the
 * same rich-text allow-list as a kind:'html' block: no scripts, no handlers.
 */
export function renderMarkdown(md: string | null | undefined): string {
  if (!md) return "";
  return sanitizeHtml(marked.parse(md, { async: false, gfm: true, breaks: false }) as string);
}

/** Strip Markdown syntax into single-line plain text while keeping hyphenated words intact. */
export function plainTextFromMarkdown(md: string | null | undefined): string {
  if (!md) return "";
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, " ")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Truncate plain text to at most `max` characters without ever cutting a word
 * in half. Prefers ending on a complete sentence boundary inside the latter
 * part of the budget; otherwise snaps back to the last word boundary, strips
 * dangling trailing punctuation, and appends an ellipsis.
 */
export function truncateAtWordBoundary(raw: string | null | undefined, max = 160): string {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text || text.length <= max) return text;

  const minSentence = Math.floor(max * 0.55);
  const windowText = text.slice(0, max + 1);
  let bestSentenceEnd = -1;
  const sentenceRe = /[.!?](?:\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = sentenceRe.exec(windowText))) {
    const end = m.index + 1;
    if (end >= minSentence && end <= max) {
      bestSentenceEnd = end;
    }
  }
  if (bestSentenceEnd !== -1) {
    return text.slice(0, bestSentenceEnd).trim();
  }

  const slice = text.slice(0, max);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 0 ? slice.slice(0, lastSpace) : text.slice(0, Math.max(1, max - 1));
  const cleaned = cut.replace(/[\s,;:\-–—(\["'“‘]+$/u, "").trim();
  if (!cleaned) return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
  return /[.!?…]$/.test(cleaned) ? cleaned : `${cleaned}…`;
}

/** Plain-text excerpt from markdown, for meta descriptions / cards. */
export function excerptFromMarkdown(md: string | null | undefined, max = 160): string {
  return truncateAtWordBoundary(plainTextFromMarkdown(md), max);
}
