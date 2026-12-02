import "server-only";

import { sendWhatsApp } from "@/lib/whatsapp/send";
import { sendDm } from "@/lib/social/dm";
import type { OutgoingFile } from "@/lib/attachments/outgoingModel";
import { replyTarget, type ReplyChannel } from "@/lib/conversation";

/**
 * Reply to a lead or client on the channel they last wrote on: Messenger or
 * Instagram when their latest inbound message came in there, WhatsApp
 * otherwise (lib/conversation replyTarget). The inbox composer and the triage
 * auto-reply both send through here, so a DM is never answered by WhatsApp
 * (or the other way round).
 */

export async function sendReply(input: {
  subjectType: "lead" | "client";
  subjectId: number;
  /** May be empty when files are attached. */
  text?: string;
  aiGenerated?: boolean;
  /** Files to send after the text, on the same channel. */
  attachments?: OutgoingFile[];
}): Promise<{ messageId: number; channel: ReplyChannel; failed: string[]; failedFiles: string[] }> {
  const channel = replyTarget({ type: input.subjectType, id: input.subjectId }).channel;
  if (channel === "messenger" || channel === "instagram") {
    const sent = await sendDm(input);
    return { messageId: sent.messageId, channel: sent.channel, failed: sent.failed, failedFiles: sent.failedFiles };
  }
  // sendWhatsApp picks the number that wrote last (lib/messaging/conversationOwner replyPhoneFor).
  const sent = await sendWhatsApp(input);
  return { messageId: sent.messageId, channel: "whatsapp", failed: sent.failed, failedFiles: sent.failedFiles };
}
