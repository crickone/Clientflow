import "server-only";

/**
 * Chat messages: the one write path for a Conversation (CONTEXT.md "Chat
 * messages"). Reads go through lib/conversation.
 *
 * Interface:
 *   messageArrived(arrival)   a message arrived: a person's WhatsApp, Messenger or Instagram, or the business's own echo
 *   sendReply(reply)          staff, Adonis or an automation replied to a person
 *   deliveryUpdated(status)   WhatsApp reported a sent message delivered, read or failed
 *
 * Behind messageArrived: who owns the message (the client with the number,
 * the lead with it, or a new Inbox-only conversation; a DM contact's
 * Conversation owner), storing it once with the lead that wrote, files
 * fetched after the row exists, the lead card it is a reply on (the lead
 * that wrote, else the client's one open lead, else none; on WhatsApp a lead
 * with the same number when the client has no linked lead), STOP consent,
 * the activity entry, the pipeline move, the notification and the triage.
 *
 * Behind sendReply: where the reply goes (lib/conversation replyTarget: the
 * channel they last wrote on, the number that wrote, the DM conversation),
 * Meta's reply window, the send itself (text, then each file), storing each
 * message once on the Conversation's owner, the activity entry, and for a
 * reply from staff or Adonis (any page, any tool) the follow-ons: marked
 * read, the waiting AI suggestion resolved, and on the reply's open lead
 * card only (never a closed or Inbox-only one) an unsent draft of the same
 * words cleared, the lead contacted and rescored (in the background; the
 * lead page waits for it). Each follow-on step fails on its own.
 *
 * deliveryUpdated is in status.ts.
 *
 * Transports: WhatsApp (whapi.ts) and Meta (meta.ts) are the two adapters at
 * the seam in transport.ts; tests install fake.ts. Runs in the ambient tenant.
 */

export { messageArrived } from "./arrived";
export { deliveryUpdated } from "./status";
export type { Arrival, Arrived, WhatsAppArrival, WhatsAppEcho, DmArrival } from "./arrived";
export { sendReply } from "./reply";
export type { Reply, ReplyOn, SentReply } from "./reply";
