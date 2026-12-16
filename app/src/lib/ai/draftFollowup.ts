import "server-only";
import type { Lead, LeadMessage } from "@/lib/db/schema";
import { getCustomerReplyContext } from "@/lib/ai/businessContext";
import { getBusinessProfile } from "@/lib/businessProfile";
import { CUSTOMER_MESSAGE_RULES, signOffRule } from "@/lib/ai/messageStyle";
import { MODELS } from "@/lib/ai/client";
import { meteredBudgetText } from "@/lib/ai/metered";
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

export type FollowupHistoryRow = Pick<LeadMessage, "direction" | "channel" | "content">;

export interface DraftInput {
  lead: Lead;
  history: FollowupHistoryRow[];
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
function buildUserPrompt(lead: Lead, history: FollowupHistoryRow[]): string {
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
  const result = await meteredBudgetText({ tenantId, agentKey: "followup" }, () => ({
    fallbackModel: MODELS.sonnet,
    maxTokens: 1024,
    system: buildSystemPrompt(),
    prompt: buildUserPrompt(lead, history),
  }));

  return {
    text: result.text,
    usage: result.usage,
  };
}
