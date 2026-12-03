/**
 * Plain-Markdown Studio Memory model for Adonis.
 *
 * Pure, dependency-free normalization, starter template, and prompt formatting
 * so operators can inspect and edit everything Adonis remembers about their
 * gym, recovery studio, or clinic in one transparent Markdown file.
 */

export const STUDIO_MEMORY_MAX_CHARS = 16_000;

export interface StudioMemoryRecord {
  content: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const EMPTY_STUDIO_MEMORY: StudioMemoryRecord = {
  content: "",
  updatedAt: null,
  updatedBy: null,
};

/** Normalize untrusted/stored Markdown into a clean, bounded StudioMemoryRecord. */
export function normalizeStudioMemory(
  raw: Partial<StudioMemoryRecord> | string | null | undefined,
): StudioMemoryRecord {
  if (typeof raw === "string") {
    return {
      content: sanitizeMarkdown(raw),
      updatedAt: null,
      updatedBy: null,
    };
  }
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_STUDIO_MEMORY };
  }
  const content = typeof raw.content === "string" ? sanitizeMarkdown(raw.content) : "";
  const updatedAt =
    typeof raw.updatedAt === "string" && raw.updatedAt.trim() ? raw.updatedAt.trim() : null;
  const updatedBy =
    typeof raw.updatedBy === "string" && raw.updatedBy.trim() ? raw.updatedBy.trim() : null;
  return { content, updatedAt, updatedBy };
}

function sanitizeMarkdown(input: string): string {
  const cleaned = input.replace(/\0/g, "").replace(/\r\n?/g, "\n");
  return cleaned.length > STUDIO_MEMORY_MAX_CHARS
    ? cleaned.slice(0, STUDIO_MEMORY_MAX_CHARS)
    : cleaned;
}

/** Format Studio Memory for injection into Adonis's live system prompt. */
export function formatStudioMemoryPromptSection(content: string | null | undefined): string {
  const trimmed = sanitizeMarkdown(content ?? "").trim();
  if (!trimmed) return "";
  return (
    "\n\n=== STUDIO MEMORY (editable plain-Markdown rules from /adonis) ===\n" +
    trimmed
  );
}

/** Starter Markdown outline an operator can load into an empty Studio Memory file. */
export function buildStudioMemoryStarter(businessName: string): string {
  const name = businessName.trim() || "our studio";
  return [
    `# ${name} — Studio Memory`,
    "",
    "## Brand voice & tone",
    "- Direct, warm, and human — never pushy or overly salesy.",
    "- Address members by first name and keep WhatsApp replies under 3 short sentences.",
    "",
    "## Booking & cancellation rules",
    "- Mention our 24-hour reschedule policy politely when moving a session.",
    "- Offer two concrete open times whenever a lead asks about availability.",
    "",
    "## Pricing & offers",
    "- Never invent discounts or guarantees outside active offers in the catalog.",
    "- Prioritise intro packs for first-time visitors before pitching ongoing memberships.",
    "",
    "## Clinical & escalation boundaries",
    "- Always hold medical questions, injury symptoms, or pregnancy queries for a human.",
  ].join("\n");
}
