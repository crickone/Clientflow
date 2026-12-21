/**
 * Structured plain-English Studio Memory model for Adonis.
 *
 * Pure, dependency-free normalization, section/rule parsing & serialization,
 * starter rules, and prompt formatting so operators can inspect and edit
 * everything Adonis remembers about their studio, gym, clinic, or club without
 * ever seeing raw Markdown syntax (`#`, `##`, `-`).
 *
 * Backward-compatible with any existing Markdown notes saved previously:
 * `parseStudioMemorySections` cleanly converts `#` / `##` headings and `-`
 * bullets into structured sections and rules, and `serializeStudioMemorySections`
 * persists clean, hash-free plain text.
 */

export const STUDIO_MEMORY_MAX_CHARS = 16_000;

export interface StudioMemoryRecord {
  content: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface StudioMemorySection {
  id: string;
  title: string;
  rules: string[];
}

export const EMPTY_STUDIO_MEMORY: StudioMemoryRecord = {
  content: "",
  updatedAt: null,
  updatedBy: null,
};

const LEGACY_DOC_BANNER_RE = /^#\s+.+(?:—|-)\s*Studio Memory\s*$/i;
const MARKDOWN_HEADING_RE = /^#{1,6}\s+(.+?)\s*#*$/;
const BULLET_LINE_RE = /^[-*•]\s+(.*)$/;

/** Normalize untrusted/stored Studio Memory into a clean, bounded StudioMemoryRecord. */
export function normalizeStudioMemory(
  raw: Partial<StudioMemoryRecord> | string | null | undefined,
): StudioMemoryRecord {
  if (typeof raw === "string") {
    return {
      content: sanitizeMemoryText(raw),
      updatedAt: null,
      updatedBy: null,
    };
  }
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_STUDIO_MEMORY };
  }
  const content = typeof raw.content === "string" ? sanitizeMemoryText(raw.content) : "";
  const updatedAt =
    typeof raw.updatedAt === "string" && raw.updatedAt.trim() ? raw.updatedAt.trim() : null;
  const updatedBy =
    typeof raw.updatedBy === "string" && raw.updatedBy.trim() ? raw.updatedBy.trim() : null;
  return { content, updatedAt, updatedBy };
}

function sanitizeMemoryText(input: string): string {
  const cleaned = input.replace(/\0/g, "").replace(/\r\n?/g, "\n");
  return cleaned.length > STUDIO_MEMORY_MAX_CHARS
    ? cleaned.slice(0, STUDIO_MEMORY_MAX_CHARS)
    : cleaned;
}

