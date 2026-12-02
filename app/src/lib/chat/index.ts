import "server-only";

/**
 * Chat messages: the one write path for a Conversation (CONTEXT.md "Chat
 * messages"). Reads go through lib/conversation.
 *
 * Interface:
 *   sendReply(reply)   staff, Adonis or an automation replied to a person
 *
 * Behind it: where the reply goes (lib/conversation replyTarget: the
 * channel they last wrote on, the number that wrote, the DM conversation),
 * Meta's reply window, the send itself (text, then each file), storing each
 * message once on the Conversation's owner, the activity entry, and for a
 * reply from staff or Adonis (any page, any tool) the follow-ons: marked
 * read, the waiting AI suggestion resolved, an unsent lead-page draft of the
 * same words cleared, the lead contacted and rescored.
 *
 * Transports: WhatsApp (whapi.ts) and Meta (meta.ts) are the two adapters at
 * the seam in transport.ts; tests install fake.ts. Runs in the ambient tenant.
 */

export { sendReply } from "./reply";
export type { Reply, ReplyOn, SentReply } from "./reply";
