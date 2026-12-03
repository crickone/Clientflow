/**
 * Pure text cleaner turning Adonis markdown replies into crisp, natural prose
 * suitable for browser SpeechSynthesis ("Read replies aloud").
 */
export function cleanTextForSpeech(markdown: string | null | undefined, maxChars = 1200): string {
  if (!markdown) return "";
  let s = markdown
    // Remove hidden <followups> suggestion blocks completely.
    .replace(/<followups>[\s\S]*?<\/followups>/gi, "")
    // Remove fenced code blocks.
    .replace(/```[\s\S]*?```/g, " ")
    // Replace markdown links [label](url) with just the spoken label.
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    // Strip raw URLs so speech synthesis doesn't spell out https://...
    .replace(/https?:\/\/\S+/gi, "")
    // Remove markdown headings, bold/italic/code markers, blockquotes, and bullet prefixes.
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s+/gm, "")
    .replace(/[`*_~]/g, "")
    // Collapse whitespace cleanly.
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\.\s*\./g, ".")
    .trim();

  if (s.length > maxChars) {
    const cut = s.slice(0, maxChars);
    const lastEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    s = lastEnd > maxChars * 0.6 ? cut.slice(0, lastEnd + 1) : `${cut.trim()}...`;
  }
  return s;
}
