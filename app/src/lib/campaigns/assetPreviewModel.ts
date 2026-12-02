/**
 * Pure parsers for turning campaign kit text assets (ad copy, video scripts)
 * into structured preview data so operators see realistic ad and scene previews
 * instead of raw plain text. Zero DB/server imports.
 */

export interface ParsedAdCopy {
  angle?: string;
  hook?: string;
  headline: string;
  primaryText: string;
  description: string;
  ctaLabel: string;
  rawCta: string;
}

const SHORT_CTA_PATTERNS: Array<[RegExp, string]> = [
  [/book\s+now|book\s+your|schedule/i, "Book Now"],
  [/sign\s+up|register/i, "Sign Up"],
  [/get\s+offer|claim|save\b/i, "Get Offer"],
  [/shop|buy\b/i, "Shop Now"],
  [/call|phone/i, "Call Now"],
  [/message|whatsapp|dm\b/i, "Send Message"],
  [/learn\s+more|find\s+out|see\s+details/i, "Learn More"],
];

/** Turn free-form CTA instructions ("Click the link to sign up.") into a crisp Meta CTA button label. */
export function normalizeAdCtaLabel(raw: string): string {
  const clean = raw.trim().replace(/^["']|["']$/g, "").replace(/[.!]+$/, "").trim();
  if (!clean) return "Learn More";
  if (clean.length <= 18 && !/click|link|tap|here/i.test(clean)) return clean;
  for (const [re, label] of SHORT_CTA_PATTERNS) {
    if (re.test(clean)) return label;
  }
  return "Learn More";
}

/**
 * Parse labelled Meta ad copy (`Headline:`, `Primary text:`, `Description:`,
 * `CTA:`) into fields suitable for `<AdPreview />`. Falls back gracefully if
 * an ad was written without explicit labels.
 */
export function parseAdCopy(raw: string, fallbackHeadline = ""): ParsedAdCopy {
  const text = raw.trim();
  if (!text) {
    return { headline: fallbackHeadline, primaryText: "", description: "", ctaLabel: "Learn More", rawCta: "" };
  }

  const sections: Record<"angle" | "hook" | "headline" | "primary" | "description" | "cta", string[]> = {
    angle: [],
    hook: [],
    headline: [],
    primary: [],
    description: [],
    cta: [],
  };
  const loose: string[] = [];
  let active: keyof typeof sections | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const cleaned = line.replace(/^\*{1,2}|\*{1,2}$/g, "").trim();
    const match = cleaned.match(/^(angle|image\s*hook|hook|headline|primary\s*text|body(?:\s*copy)?|ad\s*copy|copy|description|link\s*description|cta|call\s*to\s*action)\s*:\s*(.*)$/i);
    if (match) {
      const key = match[1].toLowerCase();
      const rest = match[2].replace(/^\*{1,2}|\*{1,2}$/g, "").trim();
      if (key === "angle") active = "angle";
      else if (key === "hook" || key.includes("hook")) active = "hook";
      else if (key === "headline") active = "headline";
      else if (key === "cta" || key.startsWith("call")) active = "cta";
      else if (key.includes("description")) active = "description";
      else active = "primary";
      if (rest) sections[active].push(rest);
      continue;
    }
    if (!line) {
      if (active === "primary" && sections.primary.length > 0) sections.primary.push("");
      continue;
    }
    if (active) {
      sections[active].push(line);
    } else {
      loose.push(line);
    }
  }

  const angle = sections.angle.join(" ").trim();
  const hook = sections.hook.join(" ").trim();
  const headline = sections.headline.join(" ").trim() || fallbackHeadline;
  const primaryText = (sections.primary.length > 0 ? sections.primary : loose)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const description = sections.description.join(" ").trim();
  const rawCta = sections.cta.join(" ").trim();

  return {
    ...(angle ? { angle } : {}),
    ...(hook ? { hook } : {}),
    headline,
    primaryText,
    description,
    ctaLabel: normalizeAdCtaLabel(rawCta),
    rawCta,
  };
}

/**
 * Parse a multi-version static ad draft (`Ad 1`, `Ad 2`, `Ad 3` or `Version 1`,
 * `Version 2`, `Version 3`) into an array of ParsedAdCopy entries. Falls back
 * to a single-element array via `parseAdCopy` for legacy single-ad drafts.
 */
export function parseMultiAdCopy(raw: string, fallbackHeadline = ""): ParsedAdCopy[] {
  const text = raw.trim();
  if (!text) return [];
  const headerRe = /^(?:#{1,3}\s*)?(?:\*{1,2})?(?:static\s+ad|ad|version)\s+(\d+)(?:\s*(?:—|–|-|:)\s*(.*))?(?:\*{1,2})?$/i;
  const lines = text.split(/\r?\n/);
  const blocks: Array<{ angleHint: string; bodyLines: string[] }> = [];
  let current: { angleHint: string; bodyLines: string[] } | null = null;

  for (const line of lines) {
    const m = line.trim().match(headerRe);
    if (m) {
      if (current) blocks.push(current);
      const hint = (m[2] ?? "").replace(/^\*{1,2}|\*{1,2}$/g, "").trim();
      current = { angleHint: hint, bodyLines: [] };
      continue;
    }
    if (current) current.bodyLines.push(line);
  }
  if (current) blocks.push(current);

  if (blocks.length < 2) {
    return [parseAdCopy(text, fallbackHeadline)];
  }

  return blocks.map((b) => {
    const parsed = parseAdCopy(b.bodyLines.join("\n"), fallbackHeadline);
    return {
      ...parsed,
      angle: parsed.angle || b.angleHint || undefined,
    };
  });
}

export interface ParsedScriptScene {
  index: number;
  direction: string;
  spoken: string;
}

/**
 * Parse a numbered video script (`1. [Visual / on-screen cue] Voiceover...`)
 * into clean scene blocks for visual review.
 */
export function parseVideoScript(raw: string): ParsedScriptScene[] {
  const text = raw.trim();
  if (!text) return [];
  const blocks = text
    .split(/\n(?=\s*(?:\d+[.)]|scene\s+\d+[:.)]?)\s+)/i)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length <= 1 && !/^\s*(?:\d+[.)]|scene\s+\d+)/i.test(text)) {
    return [{ index: 1, direction: "", spoken: text }];
  }

  return blocks.map((block, i) => {
    const stripped = block.replace(/^\s*(?:scene\s+)?(\d+)[.):-]\s*/i, "").trim();
    const numMatch = block.match(/^\s*(?:scene\s+)?(\d+)[.):-]/i);
    const index = numMatch ? Number(numMatch[1]) : i + 1;

    const bracketMatch = stripped.match(/^\[([^\]]+)\]\s*([\s\S]*)$/);
    if (bracketMatch) {
      return {
        index,
        direction: bracketMatch[1].trim(),
        spoken: bracketMatch[2].trim(),
      };
    }
    return { index, direction: "", spoken: stripped };
  });
}

/** Extract clean display hostname (`optimalhealthatinspire.ie`) from a URL. */
export function displayHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] || null;
  }
}
