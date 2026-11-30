import "server-only";

import { withMarketingCampaign } from "@/lib/ads/campaignLink";
import type { NormalizedLeadInput } from "@/lib/leads";

/**
 * A Facebook lead ad posted to /api/leads/inbound (Make or Zapier) whose
 * raw payload names a Meta campaign linked to a marketing campaign goes on
 * that campaign's board under its name, as the direct lead-ad webhook does
 * (lib/facebook/leadQueue). Other sources are left as they came. Never costs
 * the lead: a failed read returns the input unchanged.
 */
export function inboundWithMarketingCampaign(input: NormalizedLeadInput): NormalizedLeadInput {
  if (input.source !== "facebook") return input;
  try {
    return withMarketingCampaign(input);
  } catch (err) {
    console.error(`[leads inbound] ${input.sourceLeadId ?? "lead"}: reading its marketing campaign failed:`, err);
    return input;
  }
}
