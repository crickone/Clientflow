import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { clients, leadMessages } from "@/lib/db/schema";
import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { attachmentLabel, checkOutgoingSet, type OutgoingFile } from "@/lib/attachments/outgoingModel";
import { addClientMessage } from "@/lib/clientMessages";
import { replyTarget, tryMarkConversationRead, type ReplyChannel } from "@/lib/conversation";
import { clearConversationDraft } from "@/lib/inbox/triagePipeline";
import { mediaPlaceholder, type MessageMedia } from "@/lib/inbox/mediaModel";
import { scoreLead } from "@/lib/leadScore";
import { addMessage, getLead, setLeadStatus } from "@/lib/leads";
import { conversationOwner, conversationRecords, soleOpenLinkedLead, type ChatOwner } from "@/lib/messaging/conversationOwner";
import { logActivity } from "@/lib/queries";
import { dmLabel } from "@/lib/social/dm";
import type { ChatAddress } from "./transport";
import { chatTransports } from "./transports";

/** Which of the person's conversations a reply goes on. */
export type ReplyOn =
  /** The channel they last wrote on: their Messenger / Instagram conversation when that was a DM, else WhatsApp. */
  | "reply"
  /** WhatsApp, to the number that wrote (lib/conversation replyTarget). */
  | "whatsapp"
  /** Their Messenger / Instagram conversation (the one they wrote on most recently). */
  | "dm";

export interface Reply {
  /** Any record of the person: the reply is stored on their Conversation's owner. */
  to: ChatOwner;
  /** The words. May be empty when files are attached. */
  text?: string;
  /** Files to send after the text, one message each. */
  attachments?: OutgoingFile[];
  /** Default "reply". */
  on?: ReplyOn;
  /** An AI wrote the words with no person in between. Never gets Meta's 7-day human tag. */
  aiGenerated?: boolean;
  /**
   * Who replied. Staff (any page) and Adonis: the reply answers the
   * Conversation, so the follow-ons run (marked read, the waiting suggestion
   * cleared, an unsent lead-page draft of the same words cleared, the lead
   * contacted and rescored). An automation (the triage auto-reply, a lead
   * flow) only sends and stores: nobody has read the chat.
   */
  by: "staff" | "adonis" | "automation";
}

export interface SentReply {
  /** The first row stored (the text's, else the first file that went). */
  messageId: number;
  providerMessageId: string;
  channel: ReplyChannel;
  /** One line per file that did not go: "<file name>: <reason>". Empty when everything went. */
  failed: string[];
  /** The stored file name (MessageMedia.file) of each file that did not go, in the same order as `failed`. */
  failedFiles: string[];
  /** The record the rows were stored on: the Conversation's owner (a linked lead's client when it owns the chat). */
  storedOn: ChatOwner;
}

/**
 * The address a reply goes to, the record that address is on (whose number,
 * or whose DM contact), and how the activity log names the person. Throws a
 * plain reason when there is none.
 */
