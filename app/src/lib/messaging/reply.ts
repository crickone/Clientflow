import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { clientMessages, leadMessages } from "@/lib/db/schema";
import { sendWhatsApp } from "@/lib/whatsapp/send";
import { sendDm } from "@/lib/social/dm";
import type { OutgoingFile } from "@/lib/attachments/outgoingModel";
import { conversationRecords, recordPhone, type ChatOwner } from "./conversationOwner";

/**
 * Reply to a lead or client on the channel they last wrote on: Messenger or
 * Instagram when their latest inbound message came in there, WhatsApp
 * otherwise. The inbox composer and the triage auto-reply both send through
 * here, so a DM is never answered by WhatsApp (or the other way round).
 */
export type ReplyChannel = "whatsapp" | "messenger" | "instagram";

const REPLYABLE = ["whatsapp", "messenger", "instagram"] as const;

/**
 * The person's latest inbound chat message, across every record of their
 * conversation (lib/messaging/conversationOwner): its channel, and the record
 * it sits on (whose number a WhatsApp reply goes to).
 */
export function lastInbound(subjectType: "lead" | "client", subjectId: number): { channel: ReplyChannel; record: ChatOwner } | null {
  let latest: { channel: string | null; at: number; record: ChatOwner } | null = null;
  for (const r of conversationRecords({ type: subjectType, id: subjectId })) {
    const row =
      r.type === "lead"
        ? db
            .select({ channel: leadMessages.channel, at: leadMessages.createdAt })
            .from(leadMessages)
            .where(and(eq(leadMessages.leadId, r.id), eq(leadMessages.direction, "inbound"), inArray(leadMessages.channel, [...REPLYABLE])))
            .orderBy(desc(leadMessages.id))
            .get()
        : db
            .select({ channel: clientMessages.channel, at: clientMessages.createdAt })
            .from(clientMessages)
            .where(and(eq(clientMessages.clientId, r.id), eq(clientMessages.direction, "inbound"), inArray(clientMessages.channel, [...REPLYABLE])))
            .orderBy(desc(clientMessages.id))
            .get();
    // The owner's row comes first and wins a tie.
    if (row && (!latest || row.at.getTime() > latest.at)) latest = { channel: row.channel, at: row.at.getTime(), record: r };
  }
  return latest ? { channel: latest.channel as ReplyChannel, record: latest.record } : null;
}

export function lastInboundChannel(subjectType: "lead" | "client", subjectId: number): ReplyChannel | null {
  return lastInbound(subjectType, subjectId)?.channel ?? null;
}

export async function sendReply(input: {
  subjectType: "lead" | "client";
  subjectId: number;
  /** May be empty when files are attached. */
  text?: string;
  aiGenerated?: boolean;
  /** Files to send after the text, on the same channel. */
  attachments?: OutgoingFile[];
}): Promise<{ messageId: number; channel: ReplyChannel; failed: string[]; failedFiles: string[] }> {
  const last = lastInbound(input.subjectType, input.subjectId);
  const channel = last?.channel ?? null;
  if (channel === "messenger" || channel === "instagram") {
    const sent = await sendDm(input);
    return { messageId: sent.messageId, channel: sent.channel, failed: sent.failed, failedFiles: sent.failedFiles };
  }
  // To the number of the record that wrote last (a lead's own number when its chat is still its own row).
  const phone = last ? recordPhone(last.record) : null;
  const sent = await sendWhatsApp({ ...input, ...(phone ? { phone } : {}) });
  return { messageId: sent.messageId, channel: "whatsapp", failed: sent.failed, failedFiles: sent.failedFiles };
}