function findNextNonEmpty(lines: string[], startIdx: number): string | null {
  for (let i = startIdx; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/**
 * Parse stored Studio Memory (either legacy Markdown with `#`/`##`/`-` or clean
 * hash-free plain text with `•` bullets) into structured sections and rules.
 */
export function parseStudioMemorySections(
  raw: string | null | undefined,
): StudioMemorySection[] {
  const cleaned = sanitizeMemoryText(raw ?? "").trim();
  if (!cleaned) return [];

  const lines = cleaned.split("\n");
  const sections: StudioMemorySection[] = [];
  let current: StudioMemorySection | null = null;
  let sawBlank = true;

  const startSection = (title: string): StudioMemorySection => {
    const next: StudioMemorySection = {
      id: `sec-${sections.length + 1}`,
      title: title.trim() || "General rules",
      rules: [],
    };
    sections.push(next);
    current = next;
    return next;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      sawBlank = true;
      continue;
    }

    // Drop legacy boilerplate "# Studio Name — Studio Memory" banner line.
    if (LEGACY_DOC_BANNER_RE.test(line)) {
      sawBlank = true;
      continue;
    }

    // Legacy Markdown heading (# / ## / ### Heading).
    const mdHeading = line.match(MARKDOWN_HEADING_RE);
    if (mdHeading) {
      const headingText = mdHeading[1].trim();
      if (headingText) {
        startSection(headingText);
      }
      sawBlank = false;
      continue;
    }

    // Bullet rule line (- , * , • ).
    const bulletMatch = line.match(BULLET_LINE_RE);
    if (bulletMatch) {
      const ruleText = bulletMatch[1].trim();
      if (ruleText) {
        if (!current) startSection("General rules");
        current!.rules.push(ruleText);
      }
      sawBlank = false;
      continue;
    }

    // Plain line: treat as a section heading when it opens a block followed by
    // bullets (our clean serialized format) or ends with a colon.
    const nextNonEmpty = findNextNonEmpty(lines, i + 1);
    const nextIsBullet = nextNonEmpty !== null && BULLET_LINE_RE.test(nextNonEmpty);
    const endsWithColon = line.endsWith(":") && line.length <= 80;
    const isPlainHeading =
      sawBlank &&
      line.length <= 80 &&
      !line.endsWith(".") &&
      !line.endsWith("!") &&
      !line.endsWith("?") &&
      (nextIsBullet || endsWithColon);

    if (isPlainHeading) {
      const headingText = line.replace(/:+$/, "").trim();
      startSection(headingText || "General rules");
      sawBlank = false;
      continue;
    }

    if (!current) startSection("General rules");
    current!.rules.push(line);
    sawBlank = false;
  }

  return sections.filter((s) => s.title.trim().length > 0 || s.rules.length > 0);
}

/**
 * Serialize structured Studio Memory sections into clean, hash-free plain text.
 * Strips any accidental leading Markdown hashes or duplicate bullet prefixes.
 */
export function serializeStudioMemorySections(
  sections: ReadonlyArray<Pick<StudioMemorySection, "title" | "rules">>,
): string {
  const blocks: string[] = [];

  for (const section of sections) {
    const cleanTitle = section.title
      .replace(/\s*\n+\s*/g, " ")
      .replace(/^#{1,6}\s*/, "")
      .replace(/:+$/, "")
      .trim();

    const cleanRules = section.rules
      .map((rule) =>
        rule
          .replace(/\s*\n+\s*/g, " ")
          .replace(/^[-*•]\s*/, "")
          .trim(),
      )
      .filter((rule) => rule.length > 0);

    if (cleanRules.length === 0) continue;

    const heading = cleanTitle || "General rules";
    blocks.push([heading, ...cleanRules.map((rule) => `• ${rule}`)].join("\n"));
  }

  return sanitizeMemoryText(blocks.join("\n\n"));
}

/** Append a promoted rule into a matching section (or create one) cleanly. */
export function appendRuleToMemorySections(
  sections: ReadonlyArray<StudioMemorySection>,
  sectionTitle: string,
  ruleText: string,
  createId: () => string = () => `sec-${sections.length + 1}`,
): StudioMemorySection[] {
  const cleanRule = ruleText
    .replace(/\s*\n+\s*/g, " ")
    .replace(/^[-*•]\s*/, "")
    .trim();
  if (!cleanRule) return [...sections];

  const targetTitle = sectionTitle.trim() || "Standing rules";
  const targetKey = targetTitle.toLowerCase();
  const existingIdx = sections.findIndex((s) => s.title.trim().toLowerCase() === targetKey);

  if (existingIdx >= 0) {
    const existing = sections[existingIdx];
    const alreadyPresent = existing.rules.some(
      (r) => r.trim().toLowerCase() === cleanRule.toLowerCase(),
    );
    if (alreadyPresent) return [...sections];
    const updated: StudioMemorySection = {
      ...existing,
      rules: [...existing.rules.filter((r) => r.trim().length > 0), cleanRule],
    };
    return sections.map((s, idx) => (idx === existingIdx ? updated : s));
  }

  return [
    ...sections,
    {
      id: createId(),
      title: targetTitle,
      rules: [cleanRule],
    },
  ];
}

/** Format Studio Memory for injection into Adonis's live system prompt. */
export function formatStudioMemoryPromptSection(content: string | null | undefined): string {
  const trimmed = sanitizeMemoryText(content ?? "").trim();
  if (!trimmed) return "";
  return (
    "\n\n=== STUDIO MEMORY (standing studio rules from /adonis) ===\n" +
    trimmed
  );
}

/** Structured starter rules an operator can load into an empty Studio Memory. */
export function buildStudioMemoryStarterSections(
  businessName?: string,
): StudioMemorySection[] {
  const name = businessName?.trim();
  const voiceRule = name
    ? `Sound like ${name}: direct, warm, and human — never pushy or overly salesy.`
    : "Direct, warm, and human — never pushy or overly salesy.";

  return [
    {
      id: "sec-1",
      title: "Brand voice & tone",
      rules: [
        voiceRule,
        "Address members by first name and keep WhatsApp replies under 3 short sentences.",
      ],
    },
    {
      id: "sec-2",
      title: "Booking & cancellation rules",
      rules: [
        "Mention our 24-hour reschedule policy politely when moving a session.",
        "Offer two concrete open times whenever a lead asks about availability.",
      ],
    },
    {
      id: "sec-3",
      title: "Pricing & offers",
      rules: [
        "Never invent discounts or guarantees outside active offers in the catalog.",
        "Prioritise intro packs for first-time visitors before pitching ongoing memberships.",
      ],
    },
    {
      id: "sec-4",
      title: "Clinical & escalation boundaries",
      rules: [
        "Always hold medical questions, injury symptoms, or pregnancy queries for a human.",
      ],
    },
  ];
}

/** Starter Studio Memory note (clean, hash-free plain text). */
export function buildStudioMemoryStarter(businessName: string): string {
  return serializeStudioMemorySections(buildStudioMemoryStarterSections(businessName));
}
