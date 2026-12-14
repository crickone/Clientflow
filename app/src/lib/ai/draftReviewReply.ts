import "server-only";

import { getBusinessContext } from "@/lib/ai/businessContext";
import { CUSTOMER_MESSAGE_RULES } from "@/lib/ai/messageStyle";
import { MODELS } from "@/lib/ai/client";
import { meteredBudgetText } from "@/lib/ai/metered";
import { getLearnedStyleSection } from "@/lib/adonis/editLearning";

/**
 * A public reply to a Google review, in the business's voice, for the
 * operator to edit and post. Public, permanent and read by future customers,
 * so the rules lean careful.
 */
const RULES = `Your job: draft the business's PUBLIC reply to a Google review, for a staff member to review before posting.

Rules:
- Plain text. No markdown, no emojis, no hashtags.
- Short: 25 to 70 words.
- Thank them by first name when the reviewer's name looks like a real name; otherwise just thank them.
- Refer to something specific they said, so it does not read as a template.
- A positive review: thank them and invite them back. Do not oversell.
- A mixed or negative review: acknowledge it plainly, apologise for their experience without admitting fault or liability, never argue, and invite them to contact the business directly (use the phone number from the business details if there is one). Do not discuss health conditions, treatments or outcomes in public.
- Never offer discounts, refunds, freebies or incentives. Never ask for a better rating. Never promise results.
- State only facts present in the business details above.
- Irish English. Sign off with the business name on its own line.

Output: ONLY the reply text.`;

export async function draftReviewReply(input: {
  tenantId: number;
  reviewer: string;
  rating: number;
  comment: string;
}): Promise<string> {
  const result = await meteredBudgetText({ tenantId: input.tenantId, agentKey: "inbox" }, () => ({
    fallbackModel: MODELS.sonnet,
    maxTokens: 1024,
    system: `${getBusinessContext()}\n\n${RULES}\n\n${CUSTOMER_MESSAGE_RULES}${getLearnedStyleSection("google_review")}`,
    prompt: `Reviewer: ${input.reviewer}\nRating: ${input.rating} out of 5\nReview: ${input.comment || "(no written comment, rating only)"}\n\nDraft the reply.`,
  }));
  return result.text;
}
