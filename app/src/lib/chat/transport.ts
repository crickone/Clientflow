import type { OutgoingFile } from "@/lib/attachments/outgoingModel";
import type { IncomingAttachment } from "@/lib/inbox/media";
import type { DmChannel, ReplyWindow } from "@/lib/social/dm";
import type { InboundMedia } from "@/lib/whatsapp/types";

/**
 * The transport seam of Chat messages (lib/chat): how a message reaches a
 * person's WhatsApp, Messenger or Instagram, and the few things the inbound
 * side asks the provider. Two production adapters sit here, WhatsApp
 * (whapi.ts, over the WhatsApp bridge) and Meta (meta.ts, over the Meta Graph
 * client), and a fake for tests (fake.ts). The module owns everything else:
 * who the message is for, what is stored, and what follows.
 */

/** Where one message goes. */
export type ChatAddress =
  | { channel: "whatsapp"; phone: string }
  | { channel: DmChannel; externalId: string; pageId: string; window: ReplyWindow };

/** An open line to one address: each call sends one message and returns the provider's id for it. Throws a plain reason on failure. */
export interface ChatLine {
  sendText(text: string): Promise<string>;
  sendFile(file: OutgoingFile): Promise<string>;
}

export interface ChatTransport {
  /**
   * Ready a send to this address, or throw the plain reason it cannot go now
   * (not connected, Meta's reply window, no files on this connection).
   * Nothing is sent by opening.
   */
  open(address: ChatAddress, send: { aiGenerated: boolean; withFiles: boolean }): ChatLine;
}

export interface WhatsAppTransport extends ChatTransport {
  /** Where to download an arrived message's files from (empty for plain text). */
  inboundAttachments(media: InboundMedia[]): IncomingAttachment[];
}

/** What Meta says about a Messenger / Instagram sender. Empty when it will not say. */
export interface DmProfile {
  firstName?: string;
  lastName?: string;
  name?: string;
  username?: string;
}

export interface MetaTransport extends ChatTransport {
  /** The sender's name, as their Messenger / Instagram profile gives it. Never throws. */
  profile(channel: DmChannel, customerId: string, page: { pageId: string; pageAccessToken: string }): Promise<DmProfile>;
}

export interface ChatTransports {
  whatsapp: WhatsAppTransport;
  meta: MetaTransport;
}
