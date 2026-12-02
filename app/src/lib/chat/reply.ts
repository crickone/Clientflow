import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { clients, leadMessages } from "@/lib/db/schema";
import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { attachmentLabel, checkOutgoingSet, type OutgoingFile } from "@/lib/attachments/outgoingModel";
import { addClientMessage } from "@/lib/clientMessages";
import { replyTarget, tryMarkConversationRead, type ReplyChannel } from "@/lib/conversation";
// Import cycle (lib/chat <-> lib/inbox/triagePipeline): use clearConversationDraft only inside functions, never at module top level.
import { clearConversationDraft } from "@/lib/inbox/triagePipeline";
import { mediaPlaceholder, type MessageMedia } from "@/lib/inbox/mediaModel";
import { scoreLead } from "@/lib/leadScore";
import { addMessage, getLead, setLeadStatus } from "@/lib/leads";
import { conversationOwner, isOpenLead, soleOpenLinkedLead, type ChatOwner } from "@/lib/messaging/conversationOwner";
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
   * cleared, and on the open lead card an unsent draft of the same words
   * cleared, the lead contacted and rescored). An automation (the triage
   * auto-reply, a lead flow) only sends and stores: nobody has read the chat.
   */
  by: "staff" | "adonis" | "automation";
  /**
   * Wait for the lead's rescore before returning (the lead page, so the new
   * score is on screen when it refreshes). Otherwise the rescore runs in the
   * background and the reply returns at once.
   */
  waitForScore?: boolean;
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
 * The lead card a reply is for, only ever an open card (on the board, before
 * the visit: lib/messaging/conversationOwner isOpenLead). A reply to a lead:
 * that lead when open. A reply to a client: the lead whose number or DM
 * contact the reply went to when open, else the client's one open lead, else
 * none. A closed card (won, lost, attended, a member's earlier card) or an
 * Inbox-only conversation is never touched.
 */
function replyLead(to: ChatOwner, of: ChatOwner | null): number | null {
  if (to.type === "lead") return isOpenLead(to.id) ? to.id : null;
  if (of?.type === "lead" && isOpenLead(of.id)) return of.id;
  return soleOpenLinkedLead(to.id);
}

/**
 * Unsent lead-page drafts (AI-written, never sent) on the reply's lead whose
 * words are exactly the reply's: that draft has now gone out, so it is
 * removed, as the lead page does when it sends a draft. A draft with other
 * words is left for staff.
 */
function clearSentDrafts(leadId: number, text: string): void {
  if (!text) return;
  const drafts = db
    .select({ id: leadMessages.id, content: leadMessages.content })
    .from(leadMessages)
    .where(and(eq(leadMessages.leadId, leadId), eq(leadMessages.direction, "outbound"), eq(leadMessages.aiGenerated, true), isNull(leadMessages.sentAt)))
    .all()
    .filter((d) => d.content.trim() === text);
  if (drafts.length) db.delete(leadMessages).where(inArray(leadMessages.id, drafts.map((d) => d.id))).run();
}

/** One follow-on step: a failure is logged (null) and the other steps still run. */
function step<T>(name: string, run: () => T): T | null {
  try {
    return run();
  } catch (err) {
    console.error(`[chat] after a reply, ${name} failed:`, err);
    return null;
  }
}

/**
 * What follows a reply from staff or Adonis, whichever page or tool sent it:
 * the chat is read, the waiting AI suggestion is resolved, and on the reply's
 * open lead card (replyLead) a draft of the same words is cleared and the
 * lead is contacted and rescored. Each step is on its own: one failing never
 * skips the others, and nothing here throws (the reply has already gone).
 * The rescore is awaited only with `waitForScore`; otherwise it runs in the
 * background (the ticker catches a slow one).
 */
async function afterReply(to: ChatOwner, channel: ReplyChannel, text: string, of: ChatOwner | null, waitForScore: boolean): Promise<void> {
  step("marking the chat read", () => tryMarkConversationRead(to.type, to.id, channel));
  step("resolving the suggestion", () => clearConversationDraft(to.type, to.id));
  const lead = step("finding the lead", () => replyLead(to, of));
  if (lead == null) return;
  step("clearing the sent draft", () => clearSentDrafts(lead, text));
  step("setting the lead contacted", () => setLeadStatus(lead, "contacted"));
  const tenantId = step("finding the business", () => boundTenantId() ?? getCurrentTenant().id);
  if (tenantId == null) return;
  const rescore = scoreLead(tenantId, lead, 3000).catch((err) => {
    console.error("[chat] after a reply, the rescore failed:", err);
    return null;
  });
  if (waitForScore) await rescore;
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
  if (reply.by !== "automation") await afterReply(reply.to, address.channel, text, of, !!reply.waitForScore);

  return { ...first, channel: address.channel, failed, failedFiles, storedOn: owner };
}