function addressFor(to: ChatOwner, on: ReplyOn): { address: ChatAddress; of: ChatOwner | null; name: string } {
  const target = replyTarget(to);
  const dm = on === "dm" || (on === "reply" && (target.channel === "messenger" || target.channel === "instagram"));
  if (dm) {
    if (!target.dm) throw new Error("This contact has no Messenger or Instagram conversation.");
    const { channel, externalId, pageId, window, record } = target.dm;
    return { address: { channel, externalId, pageId, window }, of: record, name: "" };
  }
  let name: string;
  if (to.type === "lead") {
    const lead = getLead(to.id);
    if (!lead) throw new Error("Lead not found.");
    name = [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || lead.phone || "lead";
  } else {
    const client = db.select().from(clients).where(eq(clients.id, to.id)).get();
    if (!client) throw new Error("Client not found.");
    name = `${client.firstName} ${client.lastName}`.trim();
  }
  if (!target.phone) throw new Error("No phone number on file for this contact.");
  return { address: { channel: "whatsapp", phone: target.phone }, of: target.phoneOf, name };
}

/**
 * The lead card a reply is for: the lead itself; for a client, the lead whose
 * number or DM contact the reply went to, else the client's one open lead
 * (still before the visit), else none. The same card rule as a message that
 * arrives (lib/messaging/conversationOwner soleOpenLinkedLead).
 */
function replyLead(to: ChatOwner, of: ChatOwner | null): number | null {
  if (to.type === "lead") return to.id;
  if (of?.type === "lead") return of.id;
  return soleOpenLinkedLead(to.id);
}

/**
 * Unsent lead-page drafts (AI-written, never sent) on the person's records
 * whose words are exactly the reply's: that draft has now gone out, so it is
 * removed, as the lead page does when it sends a draft. A draft with other
 * words is left for staff.
 */
function clearSentDrafts(to: ChatOwner, text: string): void {
  const leadIds = conversationRecords(to)
    .filter((r) => r.type === "lead")
    .map((r) => r.id);
  if (leadIds.length === 0 || !text) return;
  const drafts = db
    .select({ id: leadMessages.id, content: leadMessages.content })
    .from(leadMessages)
    .where(and(inArray(leadMessages.leadId, leadIds), eq(leadMessages.direction, "outbound"), eq(leadMessages.aiGenerated, true), isNull(leadMessages.sentAt)))
    .all()
    .filter((d) => d.content.trim() === text);
  if (drafts.length) db.delete(leadMessages).where(inArray(leadMessages.id, drafts.map((d) => d.id))).run();
}

/**
 * What follows a reply from staff or Adonis, whichever page or tool sent it:
 * the chat is read, the waiting AI suggestion is resolved, a lead-page draft
 * of the same words is cleared, and the lead is contacted and rescored (so
 * the new score is on screen when the page refreshes; the ticker catches a
 * slow one). Never throws: the reply has already gone.
 */
async function afterReply(to: ChatOwner, channel: ReplyChannel, text: string, of: ChatOwner | null): Promise<void> {
  try {
    clearConversationDraft(to.type, to.id);
    tryMarkConversationRead(to.type, to.id, channel);
    clearSentDrafts(to, text);
    const leadId = replyLead(to, of);
    if (leadId == null) return;
    setLeadStatus(leadId, "contacted");
    await scoreLead(boundTenantId() ?? getCurrentTenant().id, leadId, 3000).catch(() => null);
  } catch (err) {
    console.error("[chat] follow-ons after a reply failed:", err);
  }
}

type OutboundRow = { content: string; providerMessageId: string | null; status: "sent" | "failed"; media?: MessageMedia[]; error?: string };

/**
 * Send a reply to a person and store it on their Conversation (Chat
 * messages, the outbound operation). Text goes first, then each file as its
 * own message with its own row (`media` set, content the "[Photo]"-style
 * placeholder the thread hides). A file the provider refuses after something
 * went is stored as a failed row with its reason; files that fail before
 * anything went are stored only once something does. Throws a plain reason
 * (nothing stored, the caller keeps the draft) when the message is empty,
 * there is no number or DM conversation, the transport refuses (not
 * connected, Meta's reply window), the text is refused, or nothing went.
 */
export async function sendReply(reply: Reply): Promise<SentReply> {
  const text = (reply.text ?? "").trim();
  const files = reply.attachments ?? [];
  if (!text && files.length === 0) throw new Error("Message is empty.");
  const { address, of, name } = addressFor(reply.to, reply.on ?? "reply");
  if (files.length) {
    const set = checkOutgoingSet(files.map((f) => ({ size: f.bytes.length })), address.channel);
    if (!set.ok) throw new Error(set.error);
  }
  const transports = chatTransports();
  const line = (address.channel === "whatsapp" ? transports.whatsapp : transports.meta).open(address, { aiGenerated: !!reply.aiGenerated, withFiles: files.length > 0 });

  const owner = conversationOwner(reply.to);
  const store = (row: OutboundRow) => {
    const fields = {
      direction: "outbound" as const,
      channel: address.channel,
      content: row.content,
      aiGenerated: reply.aiGenerated,
      providerMessageId: row.providerMessageId,
      status: row.status,
      sentAt: new Date(),
      media: row.media,
      error: row.error,
    };
    return owner.type === "lead" ? addMessage({ leadId: owner.id, ...fields }) : addClientMessage({ clientId: owner.id, ...fields });
  };

  let first: { messageId: number; providerMessageId: string } | null = null;
  if (text) {
    const providerMessageId = await line.sendText(text);
    first = { messageId: store({ content: text, providerMessageId, status: "sent" }).id, providerMessageId };
  }

  // A file that fails before anything has gone waits here, so a send where
  // nothing went stores nothing; once something goes they are written in order.
  const failed: string[] = [];
  const failedFiles: string[] = [];
  let waiting: Array<{ media: MessageMedia; error: string }> = [];
  for (const f of files) {
    try {
      const providerMessageId = await line.sendFile(f);
      for (const w of waiting) store({ content: mediaPlaceholder(w.media.kind), providerMessageId: null, status: "failed", media: [w.media], error: w.error });
      waiting = [];
      const stored = store({ content: mediaPlaceholder(f.media.kind), providerMessageId, status: "sent", media: [f.media] });
      if (!first) first = { messageId: stored.id, providerMessageId };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      failed.push(`${attachmentLabel(f.media)}: ${reason}`);
      failedFiles.push(f.media.file);
      if (first) store({ content: mediaPlaceholder(f.media.kind), providerMessageId: null, status: "failed", media: [f.media], error: reason });
      else waiting.push({ media: f.media, error: reason });
    }
  }
  if (!first) throw new Error(failed.length === 1 ? failed[0] : `Nothing was sent. ${failed.join(" ")}`);

  if (address.channel === "whatsapp") {
    await logActivity("whatsapp.sent", `WhatsApp sent to ${name}`, { subjectType: reply.to.type, subjectId: reply.to.id, providerMessageId: first.providerMessageId });
  } else {
    await logActivity(`${address.channel}.sent`, `${dmLabel(address.channel)} reply sent`, reply.to.type === "lead" ? { leadId: reply.to.id } : { clientId: reply.to.id });
  }
  if (reply.by !== "automation") await afterReply(reply.to, address.channel, text, of);

  return { ...first, channel: address.channel, failed, failedFiles, storedOn: owner };
}
