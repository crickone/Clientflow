import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { Lead, LeadMessage } from "@/lib/db/schema";
import { getCustomerReplyContext } from "@/lib/ai/businessContext";
import { getBusinessProfile } from "@/lib/businessProfile";
import { CUSTOMER_MESSAGE_RULES, signOffRule } from "@/lib/ai/messageStyle";
import { MODELS } from "@/lib/ai/client";
import { meteredCreate } from "@/lib/ai/metered";
import { getLearnedStyleSection } from "@/lib/adonis/editLearning";

/**
 * Follow-up writing rules. The business identity, services and voice/marketing
 * brain are supplied per-account by getBusinessContext() and prepended at call
 * time — so a gym's leads get gym messaging, not the wellness-clinic baseline.
 */
const FOLLOWUP_RULES = `Your job: write short follow-up messages to people who showed interest or bought, and get them booked in.

Voice and constraints:
- Plain text only. No markdown, no emojis, no formatting.
- Keep messages under 80 words.
- One clear call-to-action: ask if they'd like to book in, and offer 2-3 example times OR ask them to reply or call to choose a time. Don't be pushy.
- Name the service/class they're interested in or bought (only from the services listed above — never invent one), but don't describe it.
- Never make medical or therapeutic claims or promise outcomes.
- If they mentioned a specific concern in the lead form, acknowledge it in a few words without guarantees.
- Do not put the address or website in the message body.

Output:
- Return ONLY the message text. No preamble, no explanation — just the message body.`;

/**
 * The system prompt is stable per account (identity + services + marketing
 * brain + the rules above), so it's marked ephemeral and cache-read cheaply on
 * repeat drafts. It changes only when the business profile/services change.
 */
function buildSystemPrompt(): string {
  return `${getCustomerReplyContext()}\n\n${FOLLOWUP_RULES}\n\n${CUSTOMER_MESSAGE_RULES}\n${signOffRule(getBusinessProfile().businessName)}${getLearnedStyleSection("lead_followup")}`;
}

export interface DraftInput {
  lead: Lead;
  history: LeadMessage[];
  /** The real current tenant — required so the €25/month AI cap is checked and metered against the right gym. */
  tenantId: number;
}

export interface DraftResult {
  text: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheCreationInputTokens: number;
    cacheReadInputTokens: number;
  };
}

/**
 * Build the per-lead user message. Stable parts of the prompt live in the
 * system block (cached); only the lead-specific context goes here.
 */
function buildUserPrompt(lead: Lead, history: LeadMessage[]): string {
  const lines: string[] = [];
  lines.push("Lead details:");
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim();
  lines.push(`- Name: ${name || "(not provided)"}`);
  lines.push(`- Therapy interest: ${lead.therapyInterest || "(not specified)"}`);
  if (lead.campaign) lines.push(`- Source campaign: ${lead.campaign}`);
  if (lead.email) lines.push(`- Email: ${lead.email}`);
  if (lead.phone) lines.push(`- Phone: ${lead.phone}`);
  if (lead.notes) lines.push(`- Notes from form: ${lead.notes}`);
  lines.push(`- Submitted: ${lead.createdAt.toISOString().slice(0, 10)}`);

  if (history.length > 0) {
    lines.push("");
    lines.push("Conversation so far:");
    for (const m of history) {
      const tag =
        m.direction === "outbound"
          ? `Us (${m.channel ?? "manual"})`
          : m.direction === "inbound"
            ? `Lead (${m.channel ?? "unknown"})`
            : "Note";
      lines.push(`${tag}: ${m.content}`);
    }
    lines.push("");
    lines.push(
      "Draft the next outbound message. If the lead has replied, respond to what they said. If they haven't replied, write a gentle follow-up — be more concise than a first message and don't repeat yourself.",
    );
  } else {
    lines.push("");
    lines.push(
      "This is the first contact. Draft a warm intro message to convert this lead into a booking.",
    );
  }
  return lines.join("\n");
}

export async function draftFollowup({
  lead,
  history,
  tenantId,
}: DraftInput): Promise<DraftResult> {
  // meteredCreate enforces the monthly AI cap FIRST — before the params thunk
  // runs, so a capped tenant never burns a token (nor the business-context DB
  // reads buildSystemPrompt pulls in) even in a misconfigured environment — and
  // records the "followup"/opus spend after. AiCapError propagates to the caller.
  const message = await meteredCreate({ tenantId, agentKey: "followup" }, () => ({
    model: MODELS.opus,
    // A message that goes out under the business's name, so `medium` rather
    // than `low` -- and stated, because Opus 5.5 defaults to `medium` where
    // Opus 5 ran at `high`, and a silent default is not a decision. Thinking
    // counts against max_tokens, which is why the limit is well above the
    // length of a follow-up.
    max_tokens: 4096,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    system: [
      {
        type: "text",
        text: buildSystemPrompt(),
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [
      {
        role: "user",
        content: buildUserPrompt(lead, history),
      },
    ],
  }));

  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  return {
    text,
    usage: {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    },
  };
}
