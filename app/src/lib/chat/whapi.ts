import "server-only";

import { getWhatsAppBridge } from "@/lib/whatsapp";
import type { WhatsAppTransport } from "./transport";

/**
 * The WhatsApp adapter at the Chat messages transport seam: the business's
 * own WhatsApp through the configured bridge (Whapi). The bridge is resolved
 * per call, so a business that is not connected gets the bridge's own plain
 * reason ("WhatsApp is not connected...").
 */
export const whapiTransport: WhatsAppTransport = {
  open(address, send) {
    if (address.channel !== "whatsapp") throw new Error("Not a WhatsApp address.");
    const bridge = getWhatsAppBridge();
    if (send.withFiles && !bridge.sendMedia) throw new Error("This WhatsApp connection can't send files.");
    const phone = address.phone;
    return {
      sendText: async (text) => (await bridge.sendText(phone, text)).providerMessageId,
      sendFile: async (f) => (await bridge.sendMedia!(phone, { kind: f.media.kind, mime: f.media.mime, name: f.media.name, bytes: f.bytes })).providerMessageId,
    };
  },
  inboundAttachments(media) {
    if (media.length === 0) return [];
    const bridge = getWhatsAppBridge();
    return media.map((m) => ({
      kind: m.kind,
      sources: bridge.mediaSources?.(m) ?? (m.link ? [{ url: m.link }] : []),
      mime: m.mime,
      name: m.name,
      size: m.size,
    }));
  },
};
