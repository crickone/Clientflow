/**
 * The fake adapter for the Chat messages transport seam (transport.ts).
 * Tests only: it records every send and answers profile lookups from a
 * script, so no test reaches WhatsApp or Meta.
 *
 *   const chat = installFakeChat();
 *   chat.refuse = (address) => "WhatsApp is not connected.";   // open() refuses
 *   chat.failFile = (file) => "too large";                       // one file fails
 *   chat.profiles.set("psid-1", { name: "Example Person" });
 *   ...
 *   chat.sent   // [{ channel, to, text } | { channel, to, file }]
 *   chat.restore();
 */
import type { OutgoingFile } from "@/lib/attachments/outgoingModel";
import type { ChatAddress, ChatTransports, DmProfile } from "./transport";
import { setChatTransportsForTests } from "./transports";

export type FakeSend = { channel: ChatAddress["channel"]; to: string; text?: string; file?: string; aiGenerated: boolean };

export interface FakeChat {
  sent: FakeSend[];
  /** A reason to refuse opening a line to this address, or null. */
  refuse: (address: ChatAddress, send: { aiGenerated: boolean; withFiles: boolean }) => string | null;
  /** A reason this text fails, or null. */
  failText: (text: string) => string | null;
  /** A reason this file fails, or null. */
  failFile: (file: OutgoingFile) => string | null;
  /** Messenger / Instagram profiles by customer id. */
  profiles: Map<string, DmProfile>;
  restore(): void;
}

export function installFakeChat(): FakeChat {
  let seq = 0;
  const fake: FakeChat = {
    sent: [],
    refuse: () => null,
    failText: () => null,
    failFile: () => null,
    profiles: new Map(),
    restore: () => setChatTransportsForTests(undefined),
  };
  const open = (address: ChatAddress, send: { aiGenerated: boolean; withFiles: boolean }) => {
    const reason = fake.refuse(address, send);
    if (reason) throw new Error(reason);
    const to = address.channel === "whatsapp" ? address.phone : address.externalId;
    return {
      async sendText(text: string) {
        const fail = fake.failText(text);
        if (fail) throw new Error(fail);
        fake.sent.push({ channel: address.channel, to, text, aiGenerated: send.aiGenerated });
        return `fake-${++seq}`;
      },
      async sendFile(file: OutgoingFile) {
        const fail = fake.failFile(file);
        if (fail) throw new Error(fail);
        fake.sent.push({ channel: address.channel, to, file: file.media.file, aiGenerated: send.aiGenerated });
        return `fake-${++seq}`;
      },
    };
  };
  const transports: ChatTransports = {
    whatsapp: {
      open,
      inboundAttachments: (media) => media.map((m) => ({ kind: m.kind, sources: m.link ? [{ url: m.link }] : [], mime: m.mime, name: m.name, size: m.size })),
    },
    meta: {
      open,
      profile: async (_channel, customerId) => fake.profiles.get(customerId) ?? {},
    },
  };
  setChatTransportsForTests(transports);
  return fake;
}
