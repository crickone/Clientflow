/**
 * Write tools that are approved only from the Adonis chat, never through
 * /api/assistant/execute. They upload videos and pictures to Meta and wait for
 * Meta to process them, which can take minutes. The chat runs an approval
 * detached from the request (lib/agents/conversation.ts drive()), so nothing is
 * cut off; a synchronous request could time out while the ad is still being
 * made, and a retry would make a second ad.
 */
export const CHAT_ONLY_WRITE_TOOLS: ReadonlySet<string> = new Set(["add_video_ad_to_ad_set", "add_ad_to_campaign", "launch_ad_campaign"]);

export const CHAT_ONLY_MESSAGE = "Approve this from the Adonis chat. It sends the ad to Meta and can take several minutes.";
