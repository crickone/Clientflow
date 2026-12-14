import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import {
  getBusinessContext,
  getSignoffRule,
} from "@/lib/ai/businessContext";
import { CONTENT_MODEL, supportsAdaptiveThinking } from "@/lib/ai/client";
import { splitSubjectLine } from "@/lib/ai/subjectLine";
import { meteredComplete, meteredCreate, type MeterContext } from "@/lib/ai/metered";
import { assertAiAllowed } from "@/lib/ai/usage";

/**
 * Campaign-specific task + format rules. The business identity, services,
 * and voice are supplied by getBusinessContext() (venue-aware) and prepended
 * at call time — mirrors draftBlog.ts exactly, just for a marketing-email
 * body instead of a blog post.
 *
 * IMPORTANT: the output is PLAIN TEXT, not markdown or HTML. The composer
 * (CampaignEditor) stores this draft verbatim as the campaign's raw body;
 * the later send task pipes it through textToParagraphs -> renderEmailShell
 * (lib/email.ts) to build the actual outbound HTML (see
 * lib/automations/scheduler.ts's birthday email for the same chaining).
 * textToParagraphs HTML-escapes its input and only understands blank-line-
 * separated paragraphs — any markdown/HTML syntax in the draft would show up
 * literally to the reader, so the rules below forbid it.
 */
const CAMPAIGN_FORMAT_RULES = `You write the BODY of a marketing email — a short, direct message sent to
the business's own mailing list (people who already opted in: existing
leads and customers). It is NOT a blog post: keep it scannable and built to
be read on a phone in a few seconds, not a long-form article.

Formatting:
- Return PLAIN TEXT ONLY. No markdown (no #, *, _, -, [links](...)) and no
  HTML tags — the output is inserted into an email template verbatim, so any
  markdown/HTML syntax would show up literally to the reader instead of
  being rendered.
- Separate paragraphs with a single blank line. Keep paragraphs short (1-4
  sentences).
- No emojis. No clickbait. The subject line is decided separately — do not
  restate it as a heading at the top of the body.
- End with one clear, understated call to action that names the business —
  see the sign-off rule below for how to ask.

Output format:
- Return ONLY the plain-text email body. Do not add a preamble, sign-off
  block, or notes about the writing process.`;

export interface CampaignDraftInput {
  /** The email's subject line — given as context so the body doesn't repeat it, not restated as a heading. */
  subject: string;
  /** What this email is about / the angle to take. */
  topic: string;
  tone?: string | null;
  /** Free-text description of who this is going to (e.g. "existing clients who haven't booked in 3 months") — helps the model pitch the copy right. Distinct from the campaign's structured audience targeting. */
  audience?: string | null;
  targetWords: number;
  /** Let the model write the subject line (campaign kits); `subject` is then only an idea to improve on. */
  writeSubject?: boolean;
}

export interface CampaignDraftResult {
  content: string;
  /** The subject the model wrote, when `writeSubject` was set and it gave one. */
  subject?: string | null;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheCreationInputTokens: number;
    cacheReadInputTokens: number;
  };
}

function buildUserPrompt(input: CampaignDraftInput): string {
  const lines: string[] = [];
  if (input.writeSubject) {
    lines.push(
      "Start your reply with one line: \"Subject: \" followed by a subject line for this email, under 60 characters, written for the person reading it. Never use an internal campaign name (e.g. one with a year or 'test' in it). Then a blank line, then the email body.",
    );
    if (input.subject) lines.push(`A subject idea to improve on (not to copy): ${input.subject}`);
  } else {
    lines.push(`Email subject line (already decided — do not restate it as a heading): ${input.subject}`);
  }
  lines.push(`Topic / what this email is about: ${input.topic}`);
  lines.push(`Target length: roughly ${input.targetWords} words.`);
  if (input.tone && input.tone.trim()) {
    lines.push(`Tone notes: ${input.tone.trim()}`);
  }
  if (input.audience && input.audience.trim()) {
    lines.push(`Who this is going to: ${input.audience.trim()}`);
  }
  lines.push("");
  lines.push("Write the full plain-text email body now.");
  return lines.join("\n");
}

/**
 * `meter` ({tenantId, agentKey}) is required because this generator is the
 * actual paid model call — it goes through `meteredCreate`, which enforces the
 * tenant's monthly AI cap and records the spend, so it can't be invoked
 * unmetered. Its one caller (the campaign composer's Draft action) passes the
 * "campaign_draft" agentKey.
 *
 * `model` defaults to CONTENT_MODEL (that caller never passes it); the
 * campaign kit (lib/campaigns/generate.ts) is the one caller that overrides
 * it with the tenant's chosen campaign build model.
 */
export async function draftCampaignEmail(
  input: CampaignDraftInput,
  meter: MeterContext,
  model: string = CONTENT_MODEL,
): Promise<CampaignDraftResult> {
  let text: string;
  let usage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 };

  if (model.startsWith("openrouter:")) {
    assertAiAllowed(meter.tenantId);
    const system = `${getBusinessContext()}\n\n${CAMPAIGN_FORMAT_RULES}\n\n${getSignoffRule("email")}`;
    text = (await meteredComplete(meter, { model, system, prompt: buildUserPrompt(input), maxTokens: 4096 })).trim();
  } else {
    const message = await meteredCreate(meter, () => ({
      model,
      max_tokens: 4096,
      ...(supportsAdaptiveThinking(model) ? { thinking: { type: "adaptive" as const } } : {}),
      system: [
        {
          type: "text",
          text: `${getBusinessContext()}\n\n${CAMPAIGN_FORMAT_RULES}\n\n${getSignoffRule("email")}`,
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

    text = message.content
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
  const split = input.writeSubject ? splitSubjectLine(text) : { subject: null, body: text };
  const content = split.body;

  return {
    content,
    subject: split.subject,
    usage,
  };
}
