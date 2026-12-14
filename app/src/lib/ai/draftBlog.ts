import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { Therapy } from "@/lib/db/schema";
import {
  getBusinessContext,
  getSignoffRule,
} from "@/lib/ai/businessContext";
import { CONTENT_MODEL, supportsAdaptiveThinking } from "@/lib/ai/client";
import { meteredComplete, meteredCreate, type MeterContext } from "@/lib/ai/metered";
import { assertAiAllowed } from "@/lib/ai/usage";
import { isGenericBlogTitle, parseBlogDraft } from "@/lib/blog/blogModel";

// Blog-specific task + format rules. The business identity, services, and voice
// are supplied by getBusinessContext() (venue-aware) and prepended at call time.
const BLOG_FORMAT_RULES = `You write blog posts that are friendly, informative, and grounded. They are intended to drive curiosity and bookings — not to sell or lecture.

Formatting:
- No emojis. No clickbait. No bullet lists of vague benefits.
- Write in markdown with this exact structure:
    1. First line: a single \`# Headline\` line — concrete, editorial, and specific (6 to 12 words). Never write generic placeholders like "Blog post" or internal campaign code names.
    2. Second line (after a blank line): \`Tagline: <one crisp editorial sentence of 14 to 26 words summarizing the article's core insight and why it matters to the reader>\`.
    3. Body: use \`##\` for concrete section headings (e.g. "How a session feels" not "Benefits"), short readable paragraphs, \`**bold**\` sparingly for the most important phrases, and short bullet lists only for concrete steps or items.
- End with a short closing paragraph that asks the reader to sign up (see the sign-off rule below), mentioning the business by name, but keep it understated — a sentence or two at most.

Output format:
- Return ONLY the markdown post starting with \`# Headline\` followed by \`Tagline: ...\`.
- Do not add a preamble, sign-off, or notes about the writing process.`;

export interface BlogDraftInput {
  title: string;
  /** When true (or when `title` is a generic placeholder like "Blog post"), the model invents a real editorial headline instead of echoing `title`. */
  writeTitle?: boolean;
  inputMode: "prompt" | "therapy" | "video";
  prompt: string | null;
  tone: string | null;
  targetWords: number;
  therapy: Therapy | null;
  videoTranscript: string | null;
  videoProjectName: string | null;
}

export interface BlogDraftResult {
  title: string;
  excerpt: string;
  /** Clean body markdown without the leading `# Headline` and `Tagline:` lines. */
  content: string;
  /** Full markdown (`# Headline\n\nTagline: ...\n\n<content>`) for review/copying. */
  rawMarkdown: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheCreationInputTokens: number;
    cacheReadInputTokens: number;
  };
}

function buildUserPrompt(input: BlogDraftInput): string {
  const lines: string[] = [];
  const shouldInventTitle = Boolean(input.writeTitle) || isGenericBlogTitle(input.title);
  if (shouldInventTitle) {
    lines.push("Headline: write a specific, compelling editorial headline (6-12 words) that fits this topic — do not use 'Blog post' or an internal campaign label.");
  } else {
    lines.push(`Blog post headline: ${input.title}`);
  }
  lines.push("Tagline: include a crisp 1-sentence standfirst right under the headline as `Tagline: ...`.");
  lines.push(`Target length: roughly ${input.targetWords} words.`);
  if (input.tone && input.tone.trim()) {
    lines.push(`Tone notes: ${input.tone.trim()}`);
  }
  lines.push("");

  if (input.inputMode === "prompt") {
    lines.push("Source: a topic prompt from the operator.");
    lines.push(`Topic: ${input.prompt?.trim() || input.title}`);
  } else if (input.inputMode === "therapy") {
    const therapyName = input.therapy?.name ?? "(unknown therapy)";
    lines.push(`Source: focused on a specific therapy — ${therapyName}.`);
    if (input.therapy?.description) {
      lines.push(`Therapy description: ${input.therapy.description}`);
    }
    if (input.therapy) {
      lines.push(
        `Default session: ${input.therapy.defaultDurationMinutes} minutes, €${input.therapy.defaultPriceEur}.`,
      );
    }
    if (input.prompt && input.prompt.trim()) {
      lines.push(`Angle the operator wants: ${input.prompt.trim()}`);
    }
  } else if (input.inputMode === "video") {
    lines.push(
      "Source: repurpose the transcript of a video the clinic owner recorded.",
    );
    if (input.videoProjectName) {
      lines.push(`Original video: "${input.videoProjectName}"`);
    }
    lines.push(
      "Use the transcript as raw material — pull out the key ideas, restructure for a reader (not a viewer), and tighten the language. Do not quote the transcript verbatim.",
    );
    if (input.prompt && input.prompt.trim()) {
      lines.push(`Angle the operator wants: ${input.prompt.trim()}`);
    }
    lines.push("");
    lines.push("Transcript:");
    lines.push(input.videoTranscript?.trim() || "(transcript missing)");
  }

  lines.push("");
  lines.push(
    "Write the full blog post in markdown, starting with `# Headline` followed by `Tagline: ...` and then the article body.",
  );
  return lines.join("\n");
}

/**
 * `meter` ({tenantId, agentKey}) is required because this generator is the
 * actual paid model call — it goes through `meteredCreate`, which enforces the
 * tenant's monthly AI cap and records the spend, so no caller can invoke it
 * unmetered. The two callers pass different agentKeys — "blog" (the CMS blog
 * editor's Generate button, via runBlogGeneration) and "marketing" (the
 * Marketing agent's draft_blog_post tool) — so the per-agent spend breakdown
 * stays meaningful.
 *
 * `model` defaults to CONTENT_MODEL (Content Studio / the marketing tool
 * never pass it); the campaign kit (lib/campaigns/generate.ts) is the one
 * caller that overrides it with the tenant's chosen campaign build model.
 */
export async function draftBlogPost(
  input: BlogDraftInput,
  meter: MeterContext,
  model: string = CONTENT_MODEL,
): Promise<BlogDraftResult> {
  let raw: string;
  let usage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };

  if (model.startsWith("openrouter:")) {
    assertAiAllowed(meter.tenantId);
    const system = `${getBusinessContext()}\n\n${BLOG_FORMAT_RULES}\n\n${getSignoffRule("blog")}`;
    raw = (await meteredComplete(meter, { model, system, prompt: buildUserPrompt(input), maxTokens: 4096 })).trim();
  } else {
    const message = await meteredCreate(meter, () => ({
      model,
      max_tokens: 4096,
      ...(supportsAdaptiveThinking(model) ? { thinking: { type: "adaptive" as const } } : {}),
      system: [
        {
          type: "text",
          text: `${getBusinessContext()}\n\n${BLOG_FORMAT_RULES}\n\n${getSignoffRule("blog")}`,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [
        {
          role: "user",
          content: buildUserPrompt(input),
        },
      ],
    }));

    raw = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    usage = {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    };
  }

  const parsed = parseBlogDraft(raw, input.title);

  return {
    title: parsed.title,
    excerpt: parsed.excerpt,
    content: parsed.body || raw,
    rawMarkdown: parsed.rawMarkdown,
    usage,
  };
}
