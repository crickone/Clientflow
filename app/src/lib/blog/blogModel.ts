/**
 * Pure editorial parser and helpers for blog posts (no DB, no server imports).
 *
 * Ensures Adonis-generated blog posts always carry a genuine headline,
 * standfirst tagline, clean body without a duplicated H1, and reading time.
 */

const GENERIC_TITLES = new Set([
  "",
  "blog",
  "blog post",
  "article",
  "post",
  "untitled",
  "untitled post",
  "new post",
  "new blog post",
  "draft",
]);

/** True when a title is an internal placeholder like "Blog post" rather than a real headline. */
export function isGenericBlogTitle(title: string | null | undefined): boolean {
  const clean = (title ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return GENERIC_TITLES.has(clean);
}

export interface ParsedBlogDraft {
  title: string;
  excerpt: string;
  /** Clean markdown body with the leading `# Title` and `Tagline:` lines removed. */
  body: string;
  /** Combined markdown (`# Title\n\nTagline: ...\n\n<body>`) for campaign previews/copying. */
  rawMarkdown: string;
}

function cleanLine(s: string): string {
  return s
    .trim()
    .replace(/^[*_]+|[*_]+$/g, "")
    .replace(/^["']|["']$/g, "")
    .trim();
}

/**
 * Extract headline, tagline/standfirst, and clean body from a markdown blog
 * draft. Never throws. Strips any leading `# Heading` and `Tagline:` /
 * `Subtitle:` / `Standfirst:` line from `body` so the live page never renders
 * the headline twice.
 */
export function parseBlogDraft(raw: string | null | undefined, fallbackTitle = ""): ParsedBlogDraft {
  const lines = (raw ?? "").replace(/\r\n/g, "\n").split("\n");
  let idx = 0;
  while (idx < lines.length && !lines[idx]!.trim()) idx += 1;

  let extractedTitle = "";
  let extractedExcerpt = "";

  // 1. Optional leading `# Title` or `Title: ...` / `Headline: ...`
  if (idx < lines.length) {
    const first = lines[idx]!.trim();
    const h1 = first.match(/^#\s+(.+)$/);
    const labeled = first.match(/^(?:\*{1,2})?(?:headline|title)(?:\*{1,2})?\s*:\s*(.+)$/i);
    if (h1) {
      extractedTitle = cleanLine(h1[1]!);
      idx += 1;
    } else if (labeled) {
      extractedTitle = cleanLine(labeled[1]!);
      idx += 1;
    }
  }

  while (idx < lines.length && !lines[idx]!.trim()) idx += 1;

  // 2. Optional `Tagline:` / `Subtitle:` / `Standfirst:` or single italic standfirst line right under the headline
  if (idx < lines.length) {
    const next = lines[idx]!.trim();
    const tagMatch = next.match(/^(?:\*{1,2})?(?:tagline|subtitle|standfirst|subhead|deck)(?:\*{1,2})?\s*:\s*(.+)$/i);
    const italicLine = next.match(/^\*([^*\n]{20,240})\*$/) || next.match(/^_([^_\n]{20,240})_$/);
    if (tagMatch) {
      extractedExcerpt = cleanLine(tagMatch[1]!);
      idx += 1;
    } else if (italicLine) {
      extractedExcerpt = cleanLine(italicLine[1]!);
      idx += 1;
    }
  }

  while (idx < lines.length && !lines[idx]!.trim()) idx += 1;
  const body = lines.slice(idx).join("\n").trim();

  // Resolve final title: prefer a non-generic extracted title, else non-generic fallback,
  // else first concrete `##` section heading, else whatever was supplied.
  let title = "";
  if (!isGenericBlogTitle(extractedTitle)) {
    title = extractedTitle;
  } else if (!isGenericBlogTitle(fallbackTitle)) {
    title = fallbackTitle.trim();
  } else {
    const h2 = body.match(/^##\s+(.+)$/m);
    if (h2 && !isGenericBlogTitle(h2[1])) {
      title = cleanLine(h2[1]!);
    } else {
      title = extractedTitle || fallbackTitle.trim() || "Clinic Guide";
    }
  }

  const rawParts = [`# ${title}`];
  if (extractedExcerpt) rawParts.push(`Tagline: ${extractedExcerpt}`);
  if (body) rawParts.push(body);

  return {
    title,
    excerpt: extractedExcerpt,
    body,
    rawMarkdown: rawParts.join("\n\n"),
  };
}

/**
 * Strip a leading `# Heading` (and optional `Tagline:` line) from stored blog
 * markdown so the public blog template (which renders its own `<h1>`) never
 * repeats the title twice.
 */
export function stripLeadingBlogHeader(markdown: string): { body: string; tagline: string } {
  const parsed = parseBlogDraft(markdown);
  return { body: parsed.body || markdown.trim(), tagline: parsed.excerpt };
}

/** Reading time estimate in minutes (minimum 1 min). */
export function readingTimeMinutes(markdown: string | null | undefined): number {
  if (!markdown) return 1;
  const words = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~\-\[\]()]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 210));
}
